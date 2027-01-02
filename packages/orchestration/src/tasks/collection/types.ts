/** `TaskCollectionRef`: one API over both task backings (atomic state or resource). */
import type { OutputItem } from "@flow-state-dev/core/items";
import type { TaskClaimTicket } from "../claim-ticket";
import type { Task, TaskRunLink, TaskStatus } from "../schema/task";
import type { TaskInit, TaskFilter } from "../schema/task-init";
import type { TaskSettingsPatch } from "./internal";
import type { SteerInput } from "../steers";
import type { ExternalWait, QuestionInit, SuspensionHold } from "../schema/hold";
import type { QuestionAnswer } from "./holds";
import type { NoticeEnding as TaskNoticeEnding } from "../notice/task-notice";

/**
 * How a cancel was made, recorded as `Task.cancelledVia`: `"tool"`, a model's `updateTask` inside
 * its filer's turn; `"action"`, a public `updateTask_<board>` action.
 */
export type TaskCancelSource = "tool" | "action";

/** {@link TaskCollectionRef.cancel}'s options: the guards, and how the cancel was made. */
export type CancelOptions = TaskTransitionOptions & {
  /**
   * Written on the row as `cancelledVia`. Set from how the `updateTask` block was built, never from
   * input.
   */
  readonly via?: TaskCancelSource;
  /**
   * The cancel is a confirm's No: it lands only while this hold is open. Declines `answered` once the
   * hold has an answer, and `no-such-question` for an id that isn't a question or confirm on the row.
   */
  readonly whileHoldOpen?: string;
};

/**
 * What a turn parks its task on, with no lease: its own request's stop (`suspended`), work it filed
 * (`children`), or a steer's turn on its way (`steer`).
 */
export type TaskTurnPark = "suspended" | "children" | "steer";

/** What a running task's worker reports (`reportProgress`). */
export interface TaskProgress {
  /** A one-line note for task views. Never the task's status. */
  readonly statusNote?: string;
  /** A checkpoint of the result so far: the task's output from then on. */
  readonly output?: unknown;
}
import type { TaskWriteToken } from "../write-provenance";
import type { TaskSpendWrite } from "../spend";

/**
 * Why a write was refused. The first five resolve in a fixed order (`immutable-assignee`,
 * `terminal`, `not-my-task`, `disallowed`, `lost-claim`), so a decline where two hold always
 * reports the same one.
 *
 * - `immutable-assignee`: on a dispatching board, a `running` task's dispatch is keyed by its assignee.
 * - `terminal`: the task is already `done` / `failed` / `cancelled`.
 * - `not-my-task`: the `claim` names another board, task, or a task since recreated under the id.
 * - `disallowed`: the state machine rejects the move from a non-terminal status.
 * - `lost-claim`: the `claim` names this task but no longer owns it (reclaimed, re-queued, or
 *   its lease ran out while `running`).
 */
export type TaskWriteDeclineReason =
  | "immutable-assignee"
  | "terminal"
  | "not-my-task"
  | "disallowed"
  | "lost-claim"
  /** An assignee change on a follow-up: it runs in its parent task's session with that worker. */
  | "follow-up"
  /**
   * An edit of a filing's settings on a task that has started. A retry's return to `queued` does
   * not reopen them.
   */
  | "started"
  /** The stored status is not one the board knows; the row is left as stored. */
  | "unknown-status"
  /** A completion of a task with a task under it still open: a parent ends after its children. */
  | "children-open"
  /** A `refuseUntakenSteers` completion on a task holding a steer no request of its attempt took. */
  | "untaken-steers"
  /** A steer past `MAX_STEERS`. Each open question reserves its answer's place under the cap. */
  | "steer-limit"
  /**
   * The row is held (`Task.holds`), so a settlement, lease renewal or a turn's mirror of its stop
   * is refused.
   */
  | "open-question"
  /** An answer to a question already answered with other words, or by another sender. */
  | "answered"
  /** An answer naming no question or confirm on the row. */
  | "no-such-question"
  /** A retry of a row whose last ending (a cascade, resume or cancel) is still being delivered. */
  | "settling"
  /** A retry of a row one of whose dependencies failed or was cancelled: retry that one first. */
  | "dependency-ended"
  /** A retry on a board whose `maxTotalRetries` is spent. */
  | "retry-budget"
  /** A settings edit fenced on `TaskSettingsPatch.ifRevision` of a row another write has moved past. */
  | "revision-moved";

/**
 * What a write did, decided inside the same atomic write, so it cannot race the write it
 * describes.
 *
 * - `recorded`: a task field changed. Every lifecycle verb but `renewLease` also emits a
 *   `task-change` item.
 * - `unchanged`: the desired state already held; nothing written, no `task-change`. On the
 *   resource backing a `resource_change` may still fire.
 * - `declined`: refused, with why and the status observed inside the write. Never thrown.
 */
export type TaskWriteOutcome =
  | {
      outcome: "recorded";
      /**
       * What a wrapping ref adds about a follow-on that didn't happen (a steer kept, but no turn
       * started for it).
       */
      note?: string;
    }
  | { outcome: "unchanged" }
  | {
      outcome: "declined";
      reason: TaskWriteDeclineReason;
      /** The status the task was in when the write was refused. */
      status: TaskStatus;
    };

/** What {@link TaskCollectionRef.markWait} takes the row's wait slot with (see `Task.wait`). */
export interface TaskWaitSlot {
  /** The gate the waiting request parks on: unique within its session. */
  readonly gateId: string;
  /** When the wait resumes with the row still running (epoch ms). */
  readonly deadline: number;
  /** The waiting request, server-derived (`ctx.request.identity.id`). */
  readonly requestId: string;
  /** The waiting request is a plan's drain, on a row it handed over (see `Task.wait.drain`). */
  readonly drain?: true;
}

/** Options for `claim`. */
export interface ClaimOptions {
  /**
   * Narrows the claimable candidates; default: no narrowing. `rows` is the board as the claim write
   * reads it. Candidates include a `running` row whose lease ran out, so never test status here:
   *
   * ```ts
   * // Wrong: opts out of recovering abandoned tasks.
   * eligibility: (t) => t.status === "queued" && t.assignee === "researcher"
   * // Right:
   * eligibility: (t) => t.assignee === "researcher"
   * ```
   */
  eligibility?: (task: Task, rows: readonly Task[]) => boolean;
  /** Sort comparator over candidates. Default: ascending `createdAt`. */
  order?: (a: Task, b: Task) => number;
  /**
   * How long the claimant may be gone before its work is handed to someone else; default two
   * minutes. A driven worker renews it; a row claimed by hand gets no renewal. Throws below one
   * second, above ~74 days, or non-finite.
   */
  leaseDurationMs?: number;
}

/**
 * Opt-in guards for lifecycle write-backs, evaluated inside the transition's atomic write. A
 * guarded write returns `declined` with a `reason` instead of throwing on a lost race; a missing
 * task, a store failure or CAS exhaustion still throws. Without them an illegal transition throws.
 */
export interface TaskTransitionOptions {
  /**
   * Record only if the state machine accepts the move and the task isn't already terminal: a repeat
   * `cancelled → cancelled` is legal, and would overwrite the recorded reason and timestamp.
   */
  ifAllowed?: boolean;
  /**
   * Record only if the caller still owns the task. The ticket (`ticketForClaim`) names board, task,
   * attempt and `createdAt`. Declines `not-my-task` for another board or task, or a recreated one,
   * and `lost-claim` once the attempt is no longer the task's. Omit it for a coordinator writing to
   * a board it never claimed from.
   */
  claim?: TaskClaimTicket;
  /**
   * Decline a `complete` (`untaken-steers`) while the task holds a steer no request of its attempt
   * took. Pass it only where something then owes the steer a turn.
   */
  refuseUntakenSteers?: boolean;
  /**
   * Let a renewal take back a row whose lease lapsed while the claim it names stayed intact, such as
   * a child session that waited in the host's queue past the lease. Opt-in because the substrate
   * can't tell that claimant from a stalled worker. Only renewals honour it; `complete` and `fail`
   * on a lapsed row still decline `lost-claim`.
   */
  adoptLapsedLease?: boolean;
  /**
   * Record this write on the task, so the caller can learn whether it committed even if the call
   * throws. Mint with `beginTaskWrite(tasks.get(id))` before, read with
   * `didWriteLand(tasks.get(id), write)` after. A hand-written ref that keeps no provenance reads as
   * "cannot tell".
   */
  write?: TaskWriteToken;
  /**
   * A cancel made through a model's `updateTask` tool; set from how the block was built, never from
   * input. When the running session is the row's filer, the tool result tells it, so no notice is owed.
   */
  viaTool?: boolean;
  /**
   * @internal Refuse the write `open-question` while the row has `"any"` open hold (a lease
   * renewal) or an open `"task"` hold (the claim gate's mirror of its run's stop).
   */
  refuseWithOpenHold?: "any" | "task";
  /**
   * @internal Refuse the write `lost-claim` unless the row is `running`, so a write only the lease's
   * turn makes never takes a waiting or queued row back to running.
   */
  whileRunning?: boolean;
}

/** `fail`'s options: the transition guards, plus whether the failure may be retried. */
export interface FailOptions extends TaskTransitionOptions {
  /** Settle `failed` despite attempts left, for a failure no retry can change. Every guard still runs. */
  noRetry?: boolean;
}

/**
 * `Task` plus a live accessor for the items its worker emitted while holding the claim.
 *
 * Data fields are a snapshot; re-`get` to refresh. `items()` re-reads the item log on every call,
 * never throws, and returns `[]` before the first claim. Its window runs from the first claim to
 * the terminal event, across retries, and excludes the board's own items.
 */
export type TaskHandle<TInput = unknown, TOutput = unknown> = Task<TInput, TOutput> & {
  items(): readonly OutputItem[];
};

/** The page a task is read at a time by: how many, and where the last page ended. */
export type TaskPageQuery = {
  /** The most tasks to read. Default {@link DEFAULT_TASK_PAGE}, at most {@link MAX_TASK_PAGE}. */
  readonly limit?: number;
  /** A previous page's `next`. */
  readonly cursor?: string;
};

/** One page of {@link TaskCollectionRef.listPage}. */
export type TaskPage<TInput = unknown, TOutput = unknown> = {
  readonly tasks: TaskHandle<TInput, TOutput>[];
  /** The cursor for the next page, while more may remain. */
  readonly next?: string;
};

/** The tasks a history page reads when the caller names no limit. */
export const DEFAULT_TASK_PAGE = 50;

/** The most tasks one history page reads. */
export const MAX_TASK_PAGE = 200;

/**
 * A page's limit, checked: the default when unnamed.
 *
 * @throws naming the limit when it isn't a whole number from 1 to {@link MAX_TASK_PAGE}.
 */
export function pageLimit(limit: number | undefined): number {
  if (limit === undefined) return DEFAULT_TASK_PAGE;
  if (!Number.isInteger(limit) || limit < 1 || limit > MAX_TASK_PAGE) {
    throw new Error(`[tasks] a page reads 1 to ${MAX_TASK_PAGE} tasks, got limit ${limit}. Nothing was read.`);
  }
  return limit;
}

/**
 * Runtime ref onto a task collection. Mutations are CAS-safe and emit a `task-change` item via
 * `onChange`. Queries are synchronous reads of the latest committed view.
 *
 * If you implement one for `taskBoard({ collection })`, `complete`, `fail` and `cancel` must honour
 * `TaskTransitionOptions` inside their atomic write; the type system cannot enforce it, and an
 * unguarded ref commits a late worker's result over the holder's.
 */
export interface TaskCollectionRef<TInput = unknown, TOutput = unknown> {
  /** Stable identifier; matches `data.collectionId` on emitted `task-change` items. */
  collectionId: string;

  /** The session whose board this ref reads, on a session-scoped ledger; absent elsewhere. */
  readonly session?: string;

  /**
   * The clock this collection stamps and judges leases against. Ask it, not `Date.now()`, whether a
   * lease has run out. Implement as `() => Date.now()` unless you have a reason.
   */
  readonly now: () => number;

  /** The cumulative retry budget this ref enforces, or `null` when it enforces none. */
  readonly maxTotalRetries: number | null;

  // creation
  createTask(task: TaskInit<TInput>): Promise<Task<TInput, TOutput>>;
  createTasks(tasks: TaskInit<TInput>[]): Promise<Task<TInput, TOutput>[]>;

  // lifecycle
  claim(workerId: string, options?: ClaimOptions): Promise<Task<TInput, TOutput> | null>;
  /** Mark the task completed with `output`. Throws on an illegal transition unless `options` guard it. */
  complete(
    id: string,
    output: TOutput,
    options?: TaskTransitionOptions
  ): Promise<TaskWriteOutcome>;
  /**
   * Mark the task failed. Throws on an illegal transition unless `options` guard it.
   *
   * - With `maxAttempts` budget left: back to `queued`, error on `feedback`; emits `kind: "retried"`.
   * - Otherwise (or with `options.noRetry`): terminal `failed`, error on `task.error`.
   */
  fail(
    id: string,
    error: string,
    options?: FailOptions
  ): Promise<TaskWriteOutcome>;
  /** {@link patchSettings} with `held: true`: the task is `waiting` until {@link release}. */
  hold(id: string): Promise<TaskWriteOutcome>;
  /** {@link patchSettings} with `held: false`: a held task goes back to `queued`. Publishes `released`. */
  release(id: string): Promise<TaskWriteOutcome>;
  /**
   * Change a never-started filing's settings. Declines `started` / `terminal`; `unchanged` when
   * nothing differs. Publishes `held`, `released`, or `settings_changed`.
   *
   * @throws {TaskFilingRefusedError} for dependencies a filing couldn't name.
   */
  patchSettings(id: string, patch: TaskSettingsPatch): Promise<TaskWriteOutcome>;
  /**
   * Retry a `failed` or `cancelled` task, or an open one nothing works on, back to `queued`. Keeps
   * its id, steers, output, items window and spend; a failure's `error` becomes `feedback`. Counted
   * in `retryLedger`. Declines `disallowed`, `settling`, `dependency-ended`, `retry-budget`.
   * Optional; a board without it refuses retries.
   */
  retry?(id: string): Promise<TaskWriteOutcome>;
  /**
   * Keep `steer` on the row (`Task.steers`) for every later attempt; changes nothing else. A row
   * waiting on work it filed (its `children` hold) is queued for the steer instead, owing a turn.
   * Declines `terminal` and `steer-limit`; `unchanged` for a `key` already kept. Optional.
   */
  steer?(id: string, steer: SteerInput): Promise<TaskWriteOutcome>;
  /**
   * Mark each steer no request of the claim's attempt has taken as taken by `requestId` in read
   * `takenIn` (read back with `steersTakenIn`). Fenced like {@link linkRun}. A recorded take
   * names the steers this write took; a concurrent or replayed read under the same name names
   * none. No `task-change`. Optional.
   */
  takeSteers?(
    id: string,
    options: { claim: TaskClaimTicket; takenIn: string; requestId: string }
  ): Promise<TaskWriteOutcome & { readonly taken?: readonly string[] }>;
  /**
   * Cancel the task (terminal). `options.ifAllowed` is forced on, so a settled task returns
   * `declined` / `terminal`.
   */
  cancel(id: string, reason?: string, options?: CancelOptions): Promise<TaskWriteOutcome>;
  /**
   * Remove a row stored under a status this board doesn't know, with its holds and wait slot. Every
   * status, claim, settings and hold write refuses such a row `unknown-status`, and no claim takes
   * it. No ending, notice, cascade or `task-change` follows, and tasks that name it as a dependency
   * or parent stay as they are. Declines `disallowed` for a row whose status the board knows:
   * cancel that one. Optional.
   */
  discard?(id: string): Promise<TaskWriteOutcome>;
  /**
   * Push the lease out to `leaseUntil`. Writes only that field; no `task-change`. A renewal that
   * commits after the lease ran out declines `lost-claim`, unless
   * {@link TaskTransitionOptions.adoptLapsedLease}. Throws on a non-finite `leaseUntil` or a missing
   * ticket.
   *
   * If you implement this, your `claim()` must also take back expired rows (fenced on the
   * attempt, settling a row whose abandonment allowance is spent), and every ticket-fenced write
   * must refuse a lapsed claimant, or nothing is ever recovered.
   */
  renewLease(
    id: string,
    leaseUntil: number,
    options: TaskTransitionOptions & { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome>;
  /**
   * Report a running task's progress: a one-line `statusNote`, and `output`, a checkpoint that is
   * the task's output from then on (`Task.checkpointed`). Fenced like {@link linkRun}. Publishes
   * `progress_reported`. Optional.
   */
  reportProgress?(
    id: string,
    progress: TaskProgress,
    options: { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome>;
  /**
   * Record a request's spend: its live part while it runs, or its settled total at the end (read
   * with `taskSpendView`). Fenced by the row's identity only, since a failed attempt's tokens count
   * too. No `task-change`. Optional.
   */
  recordSpend?(
    id: string,
    write: TaskSpendWrite,
    options: { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome>;
  /**
   * Record which run is working this task; a dispatching board calls it on every attempt. Writes only
   * `run`, which the next claim clears, and publishes `run_linked`. Fenced like {@link renewLease},
   * but `adoptLapsedLease` is ignored: renew first, then link. Throws on a missing ticket.
   */
  linkRun(
    id: string,
    run: TaskRunLink,
    options: TaskTransitionOptions & { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome>;
  /**
   * Park a claimed task's turn on what keeps it open, or take a turn up again.
   *
   * - `on` set: the row keeps its claim and drops its lease. `suspended` and `children` leave it
   *   `waiting` on that hold; `steer` leaves it `queued` for the turn it owes. `options.answer` is
   *   kept as the output unless a checkpoint was reported.
   * - `null`: the row is `running` again, leased to `options.leaseUntil` (required). Taking up an
   *   owed turn advances the row's `turn`: update `claim.turn`, or later writes decline `lost-claim`.
   *
   * Fenced like {@link linkRun}, which doesn't stop two requests holding one ticket from both
   * taking the turn up: the caller runs a task's requests one at a time, as a task session does.
   * Publishes `parked` only when the status moves. Optional.
   */
  parkTurn?(
    id: string,
    on: TaskTurnPark | null,
    options: {
      claim: TaskClaimTicket;
      leaseUntil?: number;
      answer?: { output: unknown };
      /**
       * With a wait: the run's stop for a person, mirrored as a suspension hold. Refused
       * `open-question` while an own hold is open.
       */
      hold?: SuspensionHold;
      /** With `null`: the run's own resume, which closes the mirror. */
      resume?: boolean;
      /**
       * With `"steer"`: mark the owed turn (`turnOwed`) so the claim can take it. With `null` and no
       * `leaseUntil`: a stopped request gives back the owed turn it took.
       */
      owesTurn?: boolean;
      /** A stopped request: untake the steers it took on this attempt, for the next turn. */
      untakeSteersOf?: string;
      /** With `"suspended"` and no `hold`: the request whose stop it is, kept on the board's hold. */
      requestId?: string;
    }
  ): Promise<TaskWriteOutcome>;
  /**
   * Ask questions midway: open own holds, drop the lease and end the turn unsettled, in one write.
   * The row is `waiting` until every question is answered (or a host deadline passes), then `queued`
   * for a turn on the same attempt. Fenced like {@link linkRun}; declines `open-question` while a
   * stop for a person holds the row, and `steer-limit`. Publishes `asked`. Optional.
   */
  ask?(
    id: string,
    asks: readonly QuestionInit[],
    options: { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome & { readonly questions?: readonly string[] }>;
  /**
   * Wait on something outside the board: one external hold, through the same write as {@link ask}. A
   * steer that answers it releases it and owes a turn. The filer isn't told and the Inbox doesn't
   * list it. Publishes `asked`. Optional.
   */
  awaitExternal?(
    id: string,
    wait: ExternalWait,
    options: { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome & { readonly questions?: readonly string[] }>;
  /**
   * Answer a question or confirm, kept as a steer carrying the hold's id. The last open hold's answer
   * lets work go on. The same words from the same sender are `unchanged`; declines `answered`,
   * `terminal`, `no-such-question`. Doesn't check who may answer. Publishes `answered`. Optional.
   */
  answer?(id: string, answer: QuestionAnswer): Promise<TaskWriteOutcome>;
  /**
   * Close every question past its host-set due time with a "no answer came" steer. Returns the ids
   * of rows written.
   */
  payHoldDeadlines?(): Promise<string[]>;
  /**
   * Reset stale leases back to `queued`; returns the count and emits `resumed` per reset. `claim`
   * recovers abandoned rows itself. Resets here don't count against `DEFAULT_MAX_ABANDONMENTS`, so a
   * sweeper built on this opts out of bounded recovery.
   */
  reclaim(now?: number): Promise<number>;

  // Of the next five only `setAssignee` refuses anything; the others write to terminal tasks too.
  /**
   * Set the task's assignee. Declines on a terminal task, and on a dispatching board on a `running`
   * one (`immutable-assignee`), whose child session is keyed by the old assignee.
   */
  setAssignee(id: string, assignee: string): Promise<TaskWriteOutcome>;
  setPriority(id: string, priority: number): Promise<TaskWriteOutcome>;
  addLabel(id: string, label: string): Promise<TaskWriteOutcome>;
  removeLabel(id: string, label: string): Promise<TaskWriteOutcome>;
  patchMetadata(id: string, patch: Record<string, unknown>): Promise<TaskWriteOutcome>;
  /**
   * Clear the row's resume-owed marker, and the stop mirror a cancelled row kept to pay it.
   * Optional; a ref without it cannot host a wait.
   */
  clearResumeOwed?(id: string): Promise<TaskWriteOutcome>;
  /**
   * Mark an open waited-on row as owing its cancel, when the waiting call's cancel failed. The
   * row's next ending clears it. Optional.
   */
  markCancelOwed?(id: string): Promise<TaskWriteOutcome>;
  /**
   * Take the row's wait slot in one conditional write. A lapsed slot, or a live one this request
   * holds, is taken over; the same gate replayed is `unchanged`. Declines `terminal`, and
   * `disallowed` while another request holds it. Optional.
   */
  markWait?(id: string, slot: TaskWaitSlot): Promise<TaskWriteOutcome>;
  /**
   * At a wait's deadline, lapse the slot `gateId` holds for `requestId`; loses to an ending
   * already written (`terminal`). A later ending is held for that request until {@link releaseWait}.
   */
  lapseWait?(id: string, gateId: string, requestId: string): Promise<TaskWriteOutcome>;
  /**
   * Release a lapsed slot. If the request read the row, a held ending counts as delivered;
   * otherwise the filer's notice owes it.
   */
  releaseWait?(id: string, release: { readonly requestId: string; readonly read: boolean }): Promise<TaskWriteOutcome>;
  /**
   * The filer's wait found the row ended: drop the notice that answer delivered. `unchanged` when
   * none is owed or it is taken ({@link takeNotice}). Optional.
   */
  dropNoticeReadByWait?(id: string): Promise<TaskWriteOutcome>;
  /**
   * Take a notice the row owes for the `onTaskSettled` request `take.by`, in one conditional write.
   * Optional.
   */
  takeNotice?(
    id: string,
    notice: { readonly attempt: number; readonly ending: TaskNoticeEnding },
    take: { readonly by: string; readonly replacing?: string }
  ): Promise<TaskWriteOutcome>;
  /** Pay every cascade owed past its due time, such as one a crash left. */
  payOwedCascades?(): Promise<number>;

  /**
   * Bring one row up to its committed state (a durable board reads the request's first snapshot).
   * Writes nothing. Optional.
   */
  refresh?(id: string): Promise<void>;

  /**
   * Read the named rows this board hasn't read, so {@link get} and {@link list} answer them. Absent on
   * a board in memory, which holds every row.
   */
  load?(ids: readonly string[]): Promise<void>;
  /**
   * Read the tasks `id`'s ending cancelled, at every level (`Task.causedBy`), as {@link load} does.
   * Absent in memory.
   */
  loadCancelledBy?(id: string): Promise<void>;
  /**
   * Read the rows that ran in session `sessionId`, finished ones included, as {@link load} does.
   * Absent in memory.
   */
  loadRanIn?(sessionId: string): Promise<void>;
  /** Read the follow-ups of task `id`, finished ones included, as {@link load} does. Absent in memory. */
  loadFollowUpsOf?(id: string): Promise<void>;
  /**
   * Read the rows whose ids start with `prefix`, finished ones included, as {@link load} does.
   * Absent in memory.
   */
  loadIdsStartingWith?(prefix: string): Promise<void>;

  // query
  /** A row this board has read (on a durable board: in play, or read by id or page). */
  get(id: string): TaskHandle<TInput, TOutput> | undefined;
  /** The row as stored now, where {@link get} reads the request's snapshot. Optional. */
  getCommitted?(id: string): Promise<TaskHandle<TInput, TOutput> | undefined>;
  /**
   * The tasks a request reads. In memory, every task; on a durable board, the tasks in play (open, or
   * finished and still owing its filer) and any row this request read by id or page. Read a durable
   * board's history with {@link listPage}.
   */
  list(filter?: TaskFilter): TaskHandle<TInput, TOutput>[];
  /**
   * One page of a durable board's finished tasks, newest first. `next` is set while more may remain;
   * the filter runs on the page read, so a page can be short or empty while it is set. Absent on a
   * board in memory.
   */
  listPage?(filter: TaskFilter | undefined, page: TaskPageQuery): Promise<TaskPage<TInput, TOutput>>;
  /**
   * The tasks under `id`, at every level, including those filed on other boards. Without it a tree
   * is read on this board alone.
   */
  listUnder?(id: string): Promise<Task[]>;
  count(filter?: TaskFilter): number;
}
