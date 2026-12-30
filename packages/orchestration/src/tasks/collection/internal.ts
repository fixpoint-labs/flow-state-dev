/**
 * Helpers shared by both task-collection backings, so they agree on defaults, claim eligibility,
 * and the task shape a `task-change` item carries.
 */
import type { OutputItem } from "@flow-state-dev/core/items";
import { ticketNamesTask } from "../claim-ticket";
import { generateId } from "../generate-id";
import { initialWriteProvenance } from "../write-provenance";
import type { Task, TaskClaimIdentity, TaskRunLink, TaskStatus } from "../schema/task";
import type { TaskClaimTicket } from "../claim-ticket";
import type { TaskInit, TaskFilter } from "../schema/task-init";
import { matchesFilter } from "../schema/task-init";
import {
  isTaskStatus,
  isTerminalStatus,
  isTransitionAllowed,
} from "../schema/task-status";
import { extractTaskItems } from "../items/extract-window";
import { applyEndingRecorder, endingOf, type TaskEnding, type TaskEndingRecorder } from "./ending";
import { deliveredByWait, droppedHeldNotices, recordEnding as recordNoticeOwed, releasedHeldNotices, takenNoticePatch, withoutNoticeMarkers, type TaskNotice } from "../notice/task-notice";
import { assertDepsEditable, TaskFilingRefusedError } from "./filing";
import { hasStarted, lockedFields, type TaskEditField } from "./field-rules";
import { steersForAttempt, untakenBy, untakenSteers } from "../steers";
import type { SuspensionHold } from "../schema/hold";
import { answerOf, askedOnTicket, attemptOpen, boardHoldOf, droppedMirror, hasOpenHold, holdWrite, isBoardHold, isOwnHold, isSuspensionHold, keptOnEnding, newOwnHolds, openHolds, openOwnHolds, owesTurn, withBoardHold, withoutBoardHolds } from "./holds";
import type { TaskChangeKind } from "./change-event";
import { SKIPPED_LABEL } from "./cascade";
import type {
  ClaimOptions,
  TaskHandle,
  TaskTurnPark,
  TaskTransitionOptions,
  TaskWaitSlot,
  TaskWriteDeclineReason,
} from "./types";

/**
 * Build a `TaskHandle` factory over the collection's id and item log. Data fields are a snapshot;
 * `items()` is live.
 */
export function createTaskHandleWrapper<TInput, TOutput>(
  collectionId: string,
  getItems: (() => readonly OutputItem[]) | undefined,
): (task: Task<TInput, TOutput>) => TaskHandle<TInput, TOutput> {
  return (task) => ({
    ...task,
    items: () => {
      if (getItems === undefined) return [];
      return extractTaskItems(getItems(), collectionId, task.id);
    },
  });
}

/**
 * Build a fresh task from a `TaskInit`: defaults, timestamps, and its initial write provenance
 * (revision 1, truncation marker, incarnation), set once for every add path on both backings.
 *
 * `incarnationId` uses `crypto.randomUUID()`, not `generateId`: it is compared across processes
 * (a durable board is multi-process), and `generateId`'s per-process counter and 24-bit tail can
 * collide across machines.
 */
export function buildInitialTask<TInput, TOutput>(
  init: TaskInit<TInput>,
  now: number,
  createdBy?: string,
  filer?: Task["filer"],
  filing: FilingStamp = {}
): Task<TInput, TOutput> {
  // The filer's questions and confirms, each an own hold that keeps the task
  // from starting until it is answered, due when the host sets a deadline; and a
  // filer's hold, until it releases the task. Either way the task is filed waiting.
  const questions =
    init.askUser !== undefined && init.askUser.length > 0
      ? newOwnHolds(init.askUser, now, filing.holdDueMs !== undefined ? { dueMs: filing.holdDueMs } : {})
      : [];
  const holds = init.held === true ? withBoardHold(questions, "release", now) : questions.length > 0 ? questions : undefined;
  const status = holds !== undefined ? "waiting" : (init.status ?? "queued");
  const filedUnder = filing.filedUnder;
  const task: Task<TInput, TOutput> = {
    ...initialWriteProvenance(),
    incarnationId: crypto.randomUUID(),
    id: init.id ?? generateId("task"),
    goal: init.goal,
    title: init.title,
    context: init.context,
    ...(init.attachments !== undefined && init.attachments.length > 0 ? { attachments: [...init.attachments] } : {}),
    status,
    attempts: 0,
    // A conversation-result task has one attempt: unset reads as 1. Any other
    // value was refused at filing (`assertFilingSettings`).
    maxAttempts: init.resultTo === "conversation" ? (init.maxAttempts ?? 1) : init.maxAttempts,
    assignee: init.assignee,
    deps: init.deps,
    priority: init.priority,
    input: init.input,
    labels: init.labels,
    // A filing can't forge, clear or settle a notice.
    metadata: withoutNoticeMarkers(init.metadata),
    ...(init.followUpOf !== undefined ? { followUpOf: init.followUpOf } : {}),
    ...(init.parent !== undefined ? { parent: init.parent } : {}),
    ...(init.session !== undefined ? { session: init.session } : {}),
    ...(init.resultTo !== undefined ? { resultTo: init.resultTo } : {}),
    ...(init.target !== undefined ? { target: init.target } : {}),
    ...(init.targetSessionId !== undefined ? { targetSessionId: init.targetSessionId } : {}),
    ...(init.sealed !== undefined ? { sealed: init.sealed } : {}),
    // Only a row stored cancelled (a replan's skip) names a cause: a hold wins
    // over `status`, so a waiting row keeps neither.
    ...(status === "cancelled" && init.error !== undefined ? { error: init.error } : {}),
    ...(status === "cancelled" && init.causedBy !== undefined ? { causedBy: init.causedBy } : {}),
    ...(createdBy !== undefined ? { createdBy } : {}),
    ...(filedUnder !== undefined && (filedUnder.tenantId !== undefined || filedUnder.orgId !== undefined)
      ? {
          filedUnder: {
            ...(filedUnder.tenantId !== undefined ? { tenantId: filedUnder.tenantId } : {}),
            ...(filedUnder.orgId !== undefined ? { orgId: filedUnder.orgId } : {}),
          },
        }
      : {}),
    ...(holds !== undefined ? { holds: holds } : {}),
    // Server-written by the backing, never from `init`.
    ...(filer !== undefined ? { filer: { sessionId: filer.sessionId, ...(filer.requestId !== undefined ? { requestId: filer.requestId } : {}) } } : {}),
    createdAt: now,
    updatedAt: now,
  };
  // Filed `status: "waiting"` with no hold, nothing would ever release it.
  assertWaitingHasHold(task);
  return task;
}

/**
 * What a backing stamps on every row it files beside the filer: the tenant and org from the
 * filing request's verified identity, and the host's `userDeadlineMs`. Server-set, never input.
 */
export interface FilingStamp {
  readonly filedUnder?: { readonly tenantId?: string; readonly orgId?: string };
  readonly holdDueMs?: number;
}

/**
 * How many times this task's work was abandoned by a dead worker and handed
 * back out. **Absent reads as zero**: a task never abandoned.
 */
export function readAbandonments(task: Task): number {
  return task.abandonments ?? 0;
}

/**
 * Why an assignee change is refused beyond the terminal and attempt-held rules (`follow-up`: a
 * follow-up keeps its parent's worker), or `undefined`. Decided inside the atomic write.
 */
export function assigneeChangeDecline(task: Task, assignee: string): TaskWriteDeclineReason | undefined {
  if (task.assignee === assignee) return undefined;
  if (task.followUpOf !== undefined) return "follow-up";
  return undefined;
}

/**
 * The one rule for taking a row's wait slot (`markWait`), decided on the committed row inside the
 * write so two requests that read it free can't both take it. A request takes a free slot, a
 * lapsed one, or one it already holds (same gate replayed, or a drain waiting again).
 *
 * @returns The patch, `undefined` when the slot is already this gate's, or the refusal:
 *   `terminal` (the row ended), `disallowed` (another request's wait).
 */
export function markWaitWrite(
  task: Task,
  slot: TaskWaitSlot,
): { patch: Partial<Task> } | { decline: TaskWriteDeclineReason } | undefined {
  if (isTerminalStatus(task.status)) return { decline: "terminal" };
  const held = task.wait;
  if (held != null && held.gateId === slot.gateId && held.lapsed !== true) return undefined;
  if (held != null && held.lapsed !== true && held.requestId !== slot.requestId) return { decline: "disallowed" };
  return {
    patch: {
      wait: { gateId: slot.gateId, deadline: slot.deadline, requestId: slot.requestId, ...(slot.drain === true ? { drain: true } : {}) },
    },
  };
}

/**
 * The one rule for lapsing a wait slot at its deadline (`lapseWait`); loses to an ending already
 * written (`terminal`). The slot names the request that lapsed it, which a later ending is held for.
 *
 * @returns The patch, `undefined` when the slot is another gate's or already lapsed, or `terminal`.
 */
export function lapseWaitWrite(
  task: Task,
  gateId: string,
  requestId: string,
): { patch: Partial<Task> } | { decline: TaskWriteDeclineReason } | undefined {
  if (isTerminalStatus(task.status)) return { decline: "terminal" };
  if (task.wait == null || task.wait.gateId !== gateId || task.wait.lapsed === true) return undefined;
  return { patch: { wait: { ...task.wait, requestId, lapsed: true } } };
}

/**
 * The one rule for releasing a lapsed wait slot (`releaseWait`): if its request read the row, a
 * held ending is delivered; otherwise it goes to the filer's notice, due `dueAt`. The slot clears.
 *
 * @returns The patch, or `undefined` when the slot is not a lapsed one that request holds.
 */
export function releaseWaitWrite(
  task: Task,
  release: { readonly requestId: string; readonly read: boolean; readonly dueAt: number },
): { patch: Partial<Task> } | undefined {
  const held = task.wait;
  if (held == null || held.lapsed !== true || held.requestId !== release.requestId) return undefined;
  const notices = release.read ? droppedHeldNotices(task) : releasedHeldNotices(task, release.dueAt);
  return {
    patch: {
      wait: undefined,
      ...(Object.keys(notices).length > 0 ? { metadata: { ...(task.metadata ?? {}), ...notices } } : {}),
    },
  };
}

/**
 * The one rule for a wait that found its row ended (`dropNoticeReadByWait`): the wait delivered
 * the ending, so its notice is dropped. A taken notice is left (it is the delivery).
 *
 * @returns The patch, or `undefined` when the row owes no notice for its ending.
 */
export function noticeReadByWaitWrite(task: Task): { patch: Partial<Task> } | undefined {
  const dropped = deliveredByWait(task);
  if (Object.keys(dropped).length === 0) return undefined;
  return { patch: { metadata: { ...(task.metadata ?? {}), ...dropped } } };
}

/**
 * The one rule for taking a notice to deliver it (`takeNotice`), decided on the stored row so a
 * wait's drop and a take can't both go through.
 *
 * @returns The patch, or `undefined` when the row doesn't owe it or another request holds it.
 */
export function noticeTakeWrite(
  task: Task,
  notice: Pick<TaskNotice, "attempt" | "ending">,
  take: { readonly by: string; readonly at: number; readonly replacing?: string }
): { patch: Partial<Task> } | undefined {
  const taken = takenNoticePatch(task, notice, take);
  if (Object.keys(taken).length === 0) return undefined;
  return { patch: { metadata: { ...(task.metadata ?? {}), ...taken } } };
}

/**
 * The fields a filing may change until the task first starts. Each field's rule is the field
 * table's (`./field-rules`), read inside the write.
 */
export interface TaskSettingsPatch {
  /** Hold the task (`true`) or release it (`false`). */
  held?: boolean;
  /** Its dependencies, replaced whole. Checked as a filing's are. */
  deps?: string[];
  /** Its attempts. */
  maxAttempts?: number;
  /** What it is for. */
  goal?: string;
  /** Its short label. */
  title?: string;
  /** What its worker is told beside the goal. */
  context?: string;
  /** Its structured input. */
  input?: unknown;
  /** Its priority. */
  priority?: number;
  /** Its labels, replaced whole. */
  labels?: string[];
  /** Metadata keys merged over its own. */
  metadata?: Record<string, unknown>;
  /** Who works it. A follow-up keeps its root's worker. */
  assignee?: string;
  /**
   * Write only while the row is still at this `revision` (none reads as `0`); otherwise decline
   * `revision-moved`. Omitted, the edit lands on whatever the row is now.
   */
  ifRevision?: number;
}

/**
 * The status check the field table leaves: a settings edit lands only on a row that holds no
 * attempt, queued or waiting; an unknown status declines `unknown-status`.
 */
function settingsDecline(task: Task): TaskWriteDeclineReason | undefined {
  if (!isTaskStatus(task.status)) return "unknown-status";
  if (task.status !== "queued" && task.status !== "waiting") return "started";
  return attemptOpen(task) ? "started" : undefined;
}

/** The fields a patch names, in the field table's words. */
function patchFields(patch: TaskSettingsPatch): TaskEditField[] {
  return (Object.keys(patch) as Array<keyof TaskSettingsPatch>).filter(
    (field) => field !== "ifRevision" && patch[field] !== undefined,
  ) as TaskEditField[];
}

/**
 * The one guard on editing a filing, decided on the committed row inside the write: each named
 * field changes only while `TASK_FIELD_RULES` allows (until the row first starts). Terminal rows
 * are refused by the caller's `declineOnTerminal` first. A conversation-result task's attempts
 * are refused in every state.
 *
 * @param lookup The board's committed row by id, for the dependency check.
 * @param at The write's clock: when a filer's hold opens.
 * @returns The patch, `undefined` when nothing changes, or the decline reason.
 * @throws {TaskFilingRefusedError} for dependencies a filing couldn't name, or refused attempts.
 */
export function settingsWrite(
  task: Task,
  patch: TaskSettingsPatch,
  lookup: (id: string) => Task | undefined,
  at: number,
): { patch: Partial<Task> } | { decline: TaskWriteDeclineReason } | undefined {
  if (patch.maxAttempts !== undefined && task.resultTo === "conversation" && patch.maxAttempts !== 1) {
    throw new TaskFilingRefusedError({
      rule: "conversation_result_one_attempt",
      taskId: task.id,
      detail: `task "${task.id}" sends its result to the conversation, so it has one attempt. Nothing was written.`,
    });
  }
  if (patch.ifRevision !== undefined && (task.revision ?? 0) !== patch.ifRevision) return { decline: "revision-moved" };
  const locked = lockedFields(task, patchFields(patch));
  if (locked.length > 0) return { decline: "started" };
  const declined = settingsDecline(task);
  if (declined !== undefined) return { decline: declined };
  const update: Partial<Task> = {};
  // A filer's hold is the board's `release` hold: the row waits until it is taken off.
  if (patch.held === true && boardHoldOf(task, "release") === undefined) {
    update.holds = withBoardHold(task.holds, "release", at);
    update.status = "waiting";
  }
  if (patch.held === false && boardHoldOf(task, "release") !== undefined) {
    update.holds = withoutBoardHolds(task.holds, ["release"]);
    // Released, it is queued, unless a filing's question still holds it.
    if (!hasOpenHold({ ...task, holds: update.holds })) update.status = "queued";
  }
  if (patch.deps !== undefined && !sameIds(patch.deps, task.deps)) {
    assertDepsEditable(task.id, patch.deps, lookup);
    update.deps = [...patch.deps];
  }
  if (patch.maxAttempts !== undefined && patch.maxAttempts !== task.maxAttempts) {
    if (!Number.isInteger(patch.maxAttempts) || patch.maxAttempts < 1) {
      throw new Error(`[tasks] maxAttempts must be a positive integer, got ${String(patch.maxAttempts)}.`);
    }
    update.maxAttempts = patch.maxAttempts;
  }
  if (patch.assignee !== undefined && patch.assignee !== task.assignee) {
    const assigneeDeclined = assigneeChangeDecline(task, patch.assignee);
    if (assigneeDeclined !== undefined) return { decline: assigneeDeclined };
    update.assignee = patch.assignee;
  }
  if (patch.goal !== undefined && patch.goal !== task.goal) update.goal = patch.goal;
  if (patch.title !== undefined && patch.title !== task.title) update.title = patch.title;
  if (patch.context !== undefined && patch.context !== task.context) update.context = patch.context;
  if (patch.input !== undefined) update.input = patch.input;
  if (patch.priority !== undefined && patch.priority !== task.priority) update.priority = patch.priority;
  if (patch.labels !== undefined && !sameIds(patch.labels, task.labels)) update.labels = [...patch.labels];
  if (patch.metadata !== undefined && Object.keys(patch.metadata).length > 0) {
    update.metadata = { ...(task.metadata ?? {}), ...patch.metadata };
  }
  return Object.keys(update).length === 0 ? undefined : { patch: update };
}

/** The change kind a settings write publishes: a hold or a release, else a settings change. */
export function settingsChangeKind(prev: Task, next: Task): TaskChangeKind {
  const before = boardHoldOf(prev, "release") !== undefined;
  const after = boardHoldOf(next, "release") !== undefined;
  if (!before && after) return "held";
  if (before && !after) return "released";
  return "settings_changed";
}

/**
 * Whether an open row is stuck: it reads as started, and nothing works on it or is waited for. A
 * `running` row whose lease lapsed or that holds none, or a `waiting` one with no open hold. Every
 * claim takes a lease and a healthy run renews it, so neither is a run at work.
 */
function isStuck(task: Task, now: number): boolean {
  if (hasOpenHold(task)) return false;
  return task.status === "waiting" || (task.status === "running" && (task.leaseUntil == null || leaseLapsed(task, now)));
}

/**
 * The one retry write: a failed, cancelled or stuck ({@link isStuck}) row back to `queued`, keeping
 * its id, history and spend, decided on the committed row. Not an ending (no cascade, notice or recorder). The grant
 * goes into `retryLedger`; `attempts` and `maxAttempts` are left, so the next claim is a new
 * attempt and a row with no tries left gets exactly this one.
 *
 * Refused, writing nothing: queued, held, still worked on, or completed (`disallowed`); last ending still being
 * delivered (`settling`, or a late payment would hit the new attempt); a dependency ended
 * (`dependency-ended`); a spent enforced budget (`retry-budget`).
 *
 * @param lookup The board's committed row by id, for the dependency check.
 * @param budgetSpent Whether `maxTotalRetries` is spent on the committed ledger.
 * @param now The board's clock, for whether the row's lease lapsed.
 */
export function retryWrite(
  task: Task,
  lookup: (id: string) => Task | undefined,
  budgetSpent: () => boolean,
  now: number,
): { patch: Partial<Task> } | { decline: TaskWriteDeclineReason } {
  const ended = task.status === "failed" || task.status === "cancelled";
  if (!ended && !isStuck(task, now)) return { decline: "disallowed" };
  if (task.cascadeOwed != null || task.resumeOwed === true || task.cancelOwed === true) return { decline: "settling" };
  for (const depId of task.deps ?? []) {
    const dep = lookup(depId);
    if (dep !== undefined && (dep.status === "failed" || dep.status === "cancelled")) return { decline: "dependency-ended" };
  }
  if (budgetSpent()) return { decline: "retry-budget" };
  // A cascade's cancel labelled the row skipped and named its cause; the retry undoes both.
  const labels = task.causedBy !== undefined ? task.labels?.filter((label) => label !== SKIPPED_LABEL) : task.labels;
  return {
    patch: {
      status: "queued",
      // The failure's words are the next attempt's feedback, as a soft retry's are; a cancel's reason is not.
      ...(task.status === "failed" ? { feedback: task.error } : {}),
      error: undefined,
      completedAt: undefined,
      cancelledVia: undefined,
      causedBy: undefined,
      leaseUntil: undefined,
      claimedBy: undefined,
      ...(labels !== task.labels ? { labels } : {}),
      // The last attempt's live wait was resumed with its ending, so the slot clears; a lapsed slot
      // stays for the request it is lapsed for. A stuck row's was never resumed: its request still waits.
      ...(ended && task.wait != null && task.wait.lapsed !== true ? { wait: undefined } : {}),
      // The ended attempt's open questions closed with it; answered ones stay beside their steers.
      ...(task.holds?.some((hold) => !isOwnHold(hold) || answerOf(task, hold.id) === undefined)
        ? { holds: task.holds.filter((hold) => isOwnHold(hold) && answerOf(task, hold.id) !== undefined) }
        : {}),
      retryPending: true,
      retryLedger: grantRetry(task),
    },
  };
}

function sameIds(a: readonly string[], b: readonly string[] | undefined): boolean {
  const other = b ?? [];
  return a.length === other.length && a.every((id, i) => id === other[i]);
}

/**
 * How many times a dead worker's task is handed back out before the substrate settles it
 * `failed`. Three covers a bad deploy or cycling node while bounding duplicate side effects;
 * it is its own budget, so a task with no `maxAttempts` still gets recovery.
 */
export const DEFAULT_MAX_ABANDONMENTS = 3;

/**
 * Whether `fail` re-pends (soft fail, error on `feedback`) or settles `failed`: soft while
 * `maxAttempts` is set and not spent by the task's own failures. `attempts` increments at claim,
 * so `maxAttempts === 3` permits two retries.
 *
 * Abandonments are subtracted: recovery advances `attempts`, and a crashing machine must not
 * spend the retries configured for real failures. Answers and steers take a turn on the same
 * attempt and use none.
 */
function shouldRetryOnFail(task: Task): boolean {
  if (task.maxAttempts === undefined) return false;
  return task.attempts - readAbandonments(task) < task.maxAttempts;
}

/**
 * The change kinds that mean "this attempt is reporting its result", refused on a row with an open
 * hold. Not derivable from the target status: a retried failure and a reclaim both land on
 * `queued`.
 */
const SETTLEMENT_CHANGE_KINDS = new Set<TaskChangeKind>([
  "completed",
  "errored",
  "retried",
]);

/** Read a task's retry ledger; absent means no counted history (never `undefined` in the sum). */
function readRetryLedger(task: Task): { granted: number; deniedByBudget: boolean } {
  const ledger = task.retryLedger;
  if (ledger == null) return { granted: 0, deniedByBudget: false };
  return {
    granted: ledger.granted ?? 0,
    deniedByBudget: ledger.deniedByBudget === true,
  };
}

/**
 * The ledger with one more grant, written in the same patch that re-pends the task, so the count
 * changes when the retry is authorized, not when it is claimed.
 */
export function grantRetry(task: Task): { granted: number; deniedByBudget: boolean } {
  const ledger = readRetryLedger(task);
  return { granted: ledger.granted + 1, deniedByBudget: ledger.deniedByBudget };
}

/**
 * The ledger with the budget denial recorded, in the patch that settles the task. The board's
 * `terminationReason` reads this marker rather than inferring from `retries === limit`.
 */
export function denyRetry(task: Task): { granted: number; deniedByBudget: boolean } {
  return { granted: readRetryLedger(task).granted, deniedByBudget: true };
}

/** Sum the authorized-retry grants across a ledger — the board's retry total. */
export function sumGrantedRetries(tasks: Iterable<Task>): number {
  let total = 0;
  for (const task of tasks) total += readRetryLedger(task).granted;
  return total;
}

/** True once any task in the ledger had a retry refused by the budget. */
export function anyRetryDeniedByBudget(tasks: Iterable<Task>): boolean {
  for (const task of tasks) {
    if (readRetryLedger(task).deniedByBudget) return true;
  }
  return false;
}

/**
 * How `fail` routes: `retry` (re-pend; `countsAgainstBudget` says whether the grant consumes the
 * board's allowance), or `terminal` (`deniedByBudget` separates the board's budget refusing from
 * the task having no retries of its own).
 */
export type FailRouting =
  | { action: "retry"; countsAgainstBudget: boolean }
  /** `limit` is present exactly when `deniedByBudget` is true. */
  | { action: "terminal"; deniedByBudget: false }
  | { action: "terminal"; deniedByBudget: true; limit: number };

/**
 * Decide how a `fail()` routes. Must run inside the atomic write against the committed ledger,
 * so the total and the grant land together.
 *
 * 1. The task's own `maxAttempts` decides first: the budget only refuses a retry that would
 *    otherwise have happened.
 * 2. The budget applies only to a row whose attempt is open ({@link attemptOpen}). `failed` is
 *    unreachable from `queued` / `waiting`, so rerouting a queued task's `fail()` to `failed`
 *    would throw; and a task that held no attempt has nothing to settle.
 *
 * @param grantedTotal Sum of granted retries across the committed ledger (a thunk, walked last).
 * @param maxTotalRetries The budget, or `undefined` for unbounded (the resource backing).
 */
export function routeFailure(
  task: Task,
  grantedTotal: () => number,
  maxTotalRetries: number | undefined
): FailRouting {
  // A waiting task moves only when its holds close: re-queuing it would be a release in disguise.
  // Routed terminal, which the status table refuses from `waiting`.
  if (task.status === "waiting") return { action: "terminal", deniedByBudget: false };
  if (!shouldRetryOnFail(task)) return { action: "terminal", deniedByBudget: false };
  if (!attemptOpen(task)) {
    return { action: "retry", countsAgainstBudget: false };
  }
  // `grantedTotal` is a thunk so the O(tasks) sum is only walked once the two
  // cheap gates above have passed and a budget is actually in force.
  if (maxTotalRetries === undefined || grantedTotal() < maxTotalRetries) {
    return { action: "retry", countsAgainstBudget: true };
  }
  return { action: "terminal", deniedByBudget: true, limit: maxTotalRetries };
}

/**
 * The error on a task settled by the collection's retry budget rather than its own
 * `maxAttempts`, for a human. Consumers branch on `task.retryLedger.deniedByBudget`.
 */
export function retryBudgetExhaustedError(
  error: string,
  limit: number,
  collectionId: string
): string {
  return (
    `${error} — not retried: collection "${collectionId}" has spent its retry budget of ` +
    `${limit} (maxTotalRetries). Raise it, or pass null to opt out.`
  );
}

/**
 * True when the ticket's attempt still owns `task`: the counter, and the attempt still open
 * ({@link attemptOpen}: running, waiting between turns, or queued for a turn it owes). `reclaim()`
 * returns a task to `queued` without touching `attempts`, so the counter alone matches a displaced
 * worker. Whether it is the right task is {@link ticketNamesTask}'s question.
 */
function attemptOwnsTask(task: Task, attempt: number): boolean {
  return task.attempts === attempt && attemptOpen(task);
}

/**
 * Whether the turn `ticket` was minted for still holds `task`: same row, its attempt still open,
 * its attempt and its turn generation (two turns can share an attempt). The read-side twin of
 * {@link transitionDeclineReason}'s fence, for a holder that checks before it writes.
 */
export function ticketStillRunsTask(ticket: TaskClaimTicket, collectionId: string, task: Task | undefined): task is Task {
  return (
    task !== undefined &&
    ticketNamesTask(ticket, collectionId, task) &&
    attemptOpen(task) &&
    task.attempts === ticket.attempt &&
    (task.turn ?? 0) === ticket.turn
  );
}

/**
 * Decide whether an advisory write should decline, and why: the one ownership guard, called
 * inside each backing's transition wrapper on the committed row. A guard added at a call site
 * instead is one the next call site won't have. `undefined` says nothing about legality: the
 * wrapper still runs `assertTransitionAllowed`.
 *
 * The evaluation order is the documented precedence (see `TaskWriteDeclineReason`). A decline
 * aborts the write before it is attempted, so this never re-runs on a fresher basis; only
 * `not-my-task` and `terminal` are sound on a stale one, so they come before `disallowed`.
 * `terminal` stays separate from `disallowed` because same-status is legal, and a repeat cancel
 * would clobber the recorded settlement.
 *
 * The last arm is the lease fence, the holder's reading of {@link leaseLapsed}: a ticket-fenced
 * write on a lapsed `running` row declines `lost-claim`. Its one opt-out is
 * `adoptLapsedLease` on a renewal.
 *
 * @param collectionId Compared against the ticket's: two boards may hold the same task id.
 * @param now The write's clock (injected in tests).
 */
export function transitionDeclineReason(
  task: Task,
  targetStatus: TaskStatus,
  options: TaskTransitionOptions | undefined,
  collectionId: string,
  now: number,
  changeKind?: TaskChangeKind
): TaskWriteDeclineReason | undefined {
  if (!isTaskStatus(task.status)) return "unknown-status";
  // A held row settles only by cancel, whoever writes, guarded or
  // not. Its holds close first: an answer, a deadline, or the cancel itself.
  if (
    changeKind !== undefined &&
    SETTLEMENT_CHANGE_KINDS.has(changeKind) &&
    !isTerminalStatus(task.status) &&
    hasOpenHold(task)
  ) {
    return "open-question";
  }
  if (options === undefined) return undefined;
  const claim = options.claim;
  if (options.ifAllowed === true && isTerminalStatus(task.status)) return "terminal";
  // A confirm's No cancels only while its confirm is open, on the committed row.
  const whileHoldOpen = (options as { whileHoldOpen?: string }).whileHoldOpen;
  if (whileHoldOpen !== undefined) {
    const hold = task.holds?.find((h) => h.id === whileHoldOpen);
    if (hold === undefined || !isOwnHold(hold)) return "no-such-question";
    if (answerOf(task, whileHoldOpen) !== undefined) return "answered";
  }
  if (claim !== undefined && !ticketNamesTask(claim, collectionId, task)) return "not-my-task";
  // At the settle: a turn that asked midway settles nothing on its own claim, answered or not.
  // The answer leaves the asking turn's ticket valid until the next claim; the owed turn settles.
  if (
    claim !== undefined &&
    changeKind !== undefined &&
    SETTLEMENT_CHANGE_KINDS.has(changeKind) &&
    !isTerminalStatus(task.status) &&
    askedOnTicket(task, claim) &&
    (task.turn ?? 0) === claim.turn
  ) {
    return "open-question";
  }
  if (options.ifAllowed === true && !isTransitionAllowed(task.status, targetStatus)) {
    return "disallowed";
  }
  if (claim !== undefined && !attemptOwnsTask(task, claim.attempt)) return "lost-claim";
  // Two turns can share an attempt, so the ticket's turn
  // generation must be the row's too. A turn's late write after its
  // successor's claim is refused as a lost claim, as a reclaimed attempt's is.
  if (claim !== undefined && claim.turn !== (task.turn ?? 0)) return "lost-claim";
  // A renewal may be the holder taking a lapsed row back rather than a late write; the evidence is
  // the same and only the caller knows (`adoptLapsedLease`). Scoped to writes targeting
  // `running`, so a lapsed worker's settlement is still refused.
  const adopting = options.adoptLapsedLease === true && targetStatus === "running";
  if (claim !== undefined && !adopting && leaseLapsed(task, now)) return "lost-claim";
  // A renewal (any open hold), or a mirror of a run's stop (an open
  // own hold: one source at a time), refused on the committed row.
  if (options.refuseWithOpenHold === "any" && hasOpenHold(task)) return "open-question";
  if (options.refuseWithOpenHold === "task" && openOwnHolds(task).length > 0) return "open-question";
  // A write only a running turn makes, on a row that is no longer running: that turn is over.
  // After the refusals above, so a row waiting on its own question still says so.
  if (claim !== undefined && options.whileRunning === true && !isTerminalStatus(task.status) && task.status !== "running") return "lost-claim";
  // Last: a write from an attempt that lost the row is refused as that, never
  // as owing a steer the row's next attempt holds.
  if (options.refuseUntakenSteers === true && targetStatus === "done" && untakenSteers(task).length > 0) {
    return "untaken-steers";
  }
  return undefined;
}

/** True when every dep on `task` is `done`. `lookup` should read the freshest task by id. */
function depsSatisfied(
  task: Task,
  lookup: (id: string) => Task | undefined
): boolean {
  if (task.deps === undefined || task.deps.length === 0) return true;
  for (const depId of task.deps) {
    const dep = lookup(depId);
    if (dep === undefined || dep.status !== "done") return false;
  }
  return true;
}

/**
 * A `running` row whose lease deadline has passed. The queue reads it as "available"
 * ({@link isClaimable}) and the holder as "no longer mine" ({@link transitionDeclineReason}):
 * one comparison on one committed row, so the two cannot disagree. A row with no lease is not
 * lapsed.
 */
export function leaseLapsed(task: Task, now: number): boolean {
  if (task.status !== "running") return false;
  return task.leaseUntil != null && task.leaseUntil <= now;
}

/**
 * The lease duration the claim committed to (not what is left). The renewal driver's cadence
 * and a lapsed-row takeover both use it. Read from `leaseDurationMs` only: `leaseUntil -
 * updatedAt` drifts once any field write moves `updatedAt`. `undefined` when the row holds no
 * lease deadline or stored no duration; callers treat that as "cannot reason about this row".
 */
export function committedLeaseSpan(task: Task): number | undefined {
  if (task.leaseUntil == null) return undefined;
  return task.leaseDurationMs ?? undefined;
}

/**
 * True when `task` is `queued` for a new attempt with deps satisfied: "never started". The
 * substrate's admission test is {@link isClaimable}.
 */
export function isReady(
  task: Task,
  lookup: (id: string) => Task | undefined
): boolean {
  if (task.status !== "queued" || task.turnOwed === true || hasOpenHold(task)) return false;
  return depsSatisfied(task, lookup);
}

/**
 * The one admission predicate, shared by the claim path and the board's wake probe
 * (`task-board/shared.ts`); split them and a board recovers rows it never wakes for.
 *
 * Admission only: what to do with the row is {@link claimDisposition}'s call, inside the write.
 * No attempts arm: `maxAttempts` is optional, so one would make an ordinary task unrecoverable.
 * A waiting row, or one with an open hold, is never admitted; a queued row that owes a turn on
 * its attempt is (the claim starts that turn).
 */
export function isClaimable(
  task: Task,
  lookup: (id: string) => Task | undefined,
  now: number
): boolean {
  // A row with an open hold is never admitted; a queued row that owes a turn is.
  if (hasOpenHold(task)) return false;
  if (task.status !== "queued" && !leaseLapsed(task, now)) return false;
  return depsSatisfied(task, lookup);
}

/**
 * What the claim write does with an admitted row, inside the write: `claim` it, or
 * `settle-abandoned` (`failed`) once its worker died more than the allowance. Settling here
 * keeps the board from waiting forever on an unattended `running` row.
 */
export function claimDisposition(
  task: Task,
  now: number,
  maxAbandonments: number
): "claim" | "settle-abandoned" {
  if (!leaseLapsed(task, now)) return "claim";
  return readAbandonments(task) < maxAbandonments ? "claim" : "settle-abandoned";
}

/** The error recorded on a row the substrate stopped recovering. */
function abandonmentExhaustedError(
  taskId: string,
  maxAbandonments: number
): string {
  return (
    `[tasks] task "${taskId}" was abandoned by its worker ${maxAbandonments} times ` +
    `without completing. Not re-dispatched.`
  );
}

/** Default ordering: ascending `createdAt`, stable on tied timestamps via id. */
export function defaultOrder(a: Task, b: Task): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id.localeCompare(b.id);
}

/**
 * Default lease: two minutes. Duplicate side effects are the expensive failure, slow recovery
 * the cheap one: renewals 40 s apart survive a missed one, so a worker must be unresponsive for
 * ~80 s (beyond ordinary GC pauses) to lose its row.
 */
export const DEFAULT_LEASE_DURATION_MS = 120_000;

/** Floor on a caller-supplied lease; the renewal cadence derives from it. */
export const MIN_LEASE_DURATION_MS = 1_000;

/**
 * Ceiling on a caller-supplied lease (~74.5 days): `setTimeout` coerces a delay past 2^31-1 to
 * 1 ms, which would turn renewal into a write storm.
 */
const MAX_LEASE_DURATION_MS = 2_147_483_647 * 3;

/**
 * Throw on a lease duration outside its domain: a programming error, never a write verdict, and
 * never silently normalized into a guarantee the caller didn't ask for.
 */
export function assertValidLeaseDuration(leaseDurationMs: number): void {
  if (!Number.isFinite(leaseDurationMs)) {
    throw new Error(
      `[tasks] leaseDurationMs must be a finite number, got ${String(leaseDurationMs)}.`
    );
  }
  if (leaseDurationMs < MIN_LEASE_DURATION_MS) {
    throw new Error(
      `[tasks] leaseDurationMs must be at least ${MIN_LEASE_DURATION_MS}ms, got ` +
        `${leaseDurationMs}ms. The lease is how long a worker may be gone before its ` +
        `work is handed to someone else; below this the renewal cadence it implies is ` +
        `a write storm.`
    );
  }
  if (leaseDurationMs > MAX_LEASE_DURATION_MS) {
    throw new Error(
      `[tasks] leaseDurationMs must be at most ${MAX_LEASE_DURATION_MS}ms, got ` +
        `${leaseDurationMs}ms. A longer lease overflows the renewal timer's delay, ` +
        `which the platform then coerces to 1ms.`
    );
  }
}

/** Throw on a renewal deadline outside its domain, as {@link assertValidLeaseDuration} does. */
export function assertValidLeaseDeadline(leaseUntil: number): void {
  if (!Number.isFinite(leaseUntil)) {
    throw new Error(
      `[tasks] renewLease requires a finite absolute deadline, got ${String(leaseUntil)}.`
    );
  }
}

/**
 * The guards a `linkRun` runs under: renewal's (`ifAllowed` forced on) minus `adoptLapsedLease`,
 * so a lapsed claimant renews first and only then links.
 *
 * @throws when no ticket is presented.
 */
export function linkRunGuards(
  options: TaskTransitionOptions & { claim?: TaskClaimTicket }
): TaskTransitionOptions {
  requireClaimTicket(
    options?.claim,
    "linkRun",
    `of the attempt it links. The link names the run working the task, so an ` +
      `unfenced write could point any task at any run.`
  );
  const { adoptLapsedLease: _dropped, ...guards } = options;
  return { ...guards, ifAllowed: true };
}

/** The `requireClaimTicket` detail both backings' `renewLease` refuse with. */
export const RENEW_LEASE_TICKET_DETAIL =
  `the lease belongs to. Renewal is the holder asserting it is still alive, so an ` +
  `unfenced renewal would let anything keep anyone's lease open.`;

/**
 * Throw when a fenced verb (`renewLease`, `linkRun`) is called without its claim ticket.
 * `detail` completes "`<verb>` requires the claim ticket …".
 */
export function requireClaimTicket(
  claim: TaskClaimTicket | undefined,
  verb: string,
  detail: string
): asserts claim is TaskClaimTicket {
  if (claim === undefined) {
    throw new Error(`[tasks] ${verb} requires the claim ticket ${detail}`);
  }
}

/**
 * The patch `parkTurn` writes. Parked: no lease unless given, the request's answer kept by
 * {@link completionPatch}'s output rule, and the row `waiting` on what holds it (a stop for a
 * person mirrored as a suspension hold, any other stop as the board's `suspended` hold, work it
 * filed as the board's `children` hold), or `queued` for a steer's turn, owed on its attempt.
 * Taken up (`null`): `running` on the admission's lease, the board holds a turn takes up come off,
 * with `resume` the mirror closes, and a turn the row owed advances the turn generation. With
 * `owesTurn` and no `leaseUntil`, a stopped request gives its owed turn back. `untakeSteersOf`
 * untakes a stopped request's steers.
 *
 * @throws when taking a turn up without a finite `leaseUntil`, other than to give a turn back.
 */
export function parkTurnPatch(
  task: Task,
  on: TaskTurnPark | null,
  options: {
    leaseUntil?: number;
    answer?: { output: unknown };
    hold?: SuspensionHold;
    resume?: boolean;
    owesTurn?: boolean;
    untakeSteersOf?: string;
    requestId?: string;
  }
): Partial<Task> {
  const untaken = options.untakeSteersOf === undefined ? {} : untakeSteersPatch(task, options.untakeSteersOf);
  // What a turn takes up when it starts: the board's own record of why the turn was parked.
  const takenUp = withoutBoardHolds(task.holds, ["children", "suspended"]);
  if (on == null && options.owesTurn === true && options.leaseUntil === undefined) {
    // A stopped request gives its owed turn back: queued for it, unless a hold still keeps the row.
    const holds = takenUp;
    const open = hasOpenHold({ ...task, holds });
    return { holds, leaseUntil: undefined, ...(open ? { status: "waiting" as const } : { status: "queued" as const, turnOwed: true as const }), ...untaken };
  }
  if (on == null) {
    assertValidLeaseDeadline(options.leaseUntil ?? Number.NaN);
    const resumed = options.resume === true ? holdWrite({ ...task, holds: takenUp }, { op: "resume" }) : "unchanged";
    const takesTurn = task.turnOwed === true;
    return {
      status: "running",
      holds: typeof resumed === "object" && "patch" in resumed ? resumed.patch.holds : takenUp,
      leaseUntil: options.leaseUntil,
      ...(takesTurn ? { turn: (task.turn ?? 0) + 1, turnOwed: undefined } : {}),
    };
  }
  // The output a completion would write now: a checkpoint stays the output (one rule, `completionPatch`).
  const kept: Partial<Task> = {};
  if (options.answer !== undefined) {
    const done = completionPatch(task, options.answer.output, task.updatedAt) as Record<string, unknown>;
    for (const key of ["output", "checkpointed", "checkpointAttempt"] as const) {
      if (key in done) (kept as Record<string, unknown>)[key] = done[key];
    }
  }
  if (on === "steer") {
    // A steer's turn is on its way: nothing outside the board has to happen, so the row is queued
    // for the turn it owes, and the claim takes it if the steer's own start is lost.
    return { status: "queued", holds: takenUp, leaseUntil: undefined, turnOwed: true, ...kept, ...untaken };
  }
  // A stop for a person, mirrored in the same write; any other stop is the board's own hold.
  const mirrored = on === "suspended" && options.hold !== undefined ? holdWrite(task, { op: "mirror", hold: options.hold }) : "unchanged";
  // A stop the row already mirrors (its own run, parked on a person) says why it waits: no board hold beside it.
  const alreadyMirrored = on === "suspended" && openHolds(task).some(isSuspensionHold);
  const holds =
    typeof mirrored === "object" && "patch" in mirrored
      ? withoutBoardHolds(mirrored.patch.holds, ["suspended"])
      : alreadyMirrored
        ? withoutBoardHolds(task.holds, ["children", "suspended"])
        : withBoardHold(
            on === "children" ? withoutBoardHolds(task.holds, ["suspended"]) : withoutBoardHolds(task.holds, ["children"]),
            on,
            task.updatedAt,
            on === "suspended" ? options.requestId : undefined
          );
  return {
    status: "waiting",
    holds,
    leaseUntil: options.leaseUntil,
    ...kept,
    ...(options.owesTurn === true ? { turnOwed: true as const } : {}),
    ...untaken,
  };
}

/** The steers `requestId` took on `task`'s current attempt, untaken again; nothing when it took none. */
function untakeSteersPatch(task: Task, requestId: string): Partial<Task> {
  const next = untakenBy(task, requestId);
  return next === task ? {} : { steers: next.steers };
}

/** Whether a progress report names anything to write. */
export function reportsProgress(progress: { statusNote?: string; output?: unknown }): boolean {
  return progress.statusNote !== undefined || progress.output !== undefined;
}

/** The patch a progress report writes: the note, and the output marked a checkpoint. */
export function progressPatch(progress: { statusNote?: string; output?: unknown }): Partial<Task> {
  return {
    ...(progress.statusNote !== undefined ? { statusNote: progress.statusNote } : {}),
    ...(progress.output !== undefined ? { output: progress.output, checkpointed: true as const } : {}),
  };
}

/**
 * A completion's patch: the latest checkpoint is the output, so the final result is written only
 * when no checkpoint was made.
 */
export function completionPatch(task: Task, output: unknown, completedAt: number): Partial<Task> {
  return {
    ...(task.checkpointed === true ? {} : { output }),
    completedAt,
    leaseUntil: undefined,
    claimedBy: undefined,
    error: undefined,
  };
}

/** The patch a cancel writes. `via` is server-set, never input. */
export function cancelPatch(
  reason: string | undefined,
  via: Task["cancelledVia"],
  completedAt: number,
): Partial<Task> {
  return {
    ...(reason !== undefined ? { error: reason } : {}),
    completedAt,
    leaseUntil: undefined,
    claimedBy: undefined,
    ...(via !== undefined ? { cancelledVia: via } : {}),
  };
}

/** Copy a run link field by field, so no extra key a caller passed rides into the row. */
export function runLinkPatch(run: TaskRunLink): { run: TaskRunLink } {
  return {
    run: {
      sessionId: run.sessionId,
      requestId: run.requestId,
      attempt: run.attempt,
      ...(run.startedAt !== undefined ? { startedAt: run.startedAt } : {}),
    },
  };
}

/**
 * Apply a claim: flip status, stamp the lease, increment attempts, record where it runs.
 * `task.assignee` is the worker-registry key and is not touched.
 *
 * `claimedBy` is written unconditionally (cleared when there is no identity): it is per-attempt,
 * and a conditional spread would carry the previous attempt's coordinate onto this one.
 * `startedAt` and `incarnationId` deliberately inherit: they describe the row, not the attempt.
 */
export function applyClaimToTask<TInput, TOutput>(
  task: Task<TInput, TOutput>,
  now: number,
  leaseDurationMs: number,
  claimedBy?: TaskClaimIdentity
): Task<TInput, TOutput> {
  // Taking back a lapsed row is a recovery, counted in this same write so it is atomic with the
  // re-dispatch.
  const recovering = leaseLapsed(task as Task, now);
  // A running row that owes a turn is taken on its same attempt, uncharged, keeping its run link.
  const turnOnly = !recovering && owesTurn(task as Task);
  const attempt = turnOnly ? task.attempts : task.attempts + 1;
  return {
    ...task,
    status: "running",
    attempts: attempt,
    // Every claim advances the turn generation the claim ticket carries.
    turn: (task.turn ?? 0) + 1,
    turnOwed: undefined,
    // A retried row's reopening ends at its first claim.
    retryPending: undefined,
    ...(recovering ? { abandonments: readAbandonments(task as Task) + 1 } : {}),
    startedAt: task.startedAt ?? now,
    leaseUntil: now + leaseDurationMs,
    // Stored beside the deadline: other writes move `updatedAt`, so it can't be derived later.
    leaseDurationMs,
    claimedBy,
    // The run link belongs to its attempt: every claim clears it (unconditionally, as `claimedBy`),
    // and the new run writes its own at the claim gate. Settlement keeps it. A turn's claim keeps
    // its attempt's.
    ...(turnOnly ? {} : { run: undefined }),
    // The brief carries every steer, so the claim marks them taken; a later one stays untaken until
    // a request of this attempt reads it.
    ...(task.steers !== undefined ? { steers: steersForAttempt(task.steers, attempt) } : {}),
    updatedAt: now,
  };
}

/** The patch settling a row whose abandonment allowance is spent, in the claim write that admitted it. */
export function applyAbandonmentSettlement<TInput, TOutput>(
  task: Task<TInput, TOutput>,
  now: number,
  maxAbandonments: number,
  recording?: EndingRecording
): Task<TInput, TOutput> {
  return recordEnding(
    task,
    // The note goes with the run: read off the failed row, not the running one it replaces.
    withoutRunNote({
      ...task,
      status: "failed" as const,
      error: abandonmentExhaustedError(task.id, maxAbandonments),
      completedAt: now,
      leaseUntil: undefined,
      claimedBy: undefined,
      updatedAt: now,
    }),
    recording
  );
}

/**
 * What a write is told beyond its patch about recording an ending: the
 * ledger's own recorder, and the one fact about a park its row can't say.
 */
export interface EndingRecording {
  /**
   * The ledger's declared recorder (`defineTaskCollection({ recordEnding })`).
   * Runs after orchestration's own, and only its `metadata` is kept.
   */
  readonly recordEnding?: TaskEndingRecorder;
  /**
   * Whether this ending owes a cascade, answered on the committed board inside the write (a failed
   * or cancelled row with an open dependent, or a board with `cascadeFiled`).
   */
  readonly owesCascade?: (row: Task, ending: TaskEnding) => boolean;
  /** The board hands rows out: the ending's notice to its filer is recorded in the same write. */
  readonly delivers?: boolean;
  /** The filer made this cancel through its own model's task tool: it owes no notice. */
  readonly ownCancel?: boolean;
  /** For a cascaded cancel: whether the row that caused it shares this row's filer. */
  readonly causeSharesFiler?: (row: Task) => boolean;
}

/**
 * How long after its ending a cascade falls due: the ending's own pass pays it at once, and a
 * board touch only after this, so the two never race.
 */
export const CASCADE_DUE_MS = 2_000;

/** Stamp the cascade owed in the ending's own write, so a crash before the cascade leaves it owed. */
function recordCascadeOwed<TInput, TOutput>(
  row: Task<TInput, TOutput>,
  ending: TaskEnding,
  recording: EndingRecording | undefined
): Task<TInput, TOutput> {
  if (recording?.owesCascade?.(row as Task, ending) !== true) return row;
  return { ...row, cascadeOwed: { due: row.updatedAt + CASCADE_DUE_MS, endedAt: row.updatedAt } };
}

/**
 * The one ending signal. Every row write goes through {@link applyTransition} or
 * {@link applyAbandonmentSettlement}, so an ending is detected once here and every recorder runs
 * in that write: orchestration's ({@link recordResumeOwed}, {@link recordCascadeOwed}), then the
 * ledger's `recordEnding` (metadata only).
 */
function recordEnding<TInput, TOutput>(
  prev: Task<TInput, TOutput>,
  next: Task<TInput, TOutput>,
  recording: EndingRecording | undefined
): Task<TInput, TOutput> {
  const resumed = recordResumeOwed(prev, next);
  const ending = endingOf(prev as Task, next as Task);
  if (ending === undefined) return resumed;
  const owed = recordCascadeOwed(resumed, ending, recording);
  const noticed =
    recording?.delivers === true
      ? (recordNoticeOwed(owed as Task, ending, {
          ...(recording.ownCancel === true ? { ownCancel: true } : {}),
          ...(recording.causeSharesFiler !== undefined
            ? { causeSharesFiler: recording.causeSharesFiler(owed as Task) }
            : {}),
        }) as Task<TInput, TOutput>)
      : owed;
  return applyEndingRecorder(recording?.recordEnding, noticed, ending);
}

/**
 * Stamp the resume-owed marker when this write ends a waited-on row; every ending path reaches
 * here in the ending's write. A retried failure is not an ending. A row owing its cancel has no
 * waiting turn and owes no resume.
 */
function recordResumeOwed<TInput, TOutput>(
  prev: Task<TInput, TOutput>,
  next: Task<TInput, TOutput>
): Task<TInput, TOutput> {
  if (isTerminalStatus(prev.status) || !isTerminalStatus(next.status)) return next;
  // The row's own run is parked on a stop for a person: its ending owes that run its `cancelled`
  // resume, paid to the stop the mirror names, which stays until then.
  const kept = keptOnEnding(prev as Task, next as Task);
  const owed = kept === undefined ? next : ({ ...next, ...kept } as Task<TInput, TOutput>);
  // A lapsed slot has nobody parked on it: its ending is held for
  // the request that waited instead (`recordNoticeOwed`).
  if (prev.wait == null || prev.wait.lapsed === true) return owed;
  if (prev.cancelOwed === true) return { ...owed, cancelOwed: undefined };
  return { ...owed, resumeOwed: true };
}

/**
 * Apply a field patch and status transition, recording any ending ({@link recordEnding}). Does
 * not validate the transition: callers run `assertTransitionAllowed` inside the CAS mutator.
 */
export function applyTransition<TInput, TOutput>(
  task: Task<TInput, TOutput>,
  patch: Partial<Task<TInput, TOutput>>,
  now: number,
  recording?: EndingRecording
): Task<TInput, TOutput> {
  const next = withoutRunNote({ ...task, ...patch, updatedAt: now });
  // A turn owed on the same attempt is owed only by a queued row.
  if (next.turnOwed === true && next.status !== "queued") next.turnOwed = undefined;
  // An ended row keeps none of the board's own holds: nothing is left for them to wait on.
  if (isTerminalStatus(next.status) && next.holds?.some(isBoardHold)) {
    next.holds = withoutBoardHolds(next.holds, ["release", "children", "suspended"]);
  }
  assertWaitingHasHold(next);
  const recorded = recordEnding(task, next, recording);
  // A task run's mirror stays only while the row runs, or while the cancel's
  // resume is owed: that debt is paid to the stop it names.
  const dropped = droppedMirror(recorded as Task);
  return dropped === undefined ? recorded : ({ ...recorded, ...dropped } as Task<TInput, TOutput>);
}

/**
 * `task` with no `statusNote` unless it is `running`: the note says what a run is doing, so a row
 * no run is on (parked, requeued, ended) keeps none, and no screen shows a stopped run's last line.
 * The same object when there is nothing to drop.
 */
export function withoutRunNote<T extends Pick<Task, "status" | "statusNote">>(task: T): T {
  if (task.status === "running" || task.statusNote === undefined) return task;
  const { statusNote: _dropped, ...rest } = task;
  return rest as T;
}

/**
 * The one rule every write keeps: a `waiting` row has at least one open hold, which names what
 * releases it. A write that would leave one waiting on nothing is a programming error, refused
 * before anything is written.
 *
 * @throws naming the task.
 */
function assertWaitingHasHold(task: Task): void {
  if (task.status === "waiting" && !hasOpenHold(task)) {
    throw new Error(`[tasks] task "${task.id}" can't be waiting with no open hold: nothing would release it. Nothing was written.`);
  }
}

/** Filter and clone tasks for query results — keeps consumers from mutating internal state. */
export function listTasks<TInput, TOutput>(
  tasks: ReadonlyArray<Task<TInput, TOutput>>,
  filter?: TaskFilter
): Task<TInput, TOutput>[] {
  return tasks.filter((task) => matchesFilter(task, filter));
}
