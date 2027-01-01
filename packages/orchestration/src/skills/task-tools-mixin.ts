/**
 * `taskTools` mixin: the model's surface onto a task board.
 *
 * The filer's four tools: `createTask` files a task, `getTask` reads one whole, `listTasks` lists
 * them without results, and `updateTask` changes one, each field by its rule in the field table
 * (`TASK_FIELD_RULES`). A message steers: it is kept on the task, joins its brief, and reaches a
 * running request before its next model call. A finished task's output never changes: more work
 * is a follow-up. Every refusal names the field, the state and the next move.
 *
 * Nothing here settles a task: it ends when its worker returns or throws. The worker's own tools
 * (`reportProgress`, `askUser`) act on the row the turn's claim holds,
 * never on an id from input.
 *
 * With no board resolvable, every tool returns `{ ok: false, error: "no_delegation_board" }`.
 * `getTask` takes `wait` / `deadline` only where the host can hold a wait (`canHoldWait`) and the
 * board resumes waits; elsewhere, and on every action and `createTask`, a wait field is refused
 * by name.
 */

import { defineMixin, FlowError, handler, SuspensionTimeoutError, type DefinedMixin } from "@flow-state-dev/core";
import type { ActionConfig, BlockContext, BlockDefinition, ResponseEmitterHandle, ViewRunContext } from "@flow-state-dev/core/types";
import type { GeneratorTool } from "@flow-state-dev/core";
import type { FileContent } from "@flow-state-dev/core/items";
import { discardAttachmentsForUser, keepAttachmentsForUser, onRequestEnded, requestHostOf, runningSessionOf } from "@flow-state-dev/core/internal";
import { z } from "zod";
import {
  ticketForClaim,
  isTerminalStatus,
  lockedFields,
  taskSchema,
  taskSpendView,
  TaskCapExceededError,
  TaskFilingRefusedError,
  type Task,
  type TaskClaimTicket,
  type TaskCollectionRef,
  type TaskEditField,
  type TaskFilter,
  type TaskInit,
  type TaskSettingsPatch,
  type TaskStatus,
  type TaskWriteOutcome,
  type TaskWriteDeclineReason,
  openHolds,
  type QuestionAnswer,
  type QuestionInit,
  type OwnHold,
} from "../tasks";
import { TaskWriteRefusedError } from "../tasks/collection/refused-write";
import { isTaskStatus } from "../tasks/schema/task-status";
import type { TaskUpdateField } from "../tasks/collection/field-rules";
import { withoutNoticeMarkers, cancelledDependents } from "../tasks/notice/task-notice";
import { MAX_STEERS } from "../tasks/schema/steer";
import { MAX_QUESTION_PROMPT } from "../tasks/schema/hold";
import { externalHoldOf, isOwnHold, steerPlacesTaken } from "../tasks/collection/holds";
// Deep import: this surface consumes the claim seam without widening the task-board's public API.
import { currentWorkerClaim, currentWorkerTask } from "../task-board/flow-policy-wiring";
// Read without importing the task-board barrel, which imports this module's neighbours.
import { boardResolverOf } from "../task-board/board-resolver";
import { isTaskTurn } from "../task-board/task-turn";
import { releaseTurnWait, takeTurnWait } from "../task-board/turn-wait";
import { askMidway, cancelFromTurn } from "../task-board/task-request";
import {
  arrivesAsNoticeAnswer,
  canHoldWait,
  deliverHeldEnding,
  toolCallOf,
  waitOnTask,
} from "../tasks/helpers/wait-on-task";
import { cancelAndResume } from "../tasks/helpers/user-stop";
import { taskToolSuffix } from "./task-tool-suffix";
import { listedTaskSchema, listTasksOutputSchema, waitingShape } from "./task-listing";
import { taskTitle } from "../tasks/derived-title";
import { matchesFilter } from "../tasks/schema/task-init";
import { tasksUnderOnBoard } from "../tasks/helpers/task-tree";
import { errorText } from "@flow-state-dev/core/helpers";
import { progressNoteOf, STATUS_NOTE_LIMIT, throttledNotes } from "./progress-note";

/**
 * Whether the running request's caller reaches `row`: same user, tenant (none matching none),
 * and org when the row recorded one, from the request's verified identity, never input.
 */
function callerReaches(ctx: BlockContext, row: Task): boolean {
  const identity = (ctx as { request?: { identity?: { userId?: string; tenantId?: string; orgId?: string } } }).request?.identity;
  if (row.createdBy !== undefined && identity?.userId !== row.createdBy) return false;
  if ((row.filedUnder?.tenantId ?? undefined) !== (identity?.tenantId ?? undefined)) return false;
  return row.filedUnder?.orgId == null || row.filedUnder.orgId === identity?.orgId;
}

/** Resolves the live TaskCollection a `taskTools` handler mutates. */
export type TaskCollectionResolver = (
  ctx: BlockContext,
) => Promise<TaskCollectionRef | undefined>;

// ---------------------------------------------------------------------------
// Shared error contract
// ---------------------------------------------------------------------------

const noBoardError = { ok: false as const, error: "no_delegation_board" };
const taskNotFoundError = (id: string) => ({ ok: false as const, error: "task_not_found", taskId: id });

/**
 * The longest input or output `getTask` returns, in characters of JSON. A tool's output is
 * recorded on the turn, so a longer value comes back cut, with `inputCut` / `outputCut` set;
 * a cut output also says its whole length, and `outputFrom` reads on from there.
 */
export const READ_OUTPUT_LIMIT = 20_000;

/** Each chain's latest completed follow-up, by its root's id, in one pass over the board. */
function latestCompletedByRoot(rows: readonly Task[]): Map<string, Task> {
  const latest = new Map<string, Task>();
  for (const row of rows) {
    if (row.followUpOf === undefined || row.status !== "done") continue;
    const seen = latest.get(row.followUpOf);
    if (seen === undefined || laterThan(row, seen)) latest.set(row.followUpOf, row);
  }
  return latest;
}

/**
 * Whether `a` completed after `b`: completion time, then filing time, then id (a follow-up's
 * numbered suffix as a number), so ties order stably.
 */
function laterThan(a: Task, b: Task): boolean {
  const at = a.completedAt ?? a.updatedAt;
  const bt = b.completedAt ?? b.updatedAt;
  if (at !== bt) return at > bt;
  if (a.createdAt !== b.createdAt) return a.createdAt > b.createdAt;
  return a.id.localeCompare(b.id, undefined, { numeric: true }) > 0;
}

/** `current` as a task view names it: none when it is the task itself. */
function currentFor(task: Task, latest: Task | undefined): Task | undefined {
  return latest === undefined || latest.id === task.id ? undefined : latest;
}

/** `current` as a list row names it: its id only, never its output. */
function withCurrentId(current: Task | undefined): { current?: { id: string } } {
  return current === undefined ? {} : { current: { id: current.id } };
}

/**
 * A value as `getTask` returns it: whole, or {@link READ_OUTPUT_LIMIT} characters of its text
 * (itself when a string, else its JSON) starting at `from`. `cut` says text is left after the
 * slice; `length` is the whole text's, so a reader can page to its end.
 */
export function readable(value: unknown, from = 0): { value: unknown; cut: boolean; length: number } {
  const text = typeof value === "string" ? value : (JSON.stringify(value) ?? String(value));
  if (from === 0 && text.length <= READ_OUTPUT_LIMIT) return { value, cut: false, length: text.length };
  return { value: text.slice(from, from + READ_OUTPUT_LIMIT), cut: from + READ_OUTPUT_LIMIT < text.length, length: text.length };
}

/** What a task waits on now: its open holds. */
function waitingOf(t: Task) {
  const open = openHolds(t);
  return open.length > 0 ? { holds: open } : {};
}

/** A new row's id, in the board's own shape: twenty hex characters, unique across processes. */
const mintTaskId = (): string => `task_${crypto.randomUUID().replaceAll("-", "").slice(0, 20)}`;

/**
 * The filing each board is running, so the next waits for it. Keyed by request too: another
 * request's board of the same name may be a different board.
 */
const filings = new Map<string, Promise<unknown>>();

/** Run `file` once every earlier filing on the same board has ended. */
async function oneFilingAtATime<T>(board: string, file: () => Promise<T>): Promise<T> {
  const before = filings.get(board) ?? Promise.resolve();
  const mine = before.then(file, file);
  const settled = mine.then(
    () => undefined,
    () => undefined
  );
  filings.set(board, settled);
  try {
    return await mine;
  } finally {
    if (filings.get(board) === settled) filings.delete(board);
  }
}

/**
 * One task as `getTask` reads it, with input, output and metadata each cut to
 * {@link READ_OUTPUT_LIMIT}; its output read from character `outputFrom`. Exported so a woken
 * turn can show an ending in the tool's shape.
 */
export function readTaskView(t: Task, rows: readonly Task[], outputFrom = 0) {
  const taskInput = t.input === undefined ? undefined : readable(t.input);
  const output = t.output === undefined ? undefined : readable(t.output, outputFrom);
  // Its whole length whenever this read is not all of it, so the reader knows where it ends.
  const paged = output !== undefined && (output.cut || outputFrom > 0);
  const metadata = t.metadata === undefined ? undefined : readable(t.metadata);
  const current = currentFor(t, latestCompletedByRoot(rows).get(t.followUpOf ?? t.id));
  const currentOutput = current?.output === undefined ? undefined : readable(current.output);
  return {
    id: t.id,
    goal: t.goal,
    ...(t.title !== undefined ? { title: t.title } : {}),
    status: t.status,
    ...(t.assignee !== undefined ? { assignee: t.assignee } : {}),
    ...(t.context !== undefined ? { context: t.context } : {}),
    ...(t.deps !== undefined ? { deps: t.deps } : {}),
    ...(t.priority !== undefined ? { priority: t.priority } : {}),
    ...(t.labels !== undefined ? { labels: t.labels } : {}),
    ...(metadata !== undefined ? { metadata: metadata.value, ...(metadata.cut ? { metadataCut: true as const } : {}) } : {}),
    attempts: t.attempts,
    ...(t.maxAttempts !== undefined ? { maxAttempts: t.maxAttempts } : {}),
    ...(t.session !== undefined ? { session: t.session } : {}),
    ...(t.resultTo !== undefined ? { resultTo: t.resultTo } : {}),
    ...(t.target !== undefined ? { target: t.target } : {}),
    ...(taskInput !== undefined ? { input: taskInput.value, ...(taskInput.cut ? { inputCut: true as const } : {}) } : {}),
    ...(output !== undefined
      ? { output: output.value, ...(output.cut ? { outputCut: true as const } : {}), ...(paged ? { outputLength: output.length } : {}) }
      : {}),
    ...(t.checkpointed === true ? { checkpoint: true as const } : {}),
    ...(t.statusNote !== undefined ? { statusNote: t.statusNote } : {}),
    ...(t.error !== undefined ? { error: t.error } : {}),
    ...waitingOf(t),
    ...(t.followUpOf !== undefined ? { followUpOf: t.followUpOf } : {}),
    ...(t.parent !== undefined ? { parent: t.parent } : {}),
    ...(t.run != null ? { run: t.run } : {}),
    ...(t.completedAt != null ? { completedAt: t.completedAt } : {}),
    ...(t.steers !== undefined && t.steers.length > 0
      ? {
          steers: t.steers.map((steer) => ({
            message: steer.message,
            from: steer.from,
            ...(steer.by !== undefined ? { by: steer.by } : {}),
            at: steer.at,
            ...(steer.answers !== undefined ? { answers: steer.answers } : {}),
            taken: steer.takenBy === t.attempts,
          })),
        }
      : {}),
    ...(current !== undefined
      ? {
          current: {
            id: current.id,
            ...(currentOutput !== undefined
              ? { output: currentOutput.value, ...(currentOutput.cut ? { outputCut: true as const } : {}) }
              : {}),
          },
        }
      : {}),
  };
}

// ---------------------------------------------------------------------------
// Assignee validation
// ---------------------------------------------------------------------------
/**
 * The participants a board can be assigned to, plus a rendering for error messages: the same
 * list the model is told about, so context and validation agree.
 */
export interface AssigneeRoster {
  /** True when `assignee` names a participant on this board. */
  has(assignee: string): boolean;
  /** Roster rendered for an error message, e.g. `researcher (…), fetch (tool)`. */
  describe(): string;
  /** What to do about `assignee`, which `has` refused: a sentence or two the refusal ends with. */
  refusalHint?(assignee: string): string | undefined;
  /** The one participant a task with no assignee goes to, when there is exactly one. */
  soleAssignee?(): string | undefined;
  /**
   * True when the board's default worker claims unassigned tasks. Otherwise `createTask` gives an
   * unassigned task to {@link soleAssignee}, or refuses it ({@link ownerForUnassigned}).
   */
  readonly claimsUnassigned?: boolean;
}

/**
 * The task tools' roster: fixed, or a function of the running context read on every call that
 * checks an assignee, for a board whose team changes while in use.
 */
export type AssigneeRosterSource =
  | AssigneeRoster
  | ((ctx: BlockContext) => AssigneeRoster | Promise<AssigneeRoster>);

/** The roster a call is checked against: the fixed one, or the function's answer for this context. */
async function rosterFor(
  source: AssigneeRosterSource | undefined,
  ctx: BlockContext,
): Promise<AssigneeRoster | undefined> {
  return typeof source === "function" ? source(ctx) : source;
}

const unknownAssigneeError = (assignee: string, roster: AssigneeRoster) => {
  const hint = roster.refusalHint?.(assignee);
  return {
    ok: false as const,
    error:
      `unknown_assignee: "${assignee}" is not on this board's team. ` +
      `Available: ${roster.describe()}. ` +
      (roster.claimsUnassigned === true
        ? `Name one of these exactly, or leave assignee unset to run the task on the default worker.`
        : `Name one of these exactly.`) +
      (hint === undefined ? "" : ` ${hint}`),
  };
};

/**
 * Who a model's task with no assignee goes to, at its filing and at its release; an unassigned
 * task is queued only when something will take it (actions don't ask: their caller names the
 * owner later).
 *
 * - No roster, or {@link AssigneeRoster.claimsUnassigned}: `undefined`, left unassigned.
 * - One worker ({@link AssigneeRoster.soleAssignee}): it goes to that worker.
 * - A task filed held: `undefined`; its release applies this rule again.
 * - Otherwise: refused, listing who can take it, rather than leaving it queued with nothing to run it.
 */
function ownerForUnassigned(
  roster: AssigneeRoster | undefined,
  held: boolean,
): { assignee: string } | { ok: false; error: string } | undefined {
  if (roster === undefined || roster.claimsUnassigned === true) return undefined;
  const sole = roster.soleAssignee?.();
  if (sole !== undefined) return { assignee: sole };
  if (held) return undefined;
  return {
    ok: false,
    error:
      `assignee_required: nothing on this board starts a task with no assignee, so it would wait and never run. ` +
      `Name one of these as assignee: ${roster.describe()}. Nothing was filed.`,
  };
}

/** The refusal of a release nothing would run, by the filing rule ({@link ownerForUnassigned}): the rule, then the move. */
function noTakerError(taskId: string, roster: AssigneeRoster): string {
  return (
    `no_taker: nothing on this board starts a task with no assignee, so released, task "${taskId}" would ` +
    `wait and never run. Release it naming one of these as assignee: ${roster.describe()}. It stays waiting. ` +
    `Nothing was written.`
  );
}

/**
 * The one gate on writing an assignee: an error result when invalid, `undefined` to proceed.
 * No assignee passes (left as is, or decided by {@link ownerForUnassigned}); with no roster every
 * assignee passes.
 */
export function checkAssignee(
  assignee: string | undefined,
  roster: AssigneeRoster | undefined,
): { ok: false; error: string } | undefined {
  if (roster === undefined || assignee === undefined) return undefined;
  if (roster.has(assignee)) return undefined;
  return unknownAssigneeError(assignee, roster);
}

/** A wrapping ref's own refusal as a soft error: its code and message. */
const refusedError = (err: TaskWriteRefusedError) => ({
  ok: false as const,
  error: `${err.code}: ${err.message}`,
  ...(err.taskId !== undefined ? { taskId: err.taskId } : {}),
});

/** Map a creation-cap breach onto its distinct soft-error code. */
const capError = (err: TaskCapExceededError) => ({
  ok: false as const,
  error:
    err.cap === "enqueued"
      ? ("enqueued_task_cap_exceeded" as const)
      : ("total_task_cap_exceeded" as const),
});

// ---------------------------------------------------------------------------
// Refusals
// ---------------------------------------------------------------------------

/**
 * The one renderer for "this task is finished, so your write was refused": one sentence shape
 * and `snake_case` code, varying only in what would not change.
 */
const terminalWriteToolError = (options: {
  /** `snake_case` code leading the `error` string. */
  code: string;
  taskId: string;
  status: TaskStatus;
  /** The varying clause, a full sentence: what about this task will not change. */
  clause: string;
}) => ({
  ok: false as const,
  taskId: options.taskId,
  error:
    `${options.code}: task "${options.taskId}" is ${options.status}, which is terminal. ` +
    `${options.clause} Add a new task instead.`,
});

/** The `clause` for a write that would have moved the task's status. */
const STATUS_CLAUSE = "Its status will not change again.";
/**
 * Map a declined substrate write onto a recoverable result: the reason behind a `snake_case`
 * prefix in `error`, and `clause` naming what the attempted write would not have changed.
 * `not-my-task` gets its own branch naming the task the caller actually holds
 * (`claimedTaskId`, present exactly when a ticket was), so a model can retry against the right
 * id. The generic branch covers `disallowed` and `lost-claim`.
 */
const declinedWriteToolError = (
  taskId: string,
  declined: Extract<TaskWriteOutcome, { outcome: "declined" }>,
  clause: string,
  claimedTaskId?: string,
) => {
  if (declined.reason === "terminal") {
    return terminalWriteToolError({
      code: "terminal_task_write_declined",
      taskId,
      status: declined.status,
      clause,
    });
  }
  if (declined.reason === "follow-up") {
    return {
      ok: false as const,
      taskId,
      error:
        `follow_up_takes_no_assignee: task "${taskId}" is a follow-up, and it runs in the ` +
        `session of the task it follows, with that task's worker. Its assignee doesn't change. ` +
        `Nothing was written.`,
    };
  }
  if (declined.reason === "not-my-task" && claimedTaskId !== undefined) {
    return {
      ok: false as const,
      taskId,
      error:
        `task_write_declined: you hold task "${claimedTaskId}", not "${taskId}". ` +
        `Nothing was written.`,
    };
  }
  return {
    ok: false as const,
    taskId,
    error:
      `task_write_declined: the write to task "${taskId}" was refused ` +
      `(${declined.reason}); the task is ${declined.status}. ${clause}`,
  };
};

/** Shared output shape for a write by id. */
const okOrError = z.union([
  z.object({ ok: z.literal(true) }),
  z.object({ ok: z.literal(false), error: z.string(), taskId: z.string().optional() }),
]);

// ---------------------------------------------------------------------------
// Questions and follow-ups
// ---------------------------------------------------------------------------

const followUpAssigneeError = (followUpOf: string) => ({
  ok: false as const,
  error:
    `follow_up_takes_no_assignee: a follow-up of "${followUpOf}" runs in that task's session, ` +
    `with its worker, and another worker is another session. Leave assignee unset.`,
});

/**
 * Check a follow-up against its board: the named task is in this board's partition and its root
 * ran with a worker (there is a session to follow up in). A busy session doesn't refuse it: the
 * follow-up starts once the open task ends. Answers the root and its worker.
 */
async function resolveFollowUp(
  collection: TaskCollectionRef,
  followUpOf: string,
): Promise<{ root: string; assignee: string | undefined; id: string } | { ok: false; error: string }> {
  // A durable board reads a finished task by id.
  await collection.load?.([followUpOf]);
  const named = collection.get(followUpOf);
  if (named === undefined) {
    return {
      ok: false as const,
      error: `task_not_found: there is no task "${followUpOf}" on this board to follow up.`,
    };
  }
  const root = named.followUpOf ?? named.id;
  await collection.load?.([root]);
  const rootTask = collection.get(root);
  // A follow-up runs in its root's session with that worker, so a root that never ran has none.
  if (rootTask === undefined || rootTask.assignee === undefined || rootTask.run === undefined) {
    return {
      ok: false as const,
      error:
        `follow_up_of_unrun: task "${followUpOf}" never ran with a worker, so there is ` +
        `no session to follow up in. File a new task instead. Nothing was filed.`,
    };
  }
  // The root's id with the lowest free number. Two concurrent follow-ups pick the same id; the
  // ledger takes it once and the loser files again.
  let number = 1;
  for (;;) {
    await collection.load?.([`${root}-f${number}`]);
    if (collection.get(`${root}-f${number}`) === undefined) break;
    number += 1;
  }
  return { root, assignee: rootTask.assignee, id: `${root}-f${number}` };
}

/**
 * Whether an add failed because its id is taken (durable `resource_already_exists`, or the state
 * backing's "already exists"). Read structurally, to take no engine dependency.
 */
function isTakenTaskId(err: unknown): boolean {
  if ((err as { code?: unknown } | null)?.code === "resource_already_exists") return true;
  return err instanceof Error && /already exists/.test(err.message);
}

/**
 * The metadata key naming the call that filed a row under a board-picked id (a follow-up's), so
 * a replay finds its own row. Server-written only.
 */
const FILED_BY_CALL_KEY = "filedByCall";

/** A caller's metadata, without the keys only the server writes: the notice markers and {@link FILED_BY_CALL_KEY}. */
function taskToolCallerMetadata(metadata: Readonly<Record<string, unknown>>): Record<string, unknown> {
  const { [FILED_BY_CALL_KEY]: _filedBy, ...rest } = withoutNoticeMarkers(metadata) ?? {};
  return rest;
}

/** A follow-up whose id was taken by one filed at the same moment can be filed again. */
function followUpTakenError(id: string) {
  return {
    ok: false as const,
    error: `task_id_taken: another task took the id "${id}" at the same moment. File the follow-up again. Nothing was filed.`,
  };
}

/** Where a task turn's own tools (`askUser`, `reportProgress`) read the row the turn holds. */
export interface TaskTurnToolOptions {
  /** The ledger the task turn's row is on, or `undefined`. Resolve from server-set state only. */
  resolve: (ctx: BlockContext) => Promise<TaskCollectionRef | undefined>;
}

/** {@link createReportProgress}'s options: where it reads the row the turn holds. */
export type ReportProgressOptions = TaskTurnToolOptions;

/** The row a task turn holds, with the ticket that proves it. */
interface HeldTask {
  readonly claim: TaskClaimTicket;
  readonly ledger: TaskCollectionRef;
  readonly row: Task | undefined;
}

/**
 * The row the running task turn holds, or `undefined`: inside a board's drain, the claim its
 * worker body stamped; on a dispatched turn, the row whose run link names this session, request
 * and attempt (written by the receiving gate), with a ticket minted from it. Another request in
 * the task session holds none.
 */
async function claimedRowOf(
  resolve: (ctx: BlockContext) => Promise<TaskCollectionRef | undefined>,
  ctx: BlockContext,
): Promise<HeldTask | undefined> {
  if (!isTaskTurn(ctx)) return undefined;
  const ledger = await resolve(ctx);
  if (ledger === undefined) return undefined;
  const stamped = currentWorkerClaim(ctx);
  if (stamped !== undefined) {
    if (stamped.collectionId !== ledger.collectionId || stamped.session !== ledger.session) return undefined;
    return { claim: stamped, ledger, row: ledger.get(stamped.taskId) };
  }
  const sessionId = runningSessionOf(ctx)?.id;
  const requestId = ctx.request.identity.id;
  if (sessionId === undefined) return undefined;
  // Any status: a row this turn held that has since settled is still its, and a write declines.
  const row = ledger
    .list()
    .find((task) => task.run?.sessionId === sessionId && task.run.requestId === requestId && task.run.attempt === task.attempts);
  if (row === undefined) return undefined;
  return { claim: ticketForClaim(ledger.collectionId, row, ledger.session), ledger, row };
}

/**
 * The worker's `reportProgress({ statusNote?, output? })` tool for a task turn, and when it is
 * `offered` (a task turn holding a running row). Writes to the row the turn holds, never an id
 * from input, through the claim-fenced `reportProgress`. Neither field changes the status; the
 * latest checkpoint is the task's output. Not a public action.
 */
export function createReportProgress(options: ReportProgressOptions) {
  const tool = handler({
    name: "reportProgress",
    description:
      "Report progress on the task you are running: statusNote, a one-line note on where it " +
      "stands, and output, a checkpoint of your result so far. The latest output you report is " +
      "the task's output, so report the whole result so far each time; your final answer becomes " +
      "the output only when you never report one. This doesn't finish the task or change its " +
      "status: the task ends when your turn does.",
    inputSchema: z.object({
      statusNote: z.string().min(1).max(STATUS_NOTE_LIMIT).optional(),
      output: z.unknown().optional(),
    }),
    outputSchema: z.union([
      z.object({ ok: z.literal(true), taskId: z.string() }),
      z.object({ ok: z.literal(false), error: z.string() }),
    ]),
    execute: async (input, ctx) => {
      if (input.statusNote === undefined && input.output === undefined) {
        return {
          ok: false as const,
          error: "progress_takes_a_note_or_output: send statusNote, output, or both. Nothing was written.",
        };
      }
      const held = await claimedRowOf(options.resolve, ctx);
      if (held === undefined) {
        return {
          ok: false as const,
          error: "not_a_task_turn: this turn isn't running a task, so there is no task to report on.",
        };
      }
      const { claim, ledger } = held;
      if (ledger.reportProgress === undefined) {
        return {
          ok: false as const,
          error: `progress_not_supported: task "${claim.taskId}"'s board doesn't take progress reports. Nothing was written.`,
        };
      }
      const outcome: TaskWriteOutcome | undefined = await ledger.reportProgress(
        claim.taskId,
        {
          ...(input.statusNote !== undefined ? { statusNote: input.statusNote } : {}),
          ...(input.output !== undefined ? { output: input.output } : {}),
        },
        { claim },
      );
      if (outcome != null && outcome.outcome === "declined") {
        if (outcome.reason === "terminal") {
          return {
            ok: false as const,
            error:
              `task_finished: task "${claim.taskId}" is ${outcome.status}, so its progress and output ` +
              `no longer change. Nothing was written.`,
          };
        }
        return {
          ok: false as const,
          error:
            `progress_declined: task "${claim.taskId}" is ${outcome.status}, and this turn no longer ` +
            `holds it running (${outcome.reason}). Nothing was written.`,
        };
      }
      return { ok: true as const, taskId: claim.taskId };
    },
  });

  return {
    /** The tool, for a task turn's tool list. */
    tool,
    /** Whether the running turn is offered the tool: a task turn holding a running row. */
    offered: async (ctx: BlockContext): Promise<boolean> => {
      const held = await claimedRowOf(options.resolve, ctx);
      return held !== undefined && held.row?.status === "running";
    },
    /**
     * Keep the row's `statusNote` on what this task turn is doing, as harness-manager does
     * for a harness run: *Thinking…* as the turn starts, then each tool call it makes
     * (`progressNoteOf`: *Reading …*, *Editing …*, *Using <tool>*), throttled
     * (`throttledNotes`) and written through the claim-fenced `reportProgress`, so a
     * replaced attempt's note declines. A call to `reportProgress` is the model's own note:
     * it becomes the latest, so an activity note pending from before it never overwrites it.
     * Hears the request's items (`ctx.response`) until the request ends, a suspension
     * included; call it before each model call, so a turn that resumes notes again. Once per
     * running request: a second call while it hears starts nothing. Does nothing on a turn
     * that holds no running row.
     */
    notesActivity: async (ctx: BlockContext): Promise<void> => {
      const response = ctx.response;
      if (activityNoted.has(response)) return;
      // Marked before the read, so two calls in flight start one listener.
      activityNoted.add(response);
      const held = await claimedRowOf(options.resolve, ctx);
      const report = held?.ledger.reportProgress?.bind(held.ledger);
      if (held === undefined || held.row?.status !== "running" || report === undefined) {
        activityNoted.delete(response);
        return;
      }
      const { claim } = held;
      const notes = throttledNotes(async (statusNote) => (await report(claim.taskId, { statusNote }, { claim }))?.outcome !== "declined");
      let unsubscribe = () => {};
      const ended = onRequestEnded(ctx, () => {
        unsubscribe();
        notes.stop();
        activityNoted.delete(response);
      });
      if (!ended) {
        activityNoted.delete(response);
        return;
      }
      notes.report(progressNoteOf({ kind: "thinking" })!);
      unsubscribe = response.subscribeToItems(
        (item) => {
          const call = (item as { toolCall?: { name?: unknown; arguments?: unknown } }).toolCall;
          if (typeof call?.name !== "string") return;
          const args = typeof call.arguments === "string" ? call.arguments : "";
          const note = call.name === tool.name ? modelNoteOf(args) : progressNoteOf({ kind: "tool", name: call.name, arguments: args });
          if (note !== null) notes.report(note);
        },
        { filter: (item, kind) => item.type === "tool_output" && kind !== "done" },
      );
    },
  };
}

/** The `statusNote` a `reportProgress` call's arguments carry, or `null` while they name none, are still being written, or carry one the tool would refuse (over `STATUS_NOTE_LIMIT`). */
function modelNoteOf(args: string): string | null {
  try {
    const note = (JSON.parse(args) as { statusNote?: unknown } | null)?.statusNote;
    return typeof note === "string" && note.trim() !== "" && note.length <= STATUS_NOTE_LIMIT ? note : null;
  } catch {
    return null;
  }
}

/** The requests whose task turn already notes its activity (`notesActivity`): one listener a request. */
const activityNoted = new WeakSet<ResponseEmitterHandle>();

/** The fields every question to a person carries: what they are asked, and a short heading. */
const promptFields = {
  prompt: z.string().min(1).max(MAX_QUESTION_PROMPT).describe("What you ask the user, in full."),
  title: z.string().min(1).optional().describe("A short heading, a few words, when the prompt is longer than one line."),
};

/**
 * What one `askUser` call asks, batched by the schema, never at run time: one or more questions,
 * or exactly one approval, or exactly one review. A list, not the input's root, because a tool's
 * input must be an object for the model's function call. The createTask `askUser` field takes
 * the same list, so the tool and the field can't drift.
 */
const userQuestionsSchema = z.union([
  z
    .array(z.object({ kind: z.literal("question"), ...promptFields }))
    .min(1)
    .max(MAX_STEERS)
    .describe("One or more questions, each its own answer."),
  z
    .array(
      z.object({
        kind: z.literal("approval"),
        ...promptFields,
        onReject: z
          .enum(["cancel", "continue"])
          .optional()
          .describe('On a task, what a No does: "cancel" (the default) cancels the task; "continue" lets the work go on with the No in its brief. Only on a task.'),
      }),
    )
    .length(1)
    .describe("Exactly one approval: a yes or a no before you do something."),
  z
    .array(
      z.object({
        kind: z.literal("review"),
        ...promptFields,
        data: z.record(z.string(), z.unknown()).describe("The work the user looks at, shown beside the prompt."),
      }),
    )
    .length(1)
    .describe("Exactly one review: a verdict on work the user looks at."),
]);

/** What one `askUser` call asks ({@link userQuestionsSchema}). */
type UserQuestions = z.infer<typeof userQuestionsSchema>;

/** One own hold per question or approval, as a task keeps it; a review is never an own hold. */
function ownQuestionsOf(questions: UserQuestions, deadline: number | undefined): QuestionInit[] {
  const due = deadline !== undefined ? { deadline } : {};
  return questions.flatMap((ask): QuestionInit[] => {
    const title = ask.title !== undefined ? { title: ask.title } : {};
    if (ask.kind === "question") return [{ kind: "question", prompt: ask.prompt, ...title, ...due }];
    if (ask.kind === "approval") return [{ kind: "approval", prompt: ask.prompt, ...title, onReject: ask.onReject ?? "cancel", ...due }];
    if (ask.kind === "review") return [];
    const unhandled: never = ask;
    return unhandled;
  });
}

/**
 * A stop that ended with no answer: its question was withdrawn, or its task cancelled. It says the
 * turn is over, since the model reads here only what this turn was asked, never what the user said
 * meanwhile, and would put the same question again as its reply.
 */
const QUESTION_CALLED_OFF = {
  ok: true as const,
  cancelled: true as const,
  note: "This was called off while you waited: the user doesn't need it any more and has been told. Do nothing more for it, don't ask again, and end your turn without writing a reply.",
};

/** Beside a question the user skipped: without it the model puts the same question again as its reply. */
const QUESTION_SKIPPED_NOTE =
  "The user skipped a question: they chose not to answer it. Don't ask it again, here or in your reply. Go on without the answer if you can; if you can't, say in one line what you left undone.";

/** The answer to one question asked by a stop. */
const stopAnswerSchema = z.union([
  z.object({ prompt: z.string(), answered: z.literal(true), answer: z.unknown() }),
  z.object({ prompt: z.string(), answered: z.literal(false), deadline: z.literal(true) }),
  z.object({ prompt: z.string(), answered: z.literal(false), skipped: z.literal(true) }),
]);

/**
 * Stop the turn for the user ({@link createUserQuestionTool}'s every question but a task's own):
 * an approval, a review, or, with no task, each question in order, so each is its own Inbox
 * entry. On a task, an approval's No applies its `onReject` here, the answer handler.
 */
async function stopForUser(ctx: BlockContext, held: HeldTask | undefined, questions: UserQuestions, deadline: number | undefined) {
  const wait = deadline !== undefined ? { deadline } : {};
  const first = questions[0]!;
  const words = (q: { prompt: string; title?: string }) => ({ prompt: q.prompt, ...(q.title !== undefined ? { title: q.title } : {}), ...wait });
  if (first.kind === "approval") {
    const answer = await ctx.suspendForUser({ kind: "approval", ...words(first) });
    if (answer.cancelled) return QUESTION_CALLED_OFF;
    const said = {
      ok: true as const,
      kind: "approval" as const,
      approved: answer.approved,
      ...(!answer.approved && answer.deadline ? { deadline: true as const } : {}),
      ...(answer.answer !== undefined ? { answer: answer.answer } : {}),
    };
    // The answer handler applies onReject on a task: a No cancels it unless the worker said continue.
    // A deadline's No is nobody's answer, so it cancels nothing.
    if (held === undefined || answer.approved || answer.deadline || (first.onReject ?? "cancel") === "continue") return said;
    const cancelled = await cancelFromTurn(ctx, held.ledger, `No to "${first.prompt}"`);
    return cancelled.outcome === "declined" ? said : { ...said, taskCancelled: true as const };
  }
  if (first.kind === "review") {
    try {
      const answer = await ctx.suspendForUser({ kind: "review", ...words(first), data: first.data });
      if (answer.cancelled) return QUESTION_CALLED_OFF;
      return { ok: true as const, kind: "review" as const, answered: true as const, answer: answer.answer };
    } catch (error) {
      if (!(error instanceof SuspensionTimeoutError)) throw error;
      return { ok: true as const, kind: "review" as const, answered: false as const, deadline: true as const };
    }
  }
  // Questions with no task: one stop each, in order, so each is its own Inbox entry.
  const answers: z.infer<typeof stopAnswerSchema>[] = [];
  for (const ask of questions) {
    try {
      const answer = await ctx.suspendForUser({ kind: "input", optional: true, ...words(ask) });
      if (answer.cancelled) return QUESTION_CALLED_OFF;
      if ("skipped" in answer) {
        answers.push({ prompt: ask.prompt, answered: false as const, skipped: true as const });
        continue;
      }
      answers.push({ prompt: ask.prompt, answered: true as const, answer: answer.answer });
    } catch (error) {
      if (!(error instanceof SuspensionTimeoutError)) throw error;
      answers.push({ prompt: ask.prompt, answered: false as const, deadline: true as const });
    }
  }
  const skipped = answers.some((one) => "skipped" in one);
  return { ok: true as const, kind: "question" as const, answers, ...(skipped ? { note: QUESTION_SKIPPED_NOTE } : {}) };
}

/**
 * Whether this host can stop a turn for the user. `ctx.suspend` is installed on every host and
 * refuses when called where there is no durable execution, so it says nothing; the request host's
 * `resumeWait` is present only with durable execution, and is the verb a board ends a stopped
 * task turn with.
 */
function canStopTurn(ctx: BlockContext): boolean {
  return ctx.suspend !== undefined && requestHostOf(ctx)?.resumeWait !== undefined;
}

/**
 * The worker's `askUser({ questions, deadline? })` tool, and when it is `offered`: a task turn
 * holding a running row, or a host that can stop a request for the user. How the turn waits is
 * the host's, never the model's:
 *
 * - **On a task turn**, questions are the task's own holds: the turn ends and the answers start
 *   its next turn on the same attempt. An approval stops the turn in place where the host can
 *   hold a stop (mirrored as the row's suspension hold), else it is an own hold too. Either way
 *   its `onReject` (`"cancel"` by default) is applied by the answer handler: here, on a No, or
 *   by `updateTask`'s answer for an own hold.
 * - **With no task**, every kind stops the turn (`ctx.suspendForUser`); the Inbox lists it with
 *   no task and the answer is the tool's result. `onReject` is refused by name: nothing to cancel.
 * - **A review** always stops the turn, and is refused by name on a host that can't.
 *
 * One ask per turn ({@link takeTurnWait}), taken before any write, so a durable replay decides
 * as the first run did. Its deadline is the call's, else the host's, else none.
 */
export function createUserQuestionTool(options: TaskTurnToolOptions) {
  const tool = handler({
    name: "askUser",
    description:
      "Ask the user something only they can answer, and wait for it. questions is one or more " +
      '{ kind: "question", prompt }, or exactly one { kind: "approval", prompt } for a yes or a no ' +
      'before you do something, or exactly one { kind: "review", prompt, data } for a verdict on work. ' +
      "Ask every question you have in one call: a turn asks once. When you are running a task, a " +
      "question ends your turn: end it with a short note, and the answers start your next turn on " +
      "the task. Otherwise the answer is this tool's result. On a task, a No to an approval cancels " +
      'the task and ends your turn unless you pass onReject: "continue". Use it instead of guessing. Ask the user only ' +
      "what no teammate or tool can answer: anything one of your delegates can do (listDelegates " +
      "says who does what) is a task for them, filed with createTask.",
    inputSchema: z.object({
      questions: userQuestionsSchema,
      deadline: z
        .number()
        .int()
        .positive()
        .optional()
        .describe("How long to wait, in milliseconds. Omit it to wait as long as the app allows."),
    }),
    outputSchema: z.union([
      // A task's own holds: the turn ends, and the answers start the next one.
      z.object({ ok: z.literal(true), taskId: z.string(), held: z.literal(true), questionIds: z.array(z.string()) }),
      z.object({ ok: z.literal(true), kind: z.literal("approval"), approved: z.boolean(), deadline: z.literal(true).optional(), answer: z.unknown().optional(), taskCancelled: z.literal(true).optional() }),
      z.object({ ok: z.literal(true), kind: z.literal("review"), answered: z.literal(true), answer: z.unknown() }),
      z.object({ ok: z.literal(true), kind: z.literal("review"), answered: z.literal(false), deadline: z.literal(true) }),
      z.object({ ok: z.literal(true), kind: z.literal("question"), answers: z.array(stopAnswerSchema), note: z.string().optional() }),
      z.object({ ok: z.literal(true), cancelled: z.literal(true), note: z.string() }),
      z.object({ ok: z.literal(false), error: z.string() }),
    ]),
    execute: async (input, ctx) => {
      const questions = input.questions;
      const first = questions[0]!;
      const held = await claimedRowOf(options.resolve, ctx);
      const canStop = canStopTurn(ctx);
      // A No that cancelled the task ended the turn: it asks nobody again.
      if (held?.row?.status === "cancelled") {
        return {
          ok: false as const,
          error: `task_cancelled: task "${held.claim.taskId}" is cancelled, so this turn is over. End it with a short note. Nothing was asked.`,
        };
      }
      if (held === undefined && first.kind === "approval" && first.onReject !== undefined) {
        return {
          ok: false as const,
          error: "on_reject_needs_a_task: onReject says what a No does to a task, and this turn isn't running one. Leave it out. Nothing was asked.",
        };
      }
      if (first.kind === "review" && !canStop) {
        return {
          ok: false as const,
          error: "review_needs_a_stop: a review stops your turn until the user gives a verdict, and this app can't stop a turn. Nothing was asked.",
        };
      }
      if (held === undefined && !canStop) {
        return {
          ok: false as const,
          error: "nowhere_to_wait: this turn isn't running a task, and this app can't stop a turn for the user. Nothing was asked.",
        };
      }
      if (takeTurnWait(ctx, held) !== undefined) {
        return {
          ok: false as const,
          error: "one_wait_per_turn: this turn already waits on an answer. Put every question in one askUser call, and ask again after they answer. Nothing was asked.",
        };
      }
      // A task's questions, and an approval on a host that can't stop, hold the task: the turn ends.
      if (held !== undefined && (first.kind === "question" || (first.kind === "approval" && !canStop))) {
        const { claim, ledger } = held;
        const asked = await askMidway(ctx, ledger, ownQuestionsOf(questions, input.deadline));
        if (asked.ok) return { ok: true as const, taskId: claim.taskId, held: true as const, questionIds: [...asked.questions] };
        if (asked.reason === "steer-limit") {
          return {
            ok: false as const,
            error: `question_limit: task "${claim.taskId}" has no room left for another answer. Go on with what you have. Nothing was asked.`,
          };
        }
        const status = ledger.get(claim.taskId)?.status ?? "unknown";
        return {
          ok: false as const,
          error:
            `ask_declined: task "${claim.taskId}" is ${status}, and this turn no longer holds it ` +
            `(${asked.reason}), so it can't wait on your question. Nothing was asked.`,
        };
      }
      // Every other ask stops the turn. Answered, the turn's wait is given back; a stop that
      // suspends ends the request, which gives it back too.
      const answered = await stopForUser(ctx, held, questions, input.deadline);
      releaseTurnWait(ctx);
      return answered;
    },
  });

  return {
    /** The tool, for a turn's tool list. */
    tool,
    /** Whether the running turn is offered the tool: a task turn holding a running row, or a host that can stop a request. */
    offered: async (ctx: BlockContext): Promise<boolean> => {
      if (canStopTurn(ctx)) return true;
      const held = await claimedRowOf(options.resolve, ctx);
      return held !== undefined && held.row?.status === "running";
    },
  };
}

// ---------------------------------------------------------------------------
// Tool factory: closes over the resolver so a mixin instance targets one board.
// ---------------------------------------------------------------------------

/** How {@link buildTaskTools} builds one board's tools. */
interface BuildTaskToolsOptions {
  /** The board's roster, fixed or read per call ({@link AssigneeRosterSource}). */
  readonly roster?: AssigneeRosterSource;
  /** Board qualifier for every tool name ({@link taskToolSuffix}). */
  readonly nameSuffix?: string;
  /**
   * Mixins each tool composes; only {@link taskToolActions} passes the board's own, so the
   * ledger's resource is installed on the action's block.
   */
  readonly uses?: readonly DefinedMixin[];
  /**
   * Present no worker claim. Only {@link taskToolActions} sets it: an action is a caller's move
   * and must not borrow an in-process worker's ticket.
   */
  readonly claimless?: boolean;
  /** Offer `getTask`'s `wait` / `deadline`, on a host that can hold a wait ({@link canHoldWait}). */
  readonly wait?: boolean;
  /** The board starts a ready row at once, so `createTask` files each row once per call. */
  readonly dispatches?: boolean;
}

// `listTasks` and the task-list view share one code path, so a partial answer equals the whole row for row.
export const LIST_TASKS_DESCRIPTION =
  "List tasks on your delegation board, optionally filtered by status or assignee, or the tree " +
  "under one task (under: its id), at every level. Open tasks are listed with the newest finished " +
  "ones; pass the answer's next as cursor for older finished tasks. Each listed task carries its status note and " +
  "the task it is under (parent), never its output: " +
  "read one task's output with getTask. Don't list to wait for a task you filed to end: end " +
  "your turn, and its ending wakes you.";

/** What `listTasks` and the board's task-list view take: optional filters. */
export const listTasksInputSchema = z.object({
  status: z
    .enum(["queued", "running", "waiting", "done", "failed", "cancelled"])
    .optional(),
  assignee: z.string().optional(),
  under: z.string().optional().describe("Only the tasks under this task, at every level: its tree, without the task itself. The tree comes whole, with no next."),
  cursor: z.string().optional().describe("A previous answer's next: the next page of older finished tasks."),
});

/**
 * Read one page of a durable board's finished tasks matching `filter` (the newest, or past
 * `cursor`), so {@link TaskCollectionRef.list} answers them too. A board in memory already holds
 * every task and reads none.
 */
async function readHistoryPage(
  collection: TaskCollectionRef,
  filter: TaskFilter | undefined,
  cursor: string | undefined
): Promise<{ tasks: Task[]; next?: string } | undefined> {
  if (collection.listPage === undefined) return undefined;
  return collection.listPage(filter, cursor !== undefined ? { cursor } : {});
}

/** The board's filter for a list input, or `undefined` for every row. */
function taskListFilter(input: z.infer<typeof listTasksInputSchema>): TaskFilter | undefined {
  const filter = {
    ...(input.status !== undefined ? { status: input.status } : {}),
    ...(input.assignee !== undefined ? { assignee: input.assignee } : {}),
  };
  return Object.keys(filter).length > 0 ? filter : undefined;
}

/**
 * `tasks` as `listTasks` lists them: status note (never output) and the chain's latest completed
 * follow-up. `claimless` (the board's own read) adds spend, times and the lease.
 */
function listedTaskEntries(tasks: readonly Task[], board: readonly Task[], claimless: boolean) {
  const latest = latestCompletedByRoot(board);
  return tasks.map((t) => ({
    id: t.id,
    goal: t.goal,
    ...(t.title !== undefined ? { title: t.title } : {}),
    status: t.status,
    ...(t.assignee !== undefined ? { assignee: t.assignee } : {}),
    attempts: t.attempts,
    ...(t.statusNote !== undefined ? { statusNote: t.statusNote } : {}),
    ...(t.parent !== undefined ? { parent: t.parent } : {}),
    ...(t.run != null ? { run: t.run } : {}),
    // A client's read, never a model's: the action carries it, the tool doesn't.
    ...(claimless ? { spend: taskSpendView(t), updatedAt: t.updatedAt, createdAt: t.createdAt } : {}),
    ...(claimless && t.startedAt !== undefined ? { startedAt: t.startedAt } : {}),
    ...(claimless && t.completedAt !== undefined ? { completedAt: t.completedAt } : {}),
    ...(t.wait != null && t.wait.lapsed !== true && !isTerminalStatus(t.status) ? { waitedOn: true as const } : {}),
    ...(claimless && t.leaseUntil != null ? { leaseUntil: t.leaseUntil } : {}),
    // What a task's screen draws from the board's view alone; a model reads them with getTask.
    ...(claimless && t.error !== undefined ? { error: t.error } : {}),
    ...(claimless && t.deps !== undefined && t.deps.length > 0 ? { deps: t.deps } : {}),
    ...(claimless && t.attachments !== undefined && t.attachments.length > 0 ? { attachments: t.attachments } : {}),
    ...waitingOf(t),
    ...withCurrentId(currentFor(t, latest.get(t.followUpOf ?? t.id))),
  }));
}

/**
 * The rows that show the tasks `ids` names: each one's own and its follow-up chain.
 * `undefined` when an id names no row: read everything.
 */
function tasksShowing(board: readonly Task[], ids: readonly string[]): Task[] | undefined {
  const byId = new Map(board.map((t) => [t.id, t]));
  const chains = new Set<string>();
  for (const id of ids) {
    const named = byId.get(id);
    if (named === undefined) return undefined;
    chains.add(named.followUpOf ?? named.id);
  }
  return board.filter((t) => chains.has(t.followUpOf ?? t.id));
}

/** What the board's task-list view (`views/task-list-view.ts`) answers: the rows `listTasks_<suffix>` lists. */
export const taskListOutputSchema = z.array(listedTaskSchema);

/**
 * A whole board's rows from a cross-session read, answered as an unfiltered list: for a user
 * view of another session's board.
 */
export function taskListEntriesOfBoard(board: readonly Task[]): z.infer<typeof taskListOutputSchema> {
  return listedTaskEntries(board, board, true);
}

/**
 * One board's rows as its task-list view answers them, keyed by task id. A board notice on an
 * unfiltered list, not one under a task, answers just the rows it touches (`view.partial`). Never a model's tool.
 */
export async function taskListEntriesFor(
  collectionId: string,
  collection: TaskCollectionRef | undefined,
  input: z.infer<typeof listTasksInputSchema>,
  view: ViewRunContext | undefined
): Promise<z.infer<typeof taskListOutputSchema>> {
  // The list's refusal (no board this session can file on) is the view's, by its own name.
  if (!collection) {
    throw new FlowError(`The task list can't be read here: ${noBoardError.error}`, { code: noBoardError.error, retryable: false });
  }
  const filter = taskListFilter(input);
  if (input.under !== undefined) {
    const { tasks, board } = await listedUnder(collection, input.under, filter);
    return listedTaskEntries(tasks, board, true);
  }
  // The tasks in play and the newest page of finished ones, or the page past `cursor`.
  const page = await readHistoryPage(collection, filter, input.cursor);
  if (input.cursor !== undefined && page !== undefined) return listedTaskEntries(page.tasks, collection.list(), true);
  const board = collection.list();
  const changed = view?.changed;
  // Only an unfiltered list: a filter is a set a touched row may not belong to.
  if (changed?.kind === "board" && changed.topic.resource === collectionId && filter === undefined) {
    const touched = tasksShowing(board, changed.ids);
    if (touched !== undefined) return view!.partial(listedTaskEntries(touched, board, true));
  }
  return listedTaskEntries(collection.list(filter), board, true);
}

/**
 * The tasks under `id`, at every level: through the ref's own tree read where it has one (a board
 * kept per session reads the boards a task's sessions filed on), else on its one board.
 */
async function tasksUnder(collection: TaskCollectionRef, id: string): Promise<Task[]> {
  return collection.listUnder !== undefined ? collection.listUnder(id) : tasksUnderOnBoard(collection.list(), id);
}

/** `listed` tasks that are also in `tree`: a filter applied to a tree read. */
function withinTree(listed: readonly Task[], tree: readonly Task[]): Task[] {
  const ids = new Set(tree.map((t) => t.id));
  return listed.filter((t) => ids.has(t.id));
}

/**
 * The tasks under `id` matching `filter`, at every level, and the board they are listed against:
 * the one read behind `listTasks({ under })` and the task-list view's. The tree read loads its
 * finished tasks, however old, so the listing is taken after it. It can reach other boards: their
 * tasks are listed as read, the filter applied to them too. A tree is answered whole, so it
 * carries no history cursor.
 */
async function listedUnder(
  collection: TaskCollectionRef,
  id: string,
  filter: TaskFilter | undefined
): Promise<{ tasks: Task[]; board: Task[] }> {
  const tree = await tasksUnder(collection, id);
  const board = collection.list();
  const local = new Set(board.map((t) => t.id));
  const elsewhere = tree.filter((t) => !local.has(t.id) && matchesFilter(t, filter));
  return { tasks: [...withinTree(collection.list(filter), tree), ...elsewhere], board: [...board, ...elsewhere] };
}

/**
 * Build the `taskTools` handler tools directly, for a generator's `tools:` array. These are a
 * model's tools: a cancel through them owes the filing session no notice ({@link taskToolActions}'
 * does). With `options.roster`, `createTask` and `updateTask` reject an unknown assignee.
 */
export function buildTaskTools(resolve: TaskCollectionResolver, options: BuildTaskToolsOptions = {}) {
  const { roster, nameSuffix, uses, claimless = false, wait = false, dispatches = false } = options;
  const defineTool = uses === undefined ? handler : handler.withDefaults({ uses: [...uses] });
  /**
   * The tool names, optionally board-qualified: a generator requires unique names, so a second
   * board's tools need a suffix.
   */
  const named = (base: string): string =>
    nameSuffix === undefined ? base : `${base}_${nameSuffix}`;
  /** How a cancel through this block was made: a model's tool, or a public action (server-set). */
  const via = claimless ? ("action" as const) : ("tool" as const);

  // How to wait on a colleague's result, said once, on createTask: a model told to
  // "ask them and wait" otherwise sends a message.
  const waitHow = wait
    ? " To wait on a colleague's result in this turn, file the task with createTask, then call " +
      "getTask({ id, wait: true }). A message can't be waited on."
    : "";
  const createTaskDescription =
    "File a new task on your delegation board. Returns the new task id. " +
    "Anything one of your delegates can do (find a fact, look something up, draft copy) is a task for them, " +
    "filed here: never a question to the user, and never a message. " +
    "assignee names one of your delegates; leave it unset only when you have one delegate. " +
    "The task starts as its start setting says: at once; after deps, task ids on this board " +
    "that must finish first; or, with held: true, once you release it with updateTask " +
    "({ id, status: \"queued\" }). With askUser it waits until the user answers each question first; the answers join its brief. " +
    "input is a structured payload for the worker. " +
    "maxAttempts is how many tries it gets in all. Every field can change with updateTask until " +
    "the task first starts; after that only a cancel. The board may bound how many tasks wait " +
    "at once and how many it may hold in total: enqueued_task_cap_exceeded means too many tasks " +
    "are already waiting to run, and total_task_cap_exceeded is the lifetime ceiling, which " +
    "draining does not reset. Working a task yourself, end your turn once you have filed its " +
    "pieces: each piece's ending wakes you with its result." +
    waitHow;
  const createTaskFields = {
    goal: z.string(),
    title: z
      .string()
      .min(1)
      .optional()
      .describe(
        "A short label for the task, a few words, shown where the task is listed. The goal is the " +
          "full brief; give a title that is not just the goal restated. Omit it and the goal's first sentence is shown, cut short.",
      ),
    context: z.string().optional().describe("What the worker should know beside the goal."),
    assignee: z.string().optional(),
    deps: z.array(z.string()).optional(),
    priority: z.number().optional(),
    // `unknown` has no type, so a model may send this payload as a JSON string.
    input: z
      .record(z.string(), z.unknown())
      .optional()
      .describe("Structured payload handed to the worker as the task's input: a JSON object, not a string."),
    labels: z.array(z.string()).optional(),
    metadata: z.record(z.string(), z.unknown()).optional(),
    followUpOf: z
      .string()
      .optional()
      .describe(
        "The id of a task this one follows up. It runs in that task's session, with its " +
          "worker, and its result goes where that task's went, so leave assignee, target and resultTo unset; " +
          "if that session is still working a task, it starts " +
          "once that task ends.",
      ),
    held: z
      .boolean()
      .optional()
      .describe("File the task held: it doesn't start until you release it with updateTask."),
    askUser: userQuestionsSchema
      .optional()
      .describe(
        "What to ask the user before the task starts, as askUser takes it: one or more questions, or one approval. " +
          'It waits until every one is answered, and each answer joins its brief. A No to an approval cancels the task unless you pass onReject: "continue". ' +
          "Set only when filing.",
      ),
    session: z
      .enum(["new", "ongoing"])
      .optional()
      .describe("Where it runs: a session of its own (new, the default), or the delegate's ongoing session."),
    resultTo: z
      .enum(["filer", "conversation"])
      .optional()
      .describe("Who hears its result: you (filer, the default), or the conversation, under the delegate's name."),
    target: z
      .string()
      .min(1)
      .optional()
      .describe(
        "Only when you were given one: a workgroup the assignee is in, by its id. " +
          "The task runs in the assignee's session in that workgroup. Set only when filing.",
      ),
    maxAttempts: z.number().int().positive().optional().describe("How many tries the task gets in all."),
    parent: z
      .string()
      .min(1)
      .optional()
      .describe(
        "The task on this board this one is under. Omitted, a task filed from a task's turn is under that task. " +
          "A task ends after every task under it. Set only when filing.",
      ),
    // Every field `updateTask` edits is one a filing sets, plus the filing-only keys above.
  } satisfies Record<TaskUpdateField, z.ZodTypeAny> & Record<string, z.ZodTypeAny>;
  type NewTaskInput = z.infer<z.ZodObject<typeof createTaskFields>>;
  /**
   * The fields that would make a filing wait, refused by name before parsing (the schema doesn't
   * name them, so a parse would drop them and file a task the caller thinks it waits on).
   */
  const WAIT_FIELDS = ["wait", "deadline", "timeoutMs"] as const;
  type FollowUp = { root: string; assignee: string | undefined; id: string };

  /**
   * The refusal for work an open task already holds: the same goal (case and spacing ignored) for
   * the same worker and target, naming the open task by title.
   */
  function openSameWork(
    collection: TaskCollectionRef,
    assignee: string,
    target: string | undefined,
    goal: string,
  ): string | undefined {
    const same = (text: string) => text.trim().replace(/\s+/g, " ").toLowerCase();
    const open = collection
      .list()
      .find(
        (row) =>
          row.assignee === assignee &&
          // Work in another workgroup is its own: the same worker can be in several.
          row.target === target &&
          !isTerminalStatus(row.status) &&
          same(row.goal) === same(goal),
      );
    if (open === undefined) return undefined;
    return (
      `already_open: task "${taskTitle(open)}" (${open.id}) is this same work for ${assignee}, and it is still ` +
      `${open.status}. Nothing was filed. Say that task is on it. To change it, send it a message with updateTask; ` +
      `to replace it, cancel it first.`
    );
  }

  async function decideOnce<T>(
    ctx: BlockContext,
    memoize: boolean,
    name: string,
    decide: () => Promise<T>,
  ): Promise<T> {
    const call = memoize ? toolCallOf(ctx) : undefined;
    return call !== undefined && ctx.runOnce !== undefined
      ? ctx.runOnce(`fsd.decide.${name}:${call.logicalId}`, decide)
      : decide();
  }

  /**
   * A new task's checks, in order: the follow-up, then the assignee; the creation cap comes last,
   * at the write. With `memoize` the follow-up's checks and id are recorded with the call, so a
   * replay doesn't re-count against a board that now holds it.
   */
  async function checkNewTask(
    ctx: BlockContext,
    collection: TaskCollectionRef,
    input: NewTaskInput,
    memoize: boolean,
  ): Promise<{ init: TaskInit; followUp: FollowUp | undefined } | { ok: false; error: string }> {
    if (input.askUser?.[0]?.kind === "review") {
      return {
        ok: false as const,
        error:
          "review_needs_a_turn: a review asks for a verdict on work, and a task being filed has done none. " +
          "File it without the review; its worker asks for one with askUser. Nothing was filed.",
      };
    }
    let followUp: FollowUp | undefined;
    if (input.followUpOf !== undefined) {
      const followUpOf = input.followUpOf;
      const check = async () => resolveFollowUp(collection, followUpOf);
      const call = memoize ? toolCallOf(ctx) : undefined;
      const resolved =
        call !== undefined && ctx.runOnce !== undefined
          ? await ctx.runOnce(`fsd.followUp:${call.logicalId}`, check)
          : await check();
      if ("error" in resolved) return resolved;
      followUp = resolved;
    }
    let assignee = followUp !== undefined ? followUp.assignee : input.assignee;
    // Failure order: no board → unknown assignee → creation cap. A phantom assignee must not consume
    // cap budget, and is the more useful thing to tell a model.
    const bad =
      assignee === undefined
        ? undefined
        : await decideOnce(ctx, memoize, "assignee", async () => checkAssignee(assignee, await rosterFor(roster, ctx)) ?? null);
    if (bad) return bad;
    // A model's unassigned task is filed only where something will take it; decided once per call
    // since the roster can change before a replay. An action's caller names the owner later.
    if (assignee === undefined && !claimless) {
      const owner = await decideOnce(ctx, memoize, "unassigned", async () =>
        ownerForUnassigned(await rosterFor(roster, ctx), input.held === true) ?? null,
      );
      if (owner !== null && "error" in owner) return owner;
      if (owner !== null) assignee = owner.assignee;
    }
    // One piece of work, one task: the same goal for the same worker while one is open is a
    // duplicate start. Decided once per call. `resultTo: "conversation"` keeps its own rule.
    const worker = assignee ?? (await rosterFor(roster, ctx))?.soleAssignee?.();
    const open =
      followUp === undefined && worker !== undefined && input.resultTo !== "conversation"
        ? await decideOnce(ctx, memoize, "same-work", async () => openSameWork(collection, worker, input.target, input.goal) ?? null)
        : null;
    if (open) return { ok: false as const, error: open };
    // The task this one is under: one on this board the filing names, else the task whose request
    // files it, claimed or not (a cancelled task's run is still its filer), server-set. An action
    // works none.
    if (input.parent !== undefined) await collection.load?.([input.parent]);
    if (input.parent !== undefined && collection.get(input.parent) === undefined) {
      return {
        ok: false as const,
        error: `no_such_parent: there is no task "${input.parent}" on this board to file under. Name a task listTasks shows, or leave parent unset. Nothing was filed.`,
      };
    }
    const parent = input.parent ?? (claimless ? undefined : currentWorkerTask(ctx)?.taskId);
    return {
      init: {
        goal: input.goal,
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.context !== undefined ? { context: input.context } : {}),
        ...(assignee !== undefined ? { assignee } : {}),
        ...(followUp !== undefined ? { id: followUp.id, followUpOf: followUp.root } : {}),
        ...(input.deps !== undefined ? { deps: input.deps } : {}),
        ...(input.priority !== undefined ? { priority: input.priority } : {}),
        ...(input.input !== undefined ? { input: input.input } : {}),
        ...(input.labels !== undefined ? { labels: input.labels } : {}),
        // A caller's metadata never carries a notice marker, nor the call that filed a row.
        ...(input.metadata !== undefined ? { metadata: taskToolCallerMetadata(input.metadata) } : {}),
        ...(input.held === true ? { held: true } : {}),
        ...(input.askUser !== undefined ? { askUser: ownQuestionsOf(input.askUser, undefined) } : {}),
        ...(input.session !== undefined ? { session: input.session } : {}),
        ...(input.resultTo !== undefined ? { resultTo: input.resultTo } : {}),
        ...(input.target !== undefined ? { target: input.target } : {}),
        ...(input.maxAttempts !== undefined ? { maxAttempts: input.maxAttempts } : {}),
        ...(parent !== undefined ? { parent } : {}),
      },
      followUp,
    };
  }

  /**
   * Run a new task's write, turning its own refusals (creation cap, a follow-up id taken
   * concurrently) into `createTask`'s soft errors. Every other throw propagates.
   */
  async function fileNewTask<T>(
    followUp: FollowUp | undefined,
    write: () => Promise<T>,
  ): Promise<T | { ok: false; error: string }> {
    try {
      return await write();
    } catch (err) {
      // A creation cap is a soft error the model can act on.
      if (err instanceof TaskCapExceededError) return capError(err);
      // A wrapping ref's own rule refused the filing.
      if (err instanceof TaskWriteRefusedError) return refusedError(err);
      // A filing the board can't run as asked; the message names the rule.
      if (err instanceof TaskFilingRefusedError) return { ok: false as const, error: err.message };
      // A follow-up's id was taken by one filed at the same moment.
      if (followUp !== undefined && isTakenTaskId(err)) return followUpTakenError(followUp.id);
      throw err;
    }
  }

  const createTask = defineTool({
    name: named("createTask"),
    description: createTaskDescription,
    // Passthrough, so a field it doesn't take reaches `execute` to be refused by name, not dropped.
    inputSchema: z.object(createTaskFields).passthrough(),
    outputSchema: z.union([
      z.object({ ok: z.literal(true), taskId: z.string(), status: z.literal("waiting").optional() }),
      z.object({ ok: z.literal(false), error: z.string() }),
    ]),
    execute: async (raw, ctx) => {
      const input = raw as NewTaskInput & Record<string, unknown>;
      const waitFields = WAIT_FIELDS.filter((field) => input[field] !== undefined);
      if (waitFields.length > 0) {
        return {
          ok: false as const,
          error:
            `create_task_does_not_wait: createTask takes no ${waitFields.join(" or ")}; it only files a task. ` +
            (wait
              ? "To wait for its result, file it, then call getTask({ id, wait: true }) with the id it returns. "
              : "You can't wait on a task here: you hear when it ends. ") +
            "Nothing was filed.",
        };
      }
      // The schema doesn't name the old field, so a parse would drop it and file a task that waits on nothing.
      if (input.questions !== undefined) {
        return {
          ok: false as const,
          error:
            'questions_renamed: createTask\'s questions is now askUser, one or more { kind: "question", prompt } or ' +
            'exactly one { kind: "approval", prompt }. Nothing was filed.',
        };
      }
      // Anything else it doesn't take, most often a setting for the worker put beside `goal`: dropping it would
      // file a task that does something other than what was asked.
      const unknown = Object.keys(input).filter((field) => input[field] !== undefined && !(field in createTaskFields));
      if (unknown.length > 0) {
        return {
          ok: false as const,
          error:
            `unknown_field: createTask takes no ${unknown.join(" or ")}. ` +
            "What the worker itself takes goes inside input: { goal, input: { … } }. Nothing was filed.",
        };
      }
      // A follow-up takes the task's worker: another worker is another
      // session. Refused at input, before the board is read.
      if (input.followUpOf !== undefined && input.assignee !== undefined) {
        return followUpAssigneeError(input.followUpOf);
      }
      const collection = await resolve(ctx);
      if (!collection) return noBoardError;
      // One filing at a time per board: sibling calls run at once, and the same-work check must see
      // the other's row. A follow-up keeps its own race rule.
      const file = async () => {
        // Recorded with the call on a board that starts work, so a replay decides as the first call did.
        const checked = await checkNewTask(ctx, collection, input, dispatches);
        if ("error" in checked) return checked;
        // The turn's files join the task's brief, as copies the board's scope keeps.
        const kept = await keepTurnFiles(ctx);
        if ("error" in kept) return kept;
        const init = kept.files.length === 0 ? checked.init : { ...checked.init, attachments: kept.files };
        const write = () =>
          fileNewTask(checked.followUp, async () => {
            // On a board that starts a ready row at once, a filing starts work:
            // once per call, so a replay finds its own row.
            const filed = dispatches
              ? await fileReady(ctx, collection, init)
              : { ok: true as const, taskId: (await collection.createTask(init)).id };
            return input.held === true ? { ...filed, status: "waiting" as const } : filed;
          });
        // A call that kept files records its outcome (a refusal too, which drops the copies), so a
        // replay answers as the first call did instead of naming deleted files.
        const call = toolCallOf(ctx);
        const result =
          kept.files.length > 0 && call !== undefined && ctx.runOnce !== undefined
            ? await ctx.runOnce(`fsd.briefFiles.filing:${call.logicalId}`, write)
            : await write();
        // A refused filing's copies have no row to name them and are never swept: drop them. A throw
        // leaves them, as it may have filed the task.
        if (!result.ok) await discardAttachmentsForUser(ctx, kept.files);
        return result;
      };
      return input.followUpOf === undefined ? oneFilingAtATime(`${ctx.request.identity.id}\u0000${collection.collectionId}\u0000${collection.session ?? ""}`, file) : file();
    },
  });

  /**
   * Keep the turn's files for the task's brief, each copied into the filer's own scope, once per
   * call. Files that can't be kept refuse the filing: a task is never filed without them.
   */
  async function keepTurnFiles(ctx: BlockContext): Promise<{ files: FileContent[] } | { ok: false; error: string }> {
    const turn = ctx.request?.attachments ?? [];
    if (turn.length === 0) return { files: [] };
    const keep = () => keepAttachmentsForUser(ctx, turn);
    const call = toolCallOf(ctx);
    try {
      const files = call !== undefined && ctx.runOnce !== undefined ? await ctx.runOnce(`fsd.briefFiles:${call.logicalId}`, keep) : await keep();
      return { files };
    } catch (error) {
      const why = errorText(error);
      return {
        ok: false as const,
        error: `task_files_not_kept: the files sent with this message couldn't be kept with the task: ${why} Nothing was filed.`,
      };
    }
  }

  /**
   * File a row ready, once per call: its id is recorded with the call so a replay finds its row.
   * Without a tool call or `runOnce` it is a plain unguarded `createTask`.
   */
  async function fileReady(ctx: BlockContext, collection: TaskCollectionRef, init: TaskInit) {
    const call = toolCallOf(ctx);
    if (call === undefined || ctx.runOnce === undefined) {
      const task = await collection.createTask(init);
      return { ok: true as const, taskId: task.id };
    }
    const id = await ctx.runOnce(`fsd.dispatch.plan:${call.logicalId}`, async () => init.id ?? mintTaskId());
    // A minted id is this call's alone. A follow-up's id is picked from the board, so a row with it
    // is this call's only when it names this call; otherwise the add refuses it as taken.
    const picked = init.id !== undefined;
    await collection.load?.([id]);
    const existing = collection.get(id);
    if (existing !== undefined && (!picked || existing.metadata?.[FILED_BY_CALL_KEY] === call.logicalId)) {
      return { ok: true as const, taskId: id };
    }
    const task = await collection.createTask(
      picked ? { ...init, id, metadata: { ...(init.metadata ?? {}), [FILED_BY_CALL_KEY]: call.logicalId } } : { ...init, id }
    );
    return { ok: true as const, taskId: task.id };
  }

  /** The fields `updateTask` edits, each by its rule in the field table (`TASK_FIELD_RULES`). */
  const updateFields = {
    goal: z.string().min(1).optional(),
    title: z.string().min(1).optional(),
    context: z.string().optional(),
    input: z.record(z.string(), z.unknown()).optional().describe("The task's structured input, replaced whole."),
    deps: z.array(z.string()).optional().describe("Task ids on this board that must finish first, replaced whole."),
    priority: z.number().optional(),
    labels: z.array(z.string()).optional().describe("The task's labels, replaced whole: send the full list."),
    metadata: z.record(z.string(), z.unknown()).optional().describe("Keys merged over the task's metadata."),
    assignee: z.string().optional().describe("One of your delegates."),
    maxAttempts: z.number().int().positive().optional(),
    // Exactly the table's fields: one added on either side alone fails to compile.
  } as const satisfies Record<TaskUpdateField, z.ZodTypeAny>;
  type UpdateField = keyof typeof updateFields;
  const UPDATE_FIELDS = Object.keys(updateFields) as UpdateField[];
  /** The filing settings: chosen when a task is filed, and refused by name on an update. */
  const FILING_SETTINGS = ["session", "resultTo", "target"] as const;

  /** The fields a refusal names: the table's words, a status read as a hold or a release. */
  const fieldNames = (fields: readonly TaskEditField[]): string =>
    fields.map((field) => (field === "held" ? "a hold or a release" : field)).join(", ");

  /** The refusal for a message on a finished task: the rule, then the move. */
  const FINISHED_TAKES_NO_MESSAGE = "a finished task takes no message; file a follow-up";

  /** The refusal for an edit the field table no longer allows, naming the fields, state and move. */
  const lockedError = (task: Task, fields: readonly TaskEditField[]) => {
    if (isTerminalStatus(task.status)) {
      const rule = fields.includes("message")
        ? `${FINISHED_TAKES_NO_MESSAGE} with createTask({ followUpOf: "${task.id}" }) to correct or extend it. ` +
          `Task "${task.id}" is ${task.status}, so nothing about it changes, its output included (${fieldNames(fields)}).`
        : `task "${task.id}" is ${task.status}, so nothing about it changes, its output included (${fieldNames(fields)}). ` +
          `File a follow-up with createTask({ followUpOf: "${task.id}" }) for more work.`;
      return { ok: false as const, taskId: task.id, error: `task_finished: ${rule} Nothing was written.` };
    }
    const reassign = fields.includes("assignee")
      ? ` A started task keeps one accountable worker: to move it, cancel it and file it again.`
      : "";
    return {
      ok: false as const,
      taskId: task.id,
      error:
        `field_locked_after_start: ${fieldNames(fields)} can't change once a task starts, and task ` +
        `"${task.id}" has started (it is ${task.status}).${reassign} Until it finishes you can cancel it ` +
        `(status: "cancelled"), or file a follow-up once it ends. Nothing was written.`,
    };
  };

  const updateTask = defineTool({
    name: named("updateTask"),
    description:
      "Change a task you filed. Every field changes only before the task first starts: goal, " +
      "title, context, input, deps, priority, labels (the full list), metadata, assignee (one of " +
      "your delegates) and maxAttempts; and status: \"waiting\" holds it, \"queued\" releases a held " +
      "task. status: \"cancelled\" cancels it, any time until it finishes, and is sent alone. " +
      "message steers the task until it finishes, and is sent alone: the words join its brief, " +
      "and a running task's worker reads them before its next model call. It uses none of the " +
      "task's tries and never cancels it. A finished task changes no more, and takes no message: file a " +
      "follow-up instead. answers names one of the task's open questions, by its id, with message: only one " +
      "its worker asked you midway; the user answers the rest. A refusal names the rule.",
    // Passthrough, so a filing setting reaches `execute` to be refused by name.
    inputSchema: z
      .object({
        id: z.string(),
        ...updateFields,
        status: z.enum(["waiting", "queued", "cancelled"]).optional(),
        message: z
          .string()
          .min(1)
          .optional()
          .describe("Words for the task while it is open, sent alone: they join its brief. Uses no try, never cancels."),
        answers: z
          .string()
          .min(1)
          .optional()
          .describe("The id of the open question message answers (getTask lists them under holds). Sent with message only."),
        ...(claimless
          ? {
              done: z
                .boolean()
                .optional()
                .describe("An approval's answer, with answers: true gives the go, false says no. message is an optional note."),
            }
          : {}),
      })
      .passthrough(),
    outputSchema: z.union([
      // A cancel names the dependents it took along; a kept message says what didn't follow it (`note`).
      // A discard of a row under an old status says so, and names the open tasks left waiting on it (`stranded`).
      z.object({
        ok: z.literal(true),
        cancelled: z.array(z.string()).optional(),
        note: z.string().optional(),
        discarded: z.literal(true).optional(),
        stranded: z.array(z.string()).optional(),
      }),
      z.object({ ok: z.literal(false), error: z.string(), taskId: z.string().optional() }),
    ]),
    execute: async (input, ctx) => {
      const settings = FILING_SETTINGS.filter((field) => (input as Record<string, unknown>)[field] !== undefined);
      if (settings.length > 0) {
        return {
          ok: false as const,
          taskId: input.id,
          error:
            `filing_setting_fixed: ${settings.join(", ")} ${settings.length === 1 ? "is" : "are"} chosen when a task ` +
            `is filed and never ${settings.length === 1 ? "changes" : "change"}. To change ${settings.length === 1 ? "it" : "them"}, ` +
            `cancel the task and file it again. Nothing was written.`,
        };
      }
      const fields = UPDATE_FIELDS.filter((field) => input[field] !== undefined);
      const message = input.message;
      // An answer is its own write, decided apart from every edit.
      const answers = input.answers;
      const done = (input as { done?: unknown }).done;
      if (answers !== undefined || done !== undefined) {
        return answerQuestion(ctx, { id: input.id, answers, message, done, fields, status: input.status });
      }
      if (input.status === "cancelled" && (fields.length > 0 || message !== undefined)) {
        const sent = [...fields, ...(message !== undefined ? ["message"] : [])];
        return {
          ok: false as const,
          taskId: input.id,
          error:
            `cancel_takes_no_edits: a cancel is sent alone, and this one came with ${sent.join(", ")}. ` +
            `Cancel it, or edit it, not both. Nothing was written.`,
        };
      }
      // Sent with an edit or a hold, a message could land while the other is refused, so the pair is refused first.
      if (message !== undefined && input.status !== "cancelled" && (fields.length > 0 || input.status !== undefined)) {
        const sent = [...fields, ...(input.status !== undefined ? ["status"] : [])];
        return {
          ok: false as const,
          taskId: input.id,
          error:
            `message_takes_no_edits: a message is sent alone, and this one came with ${sent.join(", ")}. ` +
            `Send the edit and the message as two calls. Nothing was written.`,
        };
      }
      if (input.status === undefined && fields.length === 0 && message === undefined) {
        return {
          ok: false as const,
          taskId: input.id,
          error:
            `nothing_to_update: name a field to change beside id, flat, such as updateTask({ id, priority: 2 }), ` +
            `or a status. Nothing was written.`,
        };
      }
      const collection = await resolve(ctx);
      if (!collection) return noBoardError;
      await collection.load?.([input.id]);
      const current = collection.get(input.id);
      if (!current) return taskNotFoundError(input.id);

      // A row stored under a status the board no longer knows refuses every write by that word, a
      // cancel included: a person's or an app's cancel discards it, with the holds and wait on it.
      // A model's cancel keeps the refusal.
      if (input.status === "cancelled" && via === "action" && !isTaskStatus(current.status) && collection.discard !== undefined) {
        // A delete: only for a caller who reaches the row, by the request's verified identity, as a retry.
        if (!callerReaches(ctx, current)) return taskNotFoundError(input.id);
        const discarded = await collection.discard(input.id);
        if (discarded.outcome === "declined") return declinedWriteToolError(input.id, discarded, STATUS_CLAUSE);
        // No cascade: that would read the old row as ended. The open tasks that named it, as a
        // dependency or as their parent, stay as they are, so the caller is told which.
        const stranded = collection
          .list()
          .filter((task) => !isTerminalStatus(task.status) && (task.deps?.includes(input.id) === true || task.parent === input.id))
          .map((task) => task.id);
        return { ok: true as const, discarded: true as const, ...(stranded.length > 0 ? { stranded } : {}) };
      }
      if (input.status === "cancelled") {
        try {
          // A model's own cancel in its own turn: the call's result tells its filer, so it owes no notice.
          // A task waiting on a user is cancelled under its stop's fence, and its run resumes `cancelled`.
          const outcome: TaskWriteOutcome | undefined = await cancelAndResume(ctx, collection, input.id, undefined, {
            via,
            ...(via === "tool" ? { viaTool: true } : {}),
          });
          if (outcome != null && outcome.outcome === "declined") {
            const now = collection.get(input.id) ?? { ...current, status: outcome.status };
            return isTerminalStatus(outcome.status)
              ? lockedError(now, ["cancel"])
              : declinedWriteToolError(input.id, outcome, STATUS_CLAUSE);
          }
        } catch (err) {
          if (err instanceof TaskWriteRefusedError) return refusedError(err);
          throw err;
        }
        // The dependents the cancel took along, named here: a filer's own cancel suppresses their notices.
        const cancelledRow = collection.get(input.id);
        await collection.loadCancelledBy?.(input.id);
        const cancelled = cancelledRow === undefined ? [] : cancelledDependents(cancelledRow, collection.list());
        return cancelled.length > 0 ? { ok: true as const, cancelled } : { ok: true as const };
      }

      const edits: TaskEditField[] = [
        ...fields,
        ...(input.status !== undefined ? (["held"] as const) : []),
        ...(message !== undefined ? (["message"] as const) : []),
      ];
      // Refused up front when the state already rules it out, and decided again inside the write. A
      // step's hold and a conversation-result task's attempts name their own refusal at the write.
      const ownRule =
        input.status !== undefined || (input.maxAttempts !== undefined && current.resultTo === "conversation");
      // A hold or release is decided by the write (an unknown status declines `unknown-status` there).
      const locked = ownRule ? [] : lockedFields(current, edits);
      if (locked.length > 0) return lockedError(current, locked);
      // A message's checks run before any write, so an edit-and-steer call never half-applies.
      if (message !== undefined) {
        if (isTerminalStatus(current.status)) return lockedError(current, ["message"]);
        // Each open question reserves its answer's place under the cap; a message to a running task's
        // open external wait answers it in that place.
        const answersWait = current.status === "waiting" && externalHoldOf(current) !== undefined;
        if (!answersWait && steerPlacesTaken(current) >= MAX_STEERS) return steerLimitError(input.id);
        if (collection.steer === undefined) {
          return {
            ok: false as const,
            taskId: input.id,
            error: `message_not_supported: task "${input.id}"'s board takes no message. Nothing was written.`,
          };
        }
      }
      if (input.assignee !== undefined && input.assignee !== current.assignee) {
        const bad = checkAssignee(input.assignee, await rosterFor(roster, ctx));
        if (bad) return bad;
      }
      // A release follows the filing rule for its assignee: an unassigned task goes to the
      // roster's one worker, and is refused where nothing would take it, so it never waits
      // queued with nothing to run it. An action's caller names the owner itself.
      let releasedTo: string | undefined;
      if (input.status === "queued" && input.assignee === undefined && current.assignee === undefined && !claimless) {
        const known = await rosterFor(roster, ctx);
        const owner = ownerForUnassigned(known, false);
        if (owner !== undefined && "error" in owner) {
          return { ok: false as const, taskId: input.id, error: noTakerError(input.id, known!) };
        }
        releasedTo = owner?.assignee;
      }
      if (fields.length > 0 || input.status !== undefined) {
        const patch: TaskSettingsPatch = {
          ...(input.status === "waiting" ? { held: true } : {}),
          ...(input.status === "queued" ? { held: false } : {}),
          ...(releasedTo !== undefined ? { assignee: releasedTo } : {}),
          ...Object.fromEntries(fields.map((field) => [field, input[field]])),
          // Nor can a patch forge, clear or settle a notice marker, or the call that filed the row.
          ...(input.metadata !== undefined ? { metadata: taskToolCallerMetadata(input.metadata) } : {}),
        };
        let outcome: TaskWriteOutcome | undefined;
        try {
          outcome = await collection.patchSettings(input.id, patch);
        } catch (err) {
          if (err instanceof TaskFilingRefusedError) return { ok: false as const, taskId: input.id, error: err.message };
          if (err instanceof TaskWriteRefusedError) return refusedError(err);
          throw err;
        }
        if (outcome != null && outcome.outcome === "declined") {
          const now = collection.get(input.id) ?? { ...current, status: outcome.status };
          if (outcome.reason === "started" || outcome.reason === "terminal") {
            const lockedNow = lockedFields(now, edits);
            return lockedError(now, lockedNow.length > 0 ? lockedNow : edits);
          }
          return declinedWriteToolError(input.id, outcome, "Nothing was written.");
        }
      }
      if (message !== undefined) {
        // The sender is how the caller was built (model tool or action), never input.
        const userId = (ctx as { user?: { identity?: { userId?: string } } }).user?.identity?.userId;
        const from = via === "tool" ? { from: "filer" as const } : { from: "user" as const, ...(userId !== undefined ? { by: userId } : {}) };
        let steered: TaskWriteOutcome | undefined;
        try {
          steered = await collection.steer!(input.id, { message, ...from });
        } catch (err) {
          if (err instanceof TaskWriteRefusedError) return refusedError(err);
          throw err;
        }
        if (steered != null && steered.outcome === "declined") {
          if (steered.reason === "steer-limit") return steerLimitError(input.id);
          const now = collection.get(input.id) ?? { ...current, status: steered.status };
          if (steered.reason === "terminal") return lockedError(now, ["message"]);
          return declinedWriteToolError(input.id, steered, "The message was not kept.");
        }
        if (steered?.outcome === "recorded" && steered.note !== undefined) return { ok: true as const, note: steered.note };
      }
      return { ok: true as const };
    },
  });

  /**
   * Answer a task's open question or approval: kept as a steer carrying the hold's id; the last
   * answer lets the work go on, in the same write. First checks the caller reaches the row; one it
   * doesn't is answered not found. Through the public action it answers any open hold, as the
   * user; through the filer's tool, only a midway question on a task not routed to a workgroup.
   */
  async function answerQuestion(
    ctx: BlockContext,
    input: { id: string; answers: string | undefined; message: string | undefined; done: unknown; fields: readonly string[]; status: string | undefined }
  ) {
    const refuse = (error: string) => ({ ok: false as const, taskId: input.id, error: `${error} Nothing was written.` });
    if (input.answers === undefined) {
      return refuse("done_without_answers: done answers an approval, and names it with answers. Send both.");
    }
    if (input.fields.length > 0 || input.status !== undefined) {
      const sent = [...input.fields, ...(input.status !== undefined ? ["status"] : [])];
      return refuse(`answer_takes_no_edits: an answer is sent alone, with message, and this one came with ${sent.join(", ")}. Send them as two calls.`);
    }
    const collection = await resolve(ctx);
    if (!collection) return noBoardError;
    await collection.refresh?.(input.id);
    const row = collection.get(input.id);
    if (row === undefined || !callerReaches(ctx, row)) return taskNotFoundError(input.id);
    const hold = row.holds?.find((h) => h.id === input.answers);
    if (hold === undefined || !isOwnHold(hold)) {
      return refuse(`no_such_question: task "${input.id}" holds no question "${input.answers}". Read its open questions with getTask.`);
    }
    if (hold.ask.kind === "external") {
      return refuse(
        `wait_is_not_a_question: "${input.answers}" is the task waiting on something outside the board, not a question. ` +
          "Send what you know as a message instead.",
      );
    }
    if (!claimless && (hold.midway !== true || row.target !== undefined || row.targetSessionId !== undefined)) {
      return refuse(
        `question_is_the_users: "${input.answers}" is the user's to answer` +
          (hold.midway === true ? ", since the task runs in a workgroup" : ", since it was asked when the task was filed") +
          ". They answer it from their Inbox. Send what you know as a message instead.",
      );
    }
    let text: string;
    if (hold.ask.kind === "approval") {
      if (typeof input.done !== "boolean") {
        return refuse(`approval_takes_done: "${input.answers}" asks for a yes or a no. Answer it with done: true or false, and a note in message if you like.`);
      }
      text = `${input.done ? "Yes, go ahead." : "No."}${input.message !== undefined ? ` ${input.message}` : ""}`;
      // The answer handler applies the approval's onReject: a No that cancels (the default) takes
      // the one cancel path, before any answer is kept, so the release never starts it.
      if (input.done === false && hold.ask.onReject !== "continue") return cancelOnReject(ctx, collection, row, hold, input.message);
    } else {
      if (input.done !== undefined) return refuse(`question_takes_message: "${input.answers}" is a question. Answer it with message.`);
      if (input.message === undefined) return refuse(`question_takes_message: an answer to "${input.answers}" needs its words in message.`);
      text = input.message;
    }
    if (collection.answer === undefined) return refuse(`questions_not_supported: task "${input.id}"'s board keeps no questions.`);
    const userId = (ctx as { user?: { identity?: { userId?: string } } }).user?.identity?.userId;
    const answer: QuestionAnswer =
      via === "tool"
        ? { questionId: hold.id, message: text, from: "filer" }
        : { questionId: hold.id, message: text, from: "user", ...(userId !== undefined ? { by: userId } : {}) };
    let outcome: TaskWriteOutcome | undefined;
    try {
      outcome = await collection.answer(input.id, answer);
    } catch (err) {
      if (err instanceof TaskWriteRefusedError) return refusedError(err);
      throw err;
    }
    if (outcome != null && outcome.outcome === "declined") {
      if (outcome.reason === "answered") return refuse(`question_answered: "${input.answers}" on task "${input.id}" was already answered.`);
      if (outcome.reason === "terminal") return lockedError(collection.get(input.id) ?? { ...row, status: outcome.status }, ["message"]);
      if (outcome.reason === "no-such-question") return refuse(`no_such_question: task "${input.id}" holds no question "${input.answers}".`);
      return declinedWriteToolError(input.id, outcome, "The answer was not kept.");
    }
    return { ok: true as const };
  }

  /**
   * A No on an approval whose No cancels: the ordinary cancel, as the user, with the No and its note
   * as the reason. A retried No after it landed succeeds.
   */
  async function cancelOnReject(ctx: BlockContext, collection: TaskCollectionRef, row: Task, hold: OwnHold, note: string | undefined) {
    const reason = `No to "${hold.ask.prompt}"${note !== undefined && note.trim().length > 0 ? `: ${note}` : ""}`;
    if (isTerminalStatus(row.status)) {
      return row.status === "cancelled" && row.error === reason ? { ok: true as const } : lockedError(row, ["message"]);
    }
    let outcome: TaskWriteOutcome | undefined;
    try {
      // Fenced on the approval still open, in the cancel's own write: a No after a yes, or racing one, can't cancel.
      outcome = await cancelAndResume(ctx, collection, row.id, reason, { via, whileHoldOpen: hold.id });
    } catch (err) {
      if (err instanceof TaskWriteRefusedError) return refusedError(err);
      throw err;
    }
    if (outcome != null && outcome.outcome === "declined") {
      const now = collection.get(row.id) ?? { ...row, status: outcome.status };
      if (now.status === "cancelled" && now.error === reason) return { ok: true as const };
      if (outcome.reason === "answered") return { ok: false as const, taskId: row.id, error: `question_answered: "${hold.id}" on task "${row.id}" was already answered. Nothing was written.` };
      return isTerminalStatus(outcome.status) ? lockedError(now, ["message"]) : declinedWriteToolError(row.id, outcome, "The No was not kept.");
    }
    return { ok: true as const };
  }

  /** The refusal past the most messages a task takes: names the limit and the move. */
  function steerLimitError(id: string) {
    return {
      ok: false as const,
      taskId: id,
      error:
        `steer_limit: task "${id}" has taken ${MAX_STEERS} messages, the most a task takes. Cancel it and ` +
        `file it again with everything it needs, or file a follow-up once it ends. Nothing was written.`,
    };
  }

  const listTasks = defineTool({
    name: named("listTasks"),
    description: LIST_TASKS_DESCRIPTION,
    inputSchema: listTasksInputSchema,
    outputSchema: listTasksOutputSchema,
    execute: async (input, ctx) => {
      const collection = await resolve(ctx);
      if (!collection) return noBoardError;
      if (input.under !== undefined) {
        const { tasks, board } = await listedUnder(collection, input.under, taskListFilter(input));
        return { ok: true as const, tasks: listedTaskEntries(tasks, board, claimless) };
      }
      // The tasks in play and the newest page of finished ones, or the page past `cursor`.
      const page = await readHistoryPage(collection, taskListFilter(input), input.cursor);
      const next = page?.next !== undefined ? { next: page.next } : {};
      if (input.cursor !== undefined && page !== undefined) {
        return { ok: true as const, tasks: listedTaskEntries(page.tasks, collection.list(), claimless), ...next };
      }
      return { ok: true as const, tasks: listedTaskEntries(collection.list(taskListFilter(input)), collection.list(), claimless), ...next };
    },
  });

  const getTaskWaitDescription =
    " To use a task's result in this turn, set wait: true: you wait until the task ends, or " +
    "until deadline (ms from now, five minutes when unset) passes, and get the task back as " +
    "it stands then; its status says which. The deadline cancels nothing: the task runs on, " +
    "and you can wait on it again. Wait only on a task you filed whose result comes to you, " +
    "one wait per step. A refusal names the rule.";
  const getTask = defineTool({
    name: named("getTask"),
    description:
      "Read one task on your delegation board in full: what it was asked to do (goal, " +
      "context and input), every field you can edit before it starts, how it stands, its " +
      "worker's latest status note, and its output: the result so far while it runs, or its " +
      "result once it completed. checkpoint: true means the output came from a reported " +
      "checkpoint. An output longer than " +
      `${READ_OUTPUT_LIMIT.toLocaleString("en-US")} characters (of its JSON, when not text) comes ` +
      "back cut: outputCut is true and outputLength is its whole length; read the rest with " +
      "outputFrom, the character to start at, before you answer from it. Its error when it " +
      "failed. holds are what it waits on now: a question " +
      "(answer it with updateTask, naming it), or a stop for the user. current is the latest follow-up in its chain that completed, with its output: " +
      "the version that stands now; output stays the task's own. steers are the messages sent " +
      "into it, oldest first, each marked taken once its work read it. When this read is how you " +
      "hear the task failed or was cancelled, cancelled lists the tasks you filed that depended " +
      "on it, which that ending cancelled. Use it to answer from what " +
      "a task found, rather than from a line about it. " +
      "Don't poll a task you filed to see it end: end your turn, and its ending wakes you." +
      (wait ? getTaskWaitDescription : ""),
    // Passthrough, so a wait field this request can't use is refused by name.
    inputSchema: z
      .object({
        id: z.string(),
        outputFrom: z
          .number()
          .int()
          .nonnegative()
          .optional()
          .describe("Read the output from this character on: the next part of an output that came back cut."),
        ...(wait
          ? {
              wait: z.boolean().optional().describe("Wait until the task ends, or until the deadline, before reading it."),
              deadline: z
                .number()
                .optional()
                .describe("How long to wait, in ms from now. Five minutes when unset. Only with wait."),
            }
          : {}),
      })
      .passthrough(),
    outputSchema: z.union([
      z.object({
        ok: z.literal(true),
        task: z.object({
          id: z.string(),
          goal: z.string(),
          title: z.string().optional(),
          status: z.string(),
          assignee: z.string().optional(),
          context: z.string().optional(),
          deps: z.array(z.string()).optional(),
          priority: z.number().optional(),
          labels: z.array(z.string()).optional(),
          /** Its metadata; a string, cut, when it was too long to return. */
          metadata: z.unknown().optional(),
          /** True when `metadata` was cut to {@link READ_OUTPUT_LIMIT} characters. */
          metadataCut: z.literal(true).optional(),
          attempts: z.number(),
          maxAttempts: z.number().optional(),
          /** Its filing settings, when it was filed with any. */
          session: z.enum(["new", "ongoing"]).optional(),
          resultTo: z.enum(["filer", "conversation"]).optional(),
          target: z.string().optional(),
          input: z.unknown().optional(),
          /** True when `input` was cut to {@link READ_OUTPUT_LIMIT} characters. */
          inputCut: z.literal(true).optional(),
          /** The task's output: its result, or its worker's latest checkpoint; a string, cut, when too long to return. */
          output: z.unknown().optional(),
          /** True when text of the output is left after this read's {@link READ_OUTPUT_LIMIT} characters. */
          outputCut: z.literal(true).optional(),
          /** The output's whole length in characters, when this read is not all of it: page to it with `outputFrom`. */
          outputLength: z.number().optional(),
          /** True when `output` is a checkpoint its worker reported (`reportProgress`). */
          checkpoint: z.literal(true).optional(),
          /** Its worker's last one-line progress note. */
          statusNote: z.string().optional(),
          error: z.string().optional(),
          ...waitingShape,
          followUpOf: z.string().optional(),
          parent: z.string().optional(),
          run: taskSchema.shape.run,
          completedAt: z.number().optional(),
          /**
           * The latest follow-up in its chain that completed, with its
           * output cut as `output` is; absent when none did.
           */
          current: z
            .object({ id: z.string(), output: z.unknown().optional(), outputCut: z.literal(true).optional() })
            .optional(),
          /** The messages sent into it, oldest first; absent when none were. */
          steers: z
            .array(
              z.object({
                message: z.string(),
                from: z.enum(["filer", "user", "board", "service"]),
                by: z.string().optional(),
                at: z.number(),
                /** The question it answers, by its hold's id; absent on a steer that answers none. */
                answers: z.string().optional(),
                /** True once the task's current attempt read it. */
                taken: z.boolean(),
              }),
            )
            .optional(),
        }),
        /**
         * When this answer is how you hear the task failed or was cancelled: the
         * tasks you filed that depended on it, which that ending cancelled.
         */
        cancelled: z.array(z.string()).optional(),
      }),
      /** A wait whose task's ending arrives as a notice, which the conversation hears on its own. */
      z.object({ ok: z.literal(true), taskId: z.string(), arrivesAsNotice: z.literal(true), message: z.string() }),
      z.object({ ok: z.literal(false), error: z.string(), taskId: z.string().optional() }),
    ]),
    execute: async (raw, ctx) => {
      const input = raw as { id: string; outputFrom?: number; wait?: unknown; deadline?: unknown };
      // Before the schema could drop them: a wait this request can't make is refused by name.
      if (!wait && (input.wait !== undefined || input.deadline !== undefined)) {
        return {
          ok: false as const,
          taskId: input.id,
          error:
            "wait_unavailable: you can't wait on a task here, so getTask takes no wait or deadline. " +
            "Read it without them; you hear when it ends. Nothing was written.",
        };
      }
      if (input.deadline !== undefined && input.wait !== true) {
        return {
          ok: false as const,
          taskId: input.id,
          error: "deadline_without_wait: deadline bounds a wait, and this read doesn't wait. Set wait: true, or drop deadline.",
        };
      }
      const collection = await resolve(ctx);
      if (!collection) return noBoardError;
      // As stored now: an ending another request wrote since is the one to read.
      await collection.refresh?.(input.id);
      let t: Task | undefined = collection.get(input.id);
      if (t === undefined) return taskNotFoundError(input.id);
      /** Whether this answer delivers the task's ending to its filer. */
      let delivered = false;
      if (input.wait === true) {
        const call = toolCallOf(ctx);
        let waited: Awaited<ReturnType<typeof waitOnTask>> | undefined;
        try {
          waited =
            call === undefined
              ? undefined
              : await waitOnTask(ctx, collection, t.id, {
                  key: call.logicalId,
                  step: call.stepKey,
                  ...(typeof input.deadline === "number" ? { deadlineMs: input.deadline } : {}),
                });
        } catch (err) {
          // A wrapping ref's own refusal of the slot.
          if (err instanceof TaskWriteRefusedError) return refusedError(err);
          throw err;
        }
        if (waited === undefined) {
          return {
            ok: false as const,
            taskId: t.id,
            error: "wait_unavailable: only a model's own tool call can wait on a task. Nothing was written.",
          };
        }
        if (!waited.ok) return { ok: false as const, taskId: t.id, error: `${waited.error}: ${waited.message}` };
        // The filer's onTaskSettled took its ending first: that notice is the one hearing of it.
        if (waited.arrivesAsNotice === true) return arrivesAsNoticeAnswer(waited.task);
        t = waited.task;
        delivered = waited.delivered === true;
      } else {
        // The ending held for this request when its wait lapsed: this read delivers it.
        delivered = await deliverHeldEnding(ctx, collection, t);
      }
      // This answer replaces the filer's notice of a failure or cancel, so it names the dependents
      // that ending cancelled. A touch first cancels any the ending's cascade missed.
      let cancelled: string[] = [];
      if (delivered && (t.status === "failed" || t.status === "cancelled")) {
        try {
          await collection.payOwedCascades?.();
        } catch {
          // What it cancelled before failing is named below; the rest waits for the next touch.
        }
        await collection.loadCancelledBy?.(t.id);
        cancelled = cancelledDependents(t, collection.list());
      }
      // The chain's latest result: a durable board reads its finished follow-ups by index.
      await collection.loadFollowUpsOf?.(t.followUpOf ?? t.id);
      return {
        ok: true as const,
        task: readTaskView(t, collection.list(), input.outputFrom),
        ...(cancelled.length > 0 ? { cancelled } : {}),
      };
    },
  });

  // The filer's four; an action gets a retry beside them.
  if (!claimless) return [createTask, getTask, listTasks, updateTask];

  /**
   * Retry a failed, cancelled or stuck task: back to waiting with its id, history and spend, one more
   * attempt counted. A person's or app's move, so only an action offers it.
   */
  const retryTask = defineTool({
    name: named("retryTask"),
    description:
      "Retry a task that failed, was cancelled, or is stuck (open, with no run working on it): the same task goes back to waiting and runs again, " +
      "keeping its id, its messages, its output so far and what it has spent, with one more try. " +
      "A completed task isn't retried: file a follow-up. A refusal names the rule.",
    inputSchema: z.object({ id: z.string() }),
    outputSchema: z.union([
      z.object({ ok: z.literal(true) }),
      z.object({ ok: z.literal(false), error: z.string(), taskId: z.string().optional() }),
    ]),
    execute: async (input, ctx) => {
      const collection = await resolve(ctx);
      if (!collection) return noBoardError;
      await collection.load?.([input.id]);
      const current = collection.get(input.id);
      // A row the caller doesn't reach is answered as not found, with nothing written.
      if (current === undefined || !callerReaches(ctx, current)) return taskNotFoundError(input.id);
      if (collection.retry === undefined) {
        return { ok: false as const, taskId: input.id, error: `retry_not_supported: task "${input.id}"'s board takes no retry. Nothing was written.` };
      }
      let outcome: TaskWriteOutcome;
      try {
        outcome = await collection.retry(input.id);
      } catch (err) {
        if (err instanceof TaskWriteRefusedError) return refusedError(err);
        throw err;
      }
      if (outcome.outcome !== "declined") return { ok: true as const };
      const now = collection.get(input.id) ?? { ...current, status: outcome.status };
      return retryDeclinedError(now, outcome.reason, (id) => collection.get(id));
    },
  });

  return [createTask, getTask, listTasks, updateTask, retryTask];
}

/** A refused retry: the rule, the task's state, and the next move. */
function retryDeclinedError(task: Task, reason: TaskWriteDeclineReason, lookup: (id: string) => Task | undefined) {
  const refuse = (code: string, rule: string) => ({ ok: false as const, taskId: task.id, error: `${code}: ${rule} Nothing was written.` });
  switch (reason) {
    case "settling":
      return refuse("settling", `task "${task.id}"'s ${task.status === "failed" ? "failure" : "cancel"} is still being passed on. Try again in a moment.`);
    case "dependency-ended": {
      const ended = (task.deps ?? []).filter((dep) => {
        const status = lookup(dep)?.status;
        return status === "failed" || status === "cancelled";
      });
      return refuse("dependency_ended", `task "${task.id}" waits on ${ended.map((dep) => `"${dep}"`).join(", ")}, which failed or was cancelled, so it could never start. Retry ${ended.length === 1 ? "it" : "them"} first.`);
    }
    case "retry-budget":
      return refuse("retry_budget_spent", `the board has spent its retry budget (maxTotalRetries), so task "${task.id}" stays ${task.status}.`);
    default:
      if (task.status === "done") {
        return refuse("task_finished", `task "${task.id}" completed, and a completed task's output never changes. File a follow-up with createTask({ followUpOf: "${task.id}" }) for more work.`);
      }
      return refuse("not_finished", `task "${task.id}" is ${task.status}: only a task that failed, was cancelled, or has no run working on it is retried. Cancel it, or send it a message, while it is open.`);
  }
}

// ---------------------------------------------------------------------------
// Mixin factory
// ---------------------------------------------------------------------------

/**
 * Build the `taskTools` mixin (`uses: [createTaskToolsMixin(resolver)]`).
 *
 * @param resolveCollection The board resolver: a shared board, or a drain board for a worker.
 * @param roster Optional assignee roster, fixed or per call ({@link AssigneeRosterSource}).
 * @param options `dispatches` and `resumesWaits` ({@link TaskToolsOptions}).
 */
export function createTaskToolsMixin(
  resolveCollection: TaskCollectionResolver,
  roster?: AssigneeRosterSource,
  options: TaskToolsOptions = {},
): DefinedMixin {
  const forTurn = taskToolsForTurn(resolveCollection, roster, options);
  return defineMixin({
    name: "taskTools",
    presets: {
      tools: {
        // `controlTools`, not `tools`: a task board is a framework control that a block holds by asking
        // for a board, not a catalog grant; the tools are minted per resolver and have no stable name.
        controlTools: forTurn,
      },
      default: ["tools"],
    },
  });
}

/**
 * How a board's task tools are offered. With `resumesWaits`, two lists are built (with and
 * without the wait) so a turn's tools are picked, never rebuilt.
 */
export interface TaskToolsOptions {
  /**
   * The board has a waker (the filing session's `onTaskSettled` request resumes a parked wait).
   * Only then may `getTask` offer `wait`; otherwise every wait would run to its deadline.
   */
  readonly resumesWaits?: boolean;
  /** The board starts a ready row at once, so `createTask` starts work now and files once per call. */
  readonly dispatches?: boolean;
}

/**
 * The task tools as a turn gets them: one list per kind of turn (waiting or not), built once.
 * `getTask` carries `wait` only with `resumesWaits` and a host that can hold one. For a layer
 * that builds its own mixin over a board.
 */
export function taskToolsForTurn(
  resolveCollection: TaskCollectionResolver,
  roster?: AssigneeRosterSource,
  options: TaskToolsOptions = {},
): (ctx: object) => GeneratorTool[] {
  const base: BuildTaskToolsOptions = {
    ...(roster !== undefined ? { roster } : {}),
    dispatches: options.dispatches === true,
  };
  const waits = options.resumesWaits === true;
  // One list per kind of turn, built once, the first time a turn needs it.
  const lists = new Map<boolean, GeneratorTool[]>();
  const listFor = (wait: boolean): GeneratorTool[] => {
    let list = lists.get(wait);
    if (list === undefined) {
      list = buildTaskTools(resolveCollection, { ...base, ...(wait ? { wait: true } : {}) });
      lists.set(wait, list);
    }
    return list;
  };
  // The plain list now, so a board that can't build its tools fails at wiring.
  listFor(false);
  return (ctx) => listFor(waits && canHoldWait(ctx));
}


// ---------------------------------------------------------------------------
// The task tools as flow actions
// ---------------------------------------------------------------------------

/**
 * What {@link taskToolActions} reads off a board handle. Structural, so this
 * module does not import the task-board barrel.
 */
export interface TaskToolActionsTaskBoard {
  readonly collectionId: string;
  readonly backing: string;
  /** Composed by each action, so the board's ledger is installed with it. */
  readonly mixin: DefinedMixin;
}

/**
 * A durable board's task tools as a flow `actions` map named `<tool>_<suffix>`
 * ({@link taskToolSuffix}), so a person or an app's screen can change a task from outside the
 * run. Each action runs the model tool's block, so every field-table rule holds; none claims,
 * drains or settles, and `reportProgress` has none. An action holds no claim. Public: anyone who
 * can call the flow can call them.
 *
 * - `taskToolActions(board, roster?)`: a `taskBoard()` handle; actions compose its mixin.
 * - `taskToolActions(collectionId, resolve, roster?)`: a caller resolving a durable ledger itself.
 *
 * `roster` checks assignees as the model's tools do. `{ dispatches: true }` makes
 * `createTask_<suffix>` start its row. No action waits. The suffix is not injective (`a.b` and
 * `a_b` collide): give such boards distinct ids.
 *
 * @throws When the board's backing is not `resource` (a request-scoped ledger is gone when its
 *   request ends).
 */
export function taskToolActions(
  board: TaskToolActionsTaskBoard,
  roster?: AssigneeRosterSource,
): Record<string, ActionConfig>;
export function taskToolActions(
  collectionId: string,
  resolve: TaskCollectionResolver,
  roster?: AssigneeRosterSource,
  options?: Pick<TaskToolsOptions, "dispatches">,
): Record<string, ActionConfig>;
export function taskToolActions(
  boardOrId: TaskToolActionsTaskBoard | string,
  resolveOrRoster?: TaskCollectionResolver | AssigneeRosterSource,
  rosterForId?: AssigneeRosterSource,
  actionOptions: Pick<TaskToolsOptions, "dispatches"> = {},
): Record<string, ActionConfig> {
  let collectionId: string;
  let resolve: TaskCollectionResolver;
  let uses: DefinedMixin[] | undefined;
  let roster: AssigneeRosterSource | undefined;
  if (typeof boardOrId === "string") {
    const resolveCollection = resolveOrRoster as TaskCollectionResolver | undefined;
    if (resolveCollection === undefined) {
      throw new Error(
        `taskToolActions("${boardOrId}") needs a resolver for the ledger as its second argument.`,
      );
    }
    collectionId = boardOrId;
    resolve = resolveCollection;
    roster = rosterForId;
  } else {
    collectionId = boardOrId.collectionId;
    roster = resolveOrRoster as AssigneeRosterSource | undefined;
    if (boardOrId.backing !== "resource") {
      throw new Error(
        `taskToolActions: board "${collectionId}" is ${boardOrId.backing}-backed, and its tasks ` +
          `do not outlive the request that filed them, so a later action could never find ` +
          `them. Give the board a durable collection: \`collection: defineTaskCollection(...)\`.`,
      );
    }
    const recorded = boardResolverOf(boardOrId);
    if (recorded === undefined) {
      throw new Error(
        `taskToolActions: board "${collectionId}" was not built by taskBoard(). Pass ` +
          `\`taskToolActions(collectionId, resolve)\` for a ledger you resolve yourself.`,
      );
    }
    resolve = recorded;
    uses = [boardOrId.mixin];
  }
  return Object.fromEntries(
    buildTaskTools(resolve, {
      ...(roster !== undefined ? { roster } : {}),
      nameSuffix: taskToolSuffix(collectionId),
      ...(uses !== undefined ? { uses } : {}),
      claimless: true,
      dispatches: actionOptions.dispatches === true,
    }).map((tool) => [
      tool.name,
      { block: tool, description: tool.description },
    ]),
  );
}

