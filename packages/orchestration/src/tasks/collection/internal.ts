/** Helpers shared by both task-collection backings. */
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
 * Build a fresh task from a `TaskInit`: defaults, timestamps, and its initial write provenance.
 *
 * `incarnationId` uses `crypto.randomUUID()`, not `generateId`: it is compared across processes,
 * and `generateId`'s per-process counter and 24-bit tail can collide across machines.
 */
export function buildInitialTask<TInput, TOutput>(
  init: TaskInit<TInput>,
  now: number,
  createdBy?: string,
  filer?: Task["filer"],
  filing: FilingStamp = {}
): Task<TInput, TOutput> {
  // A question, a confirm or a filer's hold keeps the task from starting, so it is filed waiting.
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
    // Unset reads as 1. Any other value was refused at filing (`assertFilingSettings`).
    maxAttempts: init.resultTo === "conversation" ? (init.maxAttempts ?? 1) : init.maxAttempts,
    assignee: init.assignee,
    deps: init.deps,
    priority: init.priority,
    input: init.input,
    labels: init.labels,
    // A filing can't write a notice.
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
 * filing request's verified identity, and the host's `userDeadlineMs`. Never input.
 */
export interface FilingStamp {
  readonly filedUnder?: { readonly tenantId?: string; readonly orgId?: string };
  readonly holdDueMs?: number;
}

/** How many times this task was abandoned by a dead worker and handed back out. */
export function readAbandonments(task: Task): number {
  return task.abandonments ?? 0;
}

/** Why an assignee change is refused beyond the terminal and attempt-held rules, or `undefined`. */
export function assigneeChangeDecline(task: Task, assignee: string): TaskWriteDeclineReason | undefined {
  if (task.assignee === assignee) return undefined;
  if (task.followUpOf !== undefined) return "follow-up";
  return undefined;
}

/**
 * The rule for taking a row's wait slot (`markWait`), decided on the committed row. A request takes
 * a free slot, a lapsed one, or one it already holds.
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
 * The rule for lapsing a wait slot at its deadline (`lapseWait`).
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
 * The rule for releasing a lapsed wait slot (`releaseWait`): if its request read the row, a held
 * ending is delivered; otherwise it goes to the filer's notice, due `dueAt`.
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
 * The rule for a wait that found its row ended (`dropNoticeReadByWait`): the wait delivered the
 * ending, so its notice is dropped, unless already taken.
 *
 * @returns The patch, or `undefined` when the row owes no notice for its ending.
 */
export function noticeReadByWaitWrite(task: Task): { patch: Partial<Task> } | undefined {
  const dropped = deliveredByWait(task);
  if (Object.keys(dropped).length === 0) return undefined;
  return { patch: { metadata: { ...(task.metadata ?? {}), ...dropped } } };
}

/**
 * The rule for taking a notice to deliver it (`takeNotice`).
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

/** The fields a filing may change until the task first starts; the rules are in `./field-rules`. */
export interface TaskSettingsPatch {
  /** Hold the task (`true`) or release it (`false`). */
  held?: boolean;
  /** Its dependencies, replaced whole. */
  deps?: string[];
  maxAttempts?: number;
  goal?: string;
  title?: string;
  context?: string;
  input?: unknown;
  priority?: number;
  /** Its labels, replaced whole. */
  labels?: string[];
  /** Metadata keys merged over its own. */
  metadata?: Record<string, unknown>;
  /** Who works it. A follow-up keeps its root's worker. */
  assignee?: string;
  /**
   * Write only while the row is still at this `revision` (none reads as `0`); otherwise decline
   * `revision-moved`.
   */
  ifRevision?: number;
}

/** The check the field table leaves: a settings edit lands only on a row that holds no attempt. */
function settingsDecline(task: Task): TaskWriteDeclineReason | undefined {
  if (!isTaskStatus(task.status)) return "unknown-status";
  if (task.status !== "queued" && task.status !== "waiting") return "started";
  return attemptOpen(task) ? "started" : undefined;
}

function patchFields(patch: TaskSettingsPatch): TaskEditField[] {
  return (Object.keys(patch) as Array<keyof TaskSettingsPatch>).filter(
    (field) => field !== "ifRevision" && patch[field] !== undefined,
  ) as TaskEditField[];
}

/**
 * The guard on editing a filing, decided on the committed row: a field changes only while
 * `TASK_FIELD_RULES` allows. The caller's `declineOnTerminal` refuses terminal rows first.
 *
 * @param lookup The board's committed row by id, for the dependency check.
 * @param at When a filer's hold opens, on the write's clock.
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
  if (patch.held === true && boardHoldOf(task, "release") === undefined) {
    update.holds = withBoardHold(task.holds, "release", at);
    update.status = "waiting";
  }
  if (patch.held === false && boardHoldOf(task, "release") !== undefined) {
    update.holds = withoutBoardHolds(task.holds, ["release"]);
    // A filing's question may still hold it.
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

export function settingsChangeKind(prev: Task, next: Task): TaskChangeKind {
  const before = boardHoldOf(prev, "release") !== undefined;
  const after = boardHoldOf(next, "release") !== undefined;
  if (!before && after) return "held";
  if (before && !after) return "released";
  return "settings_changed";
}

/**
 * Whether nothing works on an open row and nothing is waited for: a `running` row whose lease
 * lapsed or that holds none, or a `waiting` one with no open hold.
 */
function isStuck(task: Task, now: number): boolean {
  if (hasOpenHold(task)) return false;
  return task.status === "waiting" || (task.status === "running" && (task.leaseUntil == null || leaseLapsed(task, now)));
}

/**
 * The retry write: a failed, cancelled or stuck ({@link isStuck}) row back to `queued`. `attempts`
 * and `maxAttempts` are left, so a row with no tries left gets exactly one more.
 *
 * Declines `disallowed` (not ended or stuck), `settling` (a late payment of the last ending would
 * hit the new attempt), `dependency-ended`, and `retry-budget`.
 *
 * @param lookup The board's committed row by id, for the dependency check.
 * @param budgetSpent Whether `maxTotalRetries` is spent on the committed ledger.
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
      // A cancel's reason is not feedback.
      ...(task.status === "failed" ? { feedback: task.error } : {}),
      error: undefined,
      completedAt: undefined,
      cancelledVia: undefined,
      causedBy: undefined,
      leaseUntil: undefined,
      claimedBy: undefined,
      ...(labels !== task.labels ? { labels } : {}),
      // An ended attempt's live wait was resumed with its ending, so the slot clears. A lapsed slot
      // stays for the request it is held for, and a stuck row's request still waits.
      ...(ended && task.wait != null && task.wait.lapsed !== true ? { wait: undefined } : {}),
      // Answered questions stay beside their steers.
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
 * `failed`. Separate from `maxAttempts`, so a task without one still gets recovery.
 */
export const DEFAULT_MAX_ABANDONMENTS = 3;

/**
 * Whether `fail` re-pends rather than settling `failed`. `attempts` increments at claim, so
 * `maxAttempts === 3` permits two retries. Abandonments are subtracted: a crashing machine must
 * not spend the retries configured for real failures.
 */
function shouldRetryOnFail(task: Task): boolean {
  if (task.maxAttempts === undefined) return false;
  return task.attempts - readAbandonments(task) < task.maxAttempts;
}

/**
 * The change kinds that report an attempt's result, refused on a row with an open hold. Not
 * derivable from the target status: a retried failure and a reclaim both land on `queued`.
 */
const SETTLEMENT_CHANGE_KINDS = new Set<TaskChangeKind>([
  "completed",
  "errored",
  "retried",
]);

function readRetryLedger(task: Task): { granted: number; deniedByBudget: boolean } {
  const ledger = task.retryLedger;
  if (ledger == null) return { granted: 0, deniedByBudget: false };
  return {
    granted: ledger.granted ?? 0,
    deniedByBudget: ledger.deniedByBudget === true,
  };
}

/** The ledger with one more grant, written in the patch that re-pends the task. */
export function grantRetry(task: Task): { granted: number; deniedByBudget: boolean } {
  const ledger = readRetryLedger(task);
  return { granted: ledger.granted + 1, deniedByBudget: ledger.deniedByBudget };
}

/**
 * The ledger with the budget denial recorded, in the patch that settles the task. The board's
 * `terminationReason` reads it.
 */
export function denyRetry(task: Task): { granted: number; deniedByBudget: boolean } {
  return { granted: readRetryLedger(task).granted, deniedByBudget: true };
}

/** Sum the authorized-retry grants across a ledger. */
export function sumGrantedRetries(tasks: Iterable<Task>): number {
  let total = 0;
  for (const task of tasks) total += readRetryLedger(task).granted;
  return total;
}

export function anyRetryDeniedByBudget(tasks: Iterable<Task>): boolean {
  for (const task of tasks) {
    if (readRetryLedger(task).deniedByBudget) return true;
  }
  return false;
}

/**
 * How `fail` routes. `countsAgainstBudget`: the grant consumes the board's allowance.
 * `deniedByBudget`: the board's budget refused, rather than the task having no retries of its own.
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
 * The task's own `maxAttempts` decides first. The budget applies only to a row whose attempt is
 * open: `failed` is unreachable from `queued`, so denying a queued task's `fail()` would throw.
 *
 * @param grantedTotal Sum of granted retries across the committed ledger; called only when needed.
 * @param maxTotalRetries The budget, or `undefined` for unbounded.
 */
export function routeFailure(
  task: Task,
  grantedTotal: () => number,
  maxTotalRetries: number | undefined
): FailRouting {
  // Re-queuing a waiting task would release it, so route it terminal, which the status table refuses.
  if (task.status === "waiting") return { action: "terminal", deniedByBudget: false };
  if (!shouldRetryOnFail(task)) return { action: "terminal", deniedByBudget: false };
  if (!attemptOpen(task)) {
    return { action: "retry", countsAgainstBudget: false };
  }
  if (maxTotalRetries === undefined || grantedTotal() < maxTotalRetries) {
    return { action: "retry", countsAgainstBudget: true };
  }
  return { action: "terminal", deniedByBudget: true, limit: maxTotalRetries };
}

/**
 * The error text on a task settled by the collection's retry budget. Code branches on
 * `retryLedger.deniedByBudget`.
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
 * True when the ticket's attempt still owns `task`. `reclaim()` returns a task to `queued` without
 * touching `attempts`, so the counter alone would match a displaced worker.
 */
function attemptOwnsTask(task: Task, attempt: number): boolean {
  return task.attempts === attempt && attemptOpen(task);
}

/**
 * Whether the turn `ticket` was minted for still holds `task`, turn generation included (two turns
 * can share an attempt). The read-side twin of {@link transitionDeclineReason}'s fence.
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
 * inside each backing's transition wrapper on the committed row. `undefined` says nothing about
 * legality: the wrapper still runs `assertTransitionAllowed`.
 *
 * The order is the precedence `TaskWriteDeclineReason` documents. A decline aborts the write, so
 * it is never re-run on a fresher row: `terminal` and `not-my-task` hold on a stale one and come
 * before `disallowed`, which may not.
 *
 * @param collectionId Compared against the ticket's: two boards may hold the same task id.
 * @param now The write's clock.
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
  // A held row settles only by cancel, whoever writes, guarded or not.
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
  // A turn that asked midway settles nothing on its own claim, answered or not: the answer leaves
  // its ticket valid until the next claim, and the owed turn settles.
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
  // Two turns can share an attempt, so a turn's late write after its successor's claim is refused.
  if (claim !== undefined && claim.turn !== (task.turn ?? 0)) return "lost-claim";
  // Only the caller knows whether this is the holder taking a lapsed row back or a late write.
  // Scoped to writes targeting `running`, so a lapsed worker's settlement is still refused.
  const adopting = options.adoptLapsedLease === true && targetStatus === "running";
  if (claim !== undefined && !adopting && leaseLapsed(task, now)) return "lost-claim";
  if (options.refuseWithOpenHold === "any" && hasOpenHold(task)) return "open-question";
  if (options.refuseWithOpenHold === "task" && openOwnHolds(task).length > 0) return "open-question";
  // After the refusals above, so a row waiting on its own question still says so.
  if (claim !== undefined && options.whileRunning === true && !isTerminalStatus(task.status) && task.status !== "running") return "lost-claim";
  // Last, so an attempt that lost the row isn't told it owes the next attempt's steer.
  if (options.refuseUntakenSteers === true && targetStatus === "done" && untakenSteers(task).length > 0) {
    return "untaken-steers";
  }
  return undefined;
}

/** True when every dep on `task` is `done`. */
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
 * A `running` row whose lease deadline has passed. The queue ({@link isClaimable}) and the holder
 * ({@link transitionDeclineReason}) both use it, so they cannot disagree. A row with no lease is
 * not lapsed.
 */
export function leaseLapsed(task: Task, now: number): boolean {
  if (task.status !== "running") return false;
  return task.leaseUntil != null && task.leaseUntil <= now;
}

/**
 * The lease duration the claim committed to (not what is left), or `undefined` when the row holds
 * no lease or stored no duration. Not `leaseUntil - updatedAt`: any field write moves `updatedAt`.
 */
export function committedLeaseSpan(task: Task): number | undefined {
  if (task.leaseUntil == null) return undefined;
  return task.leaseDurationMs ?? undefined;
}

/** True when `task` is `queued` for a new attempt with deps satisfied. Admission is {@link isClaimable}. */
export function isReady(
  task: Task,
  lookup: (id: string) => Task | undefined
): boolean {
  if (task.status !== "queued" || task.turnOwed === true || hasOpenHold(task)) return false;
  return depsSatisfied(task, lookup);
}

/**
 * The one admission predicate, shared by the claim path and the board's wake probe
 * (`task-board/shared.ts`); split them and a board recovers rows it never wakes for. It has no
 * attempts check: `maxAttempts` is optional, so one would make an ordinary task unrecoverable.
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
 * What the claim write does with an admitted row: `claim` it, or `settle-abandoned` (`failed`) once
 * its worker died more than the allowance, so the board doesn't wait forever on it.
 */
export function claimDisposition(
  task: Task,
  now: number,
  maxAbandonments: number
): "claim" | "settle-abandoned" {
  if (!leaseLapsed(task, now)) return "claim";
  return readAbandonments(task) < maxAbandonments ? "claim" : "settle-abandoned";
}

function abandonmentExhaustedError(
  taskId: string,
  maxAbandonments: number
): string {
  return (
    `[tasks] task "${taskId}" was abandoned by its worker ${maxAbandonments} times ` +
    `without completing. Not re-dispatched.`
  );
}

/** Default ordering: ascending `createdAt`, then id. */
export function defaultOrder(a: Task, b: Task): number {
  if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
  return a.id.localeCompare(b.id);
}

/**
 * Default lease: two minutes. Renewals 40 s apart survive a missed one, so a worker must be
 * unresponsive for ~80 s (beyond ordinary GC pauses) to lose its row.
 */
export const DEFAULT_LEASE_DURATION_MS = 120_000;

/** Floor on a caller-supplied lease; the renewal cadence derives from it. */
export const MIN_LEASE_DURATION_MS = 1_000;

/**
 * Ceiling on a caller-supplied lease (~74.5 days). Renewals run at a third of it, and `setTimeout`
 * coerces a delay past 2^31-1 to 1 ms.
 */
const MAX_LEASE_DURATION_MS = 2_147_483_647 * 3;

/** Throw on a lease duration outside its domain, rather than normalizing it silently. */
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

/** Throw on a non-finite renewal deadline. */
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
 * The patch `parkTurn` writes; `TaskCollectionRef.parkTurn` documents each case. A parked row
 * keeps the request's answer by {@link completionPatch}'s output rule.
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
    // Queued, not waiting, so the claim takes it if the steer's own start is lost.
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

function untakeSteersPatch(task: Task, requestId: string): Partial<Task> {
  const next = untakenBy(task, requestId);
  return next === task ? {} : { steers: next.steers };
}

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
 *
 * `claimedBy` is written even when undefined, so the previous attempt's never carries over.
 * `startedAt` and `incarnationId` inherit: they describe the row, not the attempt.
 */
export function applyClaimToTask<TInput, TOutput>(
  task: Task<TInput, TOutput>,
  now: number,
  leaseDurationMs: number,
  claimedBy?: TaskClaimIdentity
): Task<TInput, TOutput> {
  // Counted in this same write, so it is atomic with the re-dispatch.
  const recovering = leaseLapsed(task as Task, now);
  // A row that owes a turn is taken on its same attempt, uncharged, keeping its run link.
  const turnOnly = !recovering && owesTurn(task as Task);
  const attempt = turnOnly ? task.attempts : task.attempts + 1;
  return {
    ...task,
    status: "running",
    attempts: attempt,
    turn: (task.turn ?? 0) + 1,
    turnOwed: undefined,
    retryPending: undefined,
    ...(recovering ? { abandonments: readAbandonments(task as Task) + 1 } : {}),
    startedAt: task.startedAt ?? now,
    leaseUntil: now + leaseDurationMs,
    // Stored beside the deadline: other writes move `updatedAt`, so it can't be derived later.
    leaseDurationMs,
    claimedBy,
    // The run link belongs to its attempt; the new run writes its own at the claim gate.
    ...(turnOnly ? {} : { run: undefined }),
    // The brief carries every steer, so the claim marks them taken.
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

/** What a write is told beyond its patch about recording an ending. */
export interface EndingRecording {
  /**
   * The ledger's declared recorder (`defineTaskCollection({ recordEnding })`); only its `metadata`
   * is kept.
   */
  readonly recordEnding?: TaskEndingRecorder;
  /** Whether this ending owes a cascade, answered on the committed board inside the write. */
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
 * Run every ending recorder when a write ends a row: orchestration's, then the ledger's
 * `recordEnding` (metadata only). Every row write reaches here in that same write.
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
 * Stamp the resume-owed marker when this write ends a waited-on row. A row owing its cancel has no
 * waiting turn.
 */
function recordResumeOwed<TInput, TOutput>(
  prev: Task<TInput, TOutput>,
  next: Task<TInput, TOutput>
): Task<TInput, TOutput> {
  if (isTerminalStatus(prev.status) || !isTerminalStatus(next.status)) return next;
  // The row's own run is parked on a stop for a person: its `cancelled` resume is owed to the stop
  // the mirror names, which stays until then.
  const kept = keptOnEnding(prev as Task, next as Task);
  const owed = kept === undefined ? next : ({ ...next, ...kept } as Task<TInput, TOutput>);
  // Nobody is parked on a lapsed slot: its ending is held for the request that waited (`recordNoticeOwed`).
  if (prev.wait == null || prev.wait.lapsed === true) return owed;
  if (prev.cancelOwed === true) return { ...owed, cancelOwed: undefined };
  return { ...owed, resumeOwed: true };
}

/**
 * Apply a field patch and status transition, recording any ending. Does not validate the
 * transition: callers run `assertTransitionAllowed` inside the CAS mutator.
 */
export function applyTransition<TInput, TOutput>(
  task: Task<TInput, TOutput>,
  patch: Partial<Task<TInput, TOutput>>,
  now: number,
  recording?: EndingRecording
): Task<TInput, TOutput> {
  const next = withoutRunNote({ ...task, ...patch, updatedAt: now });
  // Only a queued row owes a turn.
  if (next.turnOwed === true && next.status !== "queued") next.turnOwed = undefined;
  // An ended row keeps none of the board's own holds.
  if (isTerminalStatus(next.status) && next.holds?.some(isBoardHold)) {
    next.holds = withoutBoardHolds(next.holds, ["release", "children", "suspended"]);
  }
  assertWaitingHasHold(next);
  const recorded = recordEnding(task, next, recording);
  // The mirror stays while the row runs, or while the cancel's resume is owed to the stop it names.
  const dropped = droppedMirror(recorded as Task);
  return dropped === undefined ? recorded : ({ ...recorded, ...dropped } as Task<TInput, TOutput>);
}

/** `task` with no `statusNote` unless it is `running`. The same object when there is nothing to drop. */
export function withoutRunNote<T extends Pick<Task, "status" | "statusNote">>(task: T): T {
  if (task.status === "running" || task.statusNote === undefined) return task;
  const { statusNote: _dropped, ...rest } = task;
  return rest as T;
}

/**
 * Refuse a write that would leave a `waiting` row with no open hold to release it.
 *
 * @throws naming the task.
 */
function assertWaitingHasHold(task: Task): void {
  if (task.status === "waiting" && !hasOpenHold(task)) {
    throw new Error(`[tasks] task "${task.id}" can't be waiting with no open hold: nothing would release it. Nothing was written.`);
  }
}

/** Filter tasks for query results. */
export function listTasks<TInput, TOutput>(
  tasks: ReadonlyArray<Task<TInput, TOutput>>,
  filter?: TaskFilter
): Task<TInput, TOutput>[] {
  return tasks.filter((task) => matchesFilter(task, filter));
}
