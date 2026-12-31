/**
 * `TaskCollectionRef`: one API over both backings (atomic state or resource). Patterns and
 * claim orders use it and never reach for the storage directly.
 */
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
 * How a cancel was made, as `Task.cancelledVia` records it:
 * `"tool"`, a model's `updateTask` inside its filer's turn; `"action"`, a
 * public `updateTask_<board>` action, a screen's or an app's.
 */
export type TaskCancelSource = "tool" | "action";

/** {@link TaskCollectionRef.cancel}'s options: the guards, and how the cancel was made. */
export type CancelOptions = TaskTransitionOptions & {
  /**
   * Written on the row as `cancelledVia`. Set by the `updateTask` block from
   * how it was built (a tool, or an action), never from input.
   */
  readonly via?: TaskCancelSource;
  /**
   * The cancel is a confirm's No: it lands only while this hold is open, decided on the
   * committed row in the cancel's own write. Declines `answered` once the hold has an answer,
   * and `no-such-question` for an id that isn't a question or confirm on the row.
   */
  readonly whileHoldOpen?: string;
};

/**
 * What a turn parks its task on at its request's end, with no lease: its own request's stop
 * (`suspended`, waiting on the stop's hold), work it filed (`children`, waiting on the children
 * hold), or a steer's turn on its way (`steer`, queued for the turn it owes).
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
 * Why a write was refused. Resolved in a fixed precedence order — `immutable-assignee` →
 * `terminal` → `not-my-task` → `disallowed` → `lost-claim` — so a decline where two hold
 * always reports the same one.
 *
 * - `immutable-assignee`: on a dispatching board, a `running` task's dispatch is keyed by
 *   its assignee. A task that hasn't started (queued, or waiting on its filer's release) can change hands.
 * - `terminal`: the task is already `done` / `failed` / `cancelled`.
 * - `not-my-task`: the `claim` names another board, task, or a task since recreated under the id.
 * - `disallowed`: the state machine rejects the move from a non-terminal status.
 * - `lost-claim`: the `claim` names this task but no longer owns it (reclaimed, re-queued, or
 *   its lease ran out while `running`).
 *
 * `not-my-task` sits above `disallowed` because a decline aborts the atomic write before it is
 * attempted, so the arms read whatever basis the caller resolved. `not-my-task` reads no mutable
 * state and terminality is absorbing, so both are safe on a stale basis; `disallowed` compares
 * two statuses and is not, so it goes after them.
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
   * An edit of a filing's start or attempts settings on a task that has started (a retry's return
   * to `queued` does not reopen them). A started task takes a cancel.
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
   * The row is held (`Task.holds`): a settlement, lease renewal or a turn's mirror of its stop is
   * refused while a hold is open. A held row settles only by cancel and starts no turn.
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
 * What a write actually did, produced inside the same atomic write that made the decision, so
 * it cannot race the write it describes.
 *
 * - `recorded`: a task field changed. Every lifecycle verb also emits a `task-change` item,
 *   except `renewLease` (a renewal is not a lifecycle change; read `leaseUntil`).
 * - `unchanged`: the desired state already held; nothing written, no `task-change`. On the
 *   resource backing a `resource_change` may still fire.
 * - `declined`: refused, with why and the status observed inside the write. A value, never thrown.
 *
 * Discarding the return value is supported: the substrate's own containment write-backs do.
 */
export type TaskWriteOutcome =
  | {
      outcome: "recorded";
      /**
       * What a wrapping ref adds about a follow-on that didn't happen (a steer kept, but no turn
       * could start for it).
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

/** Options for `claim` — let the claim order narrow eligibility and tweak ordering. */
export interface ClaimOptions {
  /**
   * Narrows the substrate's claimable candidates; it does not replace them. Default: no narrowing.
   *
   * Candidates include a `running` row whose lease ran out (a dead worker), so never assert
   * on status here:
   *
   * ```ts
   * // WRONG: silently opts out of abandoned-job recovery.
   * eligibility: (t) => t.status === "queued" && t.assignee === "researcher"
   * // Right:
   * eligibility: (t) => t.assignee === "researcher"
   * ```
   *
   * `rows` is the board as the claim write reads it, so a cross-row predicate is decided on the
   * same state as the claim.
   */
  eligibility?: (task: Task, rows: readonly Task[]) => boolean;
  /** Sort comparator over candidates. Default: ascending `createdAt`. */
  order?: (a: Task, b: Task) => number;
  /**
   * How long the claimant may be gone before its work is handed to someone else (`leaseUntil`);
   * default two minutes. A driven worker renews it, so this is the recovery-latency knob. A row
   * claimed by hand gets no renewal. Throws below one second, above ~74 days, or non-finite (the
   * renewal cadence derived from it would storm or overflow a timer).
   */
  leaseDurationMs?: number;
}

/**
 * Opt-in guards for worker-callable lifecycle write-backs, evaluated inside the transition's
 * atomic write. A rejected write is skipped and never throws, returning `declined` with the
 * `reason`, so a late worker cannot abandon its siblings by losing a race. Everything else (a
 * missing task, a store failure, CAS exhaustion) still throws. Omit the options and an illegal
 * transition throws.
 */
export interface TaskTransitionOptions {
  /**
   * Record only if the state machine accepts the move. Also declines an already-terminal task:
   * same-status is legal, so without that arm a repeat `cancelled → cancelled` would clobber the
   * recorded reason and timestamp.
   */
  ifAllowed?: boolean;
  /**
   * Record only if the caller still owns the task. The ticket (`ticketForClaim`) names board,
   * task, attempt and `createdAt`:
   *
   * - declines `not-my-task` for another board, task, or a recreated task;
   * - declines `lost-claim` unless `attempts` matches *and* the task is still `running`.
   *   `reclaim()` returns a task to `queued` without advancing `attempts`, so the status half
   *   is what stops a displaced worker settling work a coordinator held.
   *
   * Omit it for a coordinator writing to a board it never claimed from.
   */
  claim?: TaskClaimTicket;
  /**
   * Decline a `complete` (`untaken-steers`) while the task holds a steer no request of its attempt
   * took. Pass it only where something then owes the steer a turn.
   */
  refuseUntakenSteers?: boolean;
  /**
   * Let a renewal take back a row whose lease lapsed while the claim it names stayed intact (same
   * `attempts`, `createdAt`, still `running`): a child session that waited in the host's queue
   * past the lease. Every other guard still runs in the write, so winning it is the takeover.
   *
   * Opt-in because the substrate cannot tell this claimant from a stalled worker whose timer
   * finally fired; only the caller knows it has not started yet. Honoured only on a renewal;
   * `complete` and `fail` on a lapsed row still decline `lost-claim`.
   */
  adoptLapsedLease?: boolean;
  /**
   * Record this write on the task so the caller can learn afterwards whether it committed, even
   * if the call throws (the durable write commits, then the announcement rejects). Mint with
   * `beginTaskWrite(tasks.get(id))` before, read with `didWriteLand(tasks.get(id), write)` after:
   * landed, did not land, or cannot tell. Only the methods taking this options object mint
   * receipts. A hand-written ref keeps no provenance, which reads as "cannot tell".
   */
  write?: TaskWriteToken;
  /**
   * A cancel made through a model's `updateTask` tool; set by the task tools from how the block
   * was built, never from input. When the running session is the row's filer, the tool result is
   * how it hears the cancel, so it owes no notice.
   */
  viaTool?: boolean;
  /**
   * @internal Refuse the write `held` while the row has `"any"` open hold (a lease renewal) or an
   * open `"task"` hold (the claim gate's mirror of its run's stop). Set by the backings' own verbs.
   */
  refuseWithOpenHold?: "any" | "task";
  /**
   * @internal Refuse the write `lost-claim` unless the row is `running`: a write only the turn
   * holding the lease makes (a renewal, a run link, a progress report, a midway ask), which must
   * never take a waiting or queued row back to running. Set by the backings' own verbs.
   */
  whileRunning?: boolean;
}

/** `fail`'s options: the transition guards, plus whether the failure may be retried. */
export interface FailOptions extends TaskTransitionOptions {
  /**
   * Settle `failed` despite attempts left: a failure no retry can change (a run refused before it
   * started). Every guard still runs, so a stale holder's `noRetry` is declined like any other.
   */
  noRetry?: boolean;
}

/**
 * `Task` plus a live accessor for the items its worker emitted while holding the claim, so
 * aggregators can read a worker's messages, sources and tool calls, not only `output`.
 *
 * Data fields are a snapshot taken when `list` / `get` returned; re-`get` to refresh. `items()`
 * re-reads the item log on every call (so a synthesizer sees emissions that landed late), is
 * sync and throw-free, and returns `[]` before the first claim. The window runs from the first
 * claim to the terminal event, across retries, and excludes the board's own items
 * (`task-change`, `task-board-meta`, `task-board-recorder-failure`).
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
 * `onChange`. Queries are synchronous reads of the latest committed view (on the resource
 * backing, a mirror of live resource refs hydrated at construction).
 *
 * `taskBoard({ collection })` accepts a caller-supplied ref. If you implement one, every
 * worker-callable transition (`complete`, `fail`, `cancel`) must honour `TaskTransitionOptions`
 * inside its atomic write; the type system cannot enforce it. The substrate contains a
 * write-back throw it can attribute to a decline, but an unguarded ref still commits a late
 * worker's result over the holder's: the options keep outcomes true.
 */
export interface TaskCollectionRef<TInput = unknown, TOutput = unknown> {
  /** Stable identifier — matches `data.collectionId` on emitted `task-change` items. */
  collectionId: string;

  /**
   * The session whose board this ref reads, on a session-scoped ledger (the running one, or the
   * one `ctx.fns.<name>.at` named); absent elsewhere. A board's dispatch carries it.
   */
  readonly session?: string;

  /**
   * The clock this collection stamps and judges leases against. Anything asking "has this lease
   * run out" must use it, not `Date.now()`, or an injected clock (tests) makes live and abandoned
   * tasks disagree. Implement as `() => Date.now()` unless you have a reason.
   */
  readonly now: () => number;

  /**
   * The cumulative retry budget this ref enforces, or `null` when none is (an opt-out, or a backing
   * that counts without enforcing). Exposed here because a board handed a collection it did not
   * build cannot know its caps.
   */
  readonly maxTotalRetries: number | null;

  // creation
  createTask(task: TaskInit<TInput>): Promise<Task<TInput, TOutput>>;
  createTasks(tasks: TaskInit<TInput>[]): Promise<Task<TInput, TOutput>[]>;

  // lifecycle
  claim(workerId: string, options?: ClaimOptions): Promise<Task<TInput, TOutput> | null>;
  /**
   * Mark the task completed with `output`. Throws on an illegal transition unless `options` make it
   * advisory (see `TaskTransitionOptions`).
   */
  complete(
    id: string,
    output: TOutput,
    options?: TaskTransitionOptions
  ): Promise<TaskWriteOutcome>;
  /**
   * Mark the task failed. Throws on an illegal transition unless `options` make it advisory.
   *
   * - With `maxAttempts` budget left: soft fail. Back to `queued`, error on `feedback`, the next
   *   claim starts a fresh attempt; emits `kind: "retried"`.
   * - Otherwise (or with `options.noRetry`): terminal `failed`, error on `task.error`.
   */
  fail(
    id: string,
    error: string,
    options?: FailOptions
  ): Promise<TaskWriteOutcome>;
  /**
   * Hold a task that hasn't started (`queued → waiting`, on a board `release` hold) until {@link release}: {@link patchSettings}
   * with `held: true`. Declines `started` / `terminal`; `unchanged` if already held.
   */
  hold(id: string): Promise<TaskWriteOutcome>;
  /**
   * Release a held task (`waiting → queued`, its `release` hold closed): {@link patchSettings} with `held: false`. Publishes
   * `released`; `unchanged` if not held.
   */
  release(id: string): Promise<TaskWriteOutcome>;
  /**
   * Change a never-started filing's `held`, `deps` (replaced whole) or `maxAttempts`: the one guard
   * every filing edit goes through. Declines `started` / `terminal`; a dependency refusal throws
   * `TaskFilingRefusedError`. Publishes `held`, `released`, or `settings_changed`.
   */
  patchSettings(id: string, patch: TaskSettingsPatch): Promise<TaskWriteOutcome>;
  /**
   * Retry a `failed` or `cancelled` task back to `queued`, keeping its id, steers, output, items
   * window and spend; a failure's `error` becomes `feedback`. Counted in `retryLedger`; not an
   * ending. Declines `disallowed` (not ended, or completed), `settling`, `dependency-ended`,
   * `retry-budget`. Optional; a board without it refuses retries.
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
   * Cancel the task (terminal). Advisory by construction: `options.ifAllowed` is forced on, so an
   * already-settled task returns `declined` / `terminal`. `options.claim` is honoured.
   */
  cancel(id: string, reason?: string, options?: CancelOptions): Promise<TaskWriteOutcome>;
  /**
   * Remove a row stored under a status this board doesn't know (a word from before a rename),
   * and with it the holds and wait slot kept on it. Every status, claim, settings and hold write
   * refuses such a row `unknown-status` and no claim takes it, so this is how it leaves the board.
   * Nothing reads its other fields: no ending is recorded, no notice or cascade is owed (open tasks
   * that name it as a dependency or parent stay as they are), no `task-change` is published.
   * Declines `disallowed` for a row whose status the board knows: that one is cancelled, never
   * discarded. Optional.
   */
  discard?(id: string): Promise<TaskWriteOutcome>;
  /**
   * Push the lease out to `leaseUntil`: the holder saying "still here", so a lapsed lease means
   * the holder is gone and `claim` can hand the row out again. Writes only that field; no
   * `task-change`.
   *
   * `options.claim` is required, and the usual guards run, so a renewal that commits after the
   * lease it extended declines `lost-claim` instead of installing a deadline on a row someone else
   * holds ({@link TaskTransitionOptions.adoptLapsedLease} is the one opt-out). Throws on a
   * non-finite `leaseUntil` or missing ticket.
   *
   * Implementing this yourself: your `claim()` must also take back expired rows (fenced on the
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
   * Record a request's spend: its live part while it runs, or what an ending handed on,
   * settled, in one write (read with `taskSpendView`). Fenced by the row's identity only: a
   * terminal row or lost claim still takes it, since a failed attempt's tokens count. No
   * `task-change`. Optional.
   */
  recordSpend?(
    id: string,
    write: TaskSpendWrite,
    options: { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome>;
  /**
   * Record which run is working this task: the claim gate calls it in the run's own session before
   * the worker's first step, on every dispatched attempt. Writes only `run`, publishing
   * `run_linked`. Fenced like {@link renewLease} (`adoptLapsedLease` ignored: renew first, then
   * link). Only the next claim clears it. Throws on a missing ticket. A dispatching board calls it
   * every attempt, so a hand-written ref must implement it.
   */
  linkRun(
    id: string,
    run: TaskRunLink,
    options: TaskTransitionOptions & { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome>;
  /**
   * Park a claimed task's turn on what keeps it open, or take a turn up again (the claim gate, at
   * a request's end and the next admission).
   *
   * - `on` set: the row keeps its claim and drops its lease; `suspended` and `children` leave it
   *   `waiting` on that hold (a stop for a person on its mirror), `steer` leaves it `queued` for
   *   the turn it owes. `options.answer` is kept as the output unless a checkpoint was reported.
   * - `null`: the row runs again (`running`), with its lease set to `options.leaseUntil`
   *   (required); the board holds a turn takes up come off.
   *
   * Fenced like {@link linkRun}. Two requests never clear one row at once because a task session
   * runs its notices one at a time, not because of this write. A write that moves the status
   * publishes `parked`; one that keeps it publishes nothing, as a renewal. Optional.
   */
  parkTurn?(
    id: string,
    on: TaskTurnPark | null,
    options: {
      claim: TaskClaimTicket;
      leaseUntil?: number;
      answer?: { output: unknown };
      /**
       * With a wait: the run's stop for a person, mirrored as a suspension hold. Refused `held`
       * while an own hold is open.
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
   * The row is `waiting` until every question is answered (or a host deadline passes), then
   * `queued` for a turn on the same attempt (`turnOwed`). Fenced like {@link linkRun}; declines
   * `held` while a stop for a person holds the row, and `steer-limit`. Publishes `asked`. Optional.
   */
  ask?(
    id: string,
    asks: readonly QuestionInit[],
    options: { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome & { readonly questions?: readonly string[] }>;
  /**
   * Wait on something outside the board: one external hold (`actor: "system"`) through the same
   * write as {@link ask}. A steer that answers it releases it and owes a turn. Never midway: the
   * filer isn't told and the Inbox doesn't list it. Publishes `asked`. Optional.
   */
  awaitExternal?(
    id: string,
    wait: ExternalWait,
    options: { claim: TaskClaimTicket }
  ): Promise<TaskWriteOutcome & { readonly questions?: readonly string[] }>;
  /**
   * Answer a question or confirm: kept as a steer carrying the hold's id. The last open hold's
   * answer lets work go on in the same write. The same words from the same sender are `unchanged`;
   * declines `answered`, `terminal`, `no-such-question`. Who may answer is the caller's rule.
   * Publishes `answered`. Optional.
   */
  answer?(id: string, answer: QuestionAnswer): Promise<TaskWriteOutcome>;
  /**
   * A touch of the board: close every question past its host-set due time with the board's "no
   * answer came" steer. Returns the ids of rows written.
   */
  payHoldDeadlines?(): Promise<string[]>;
  /**
   * Reset stale leases back to `queued`; returns the count and emits `resumed` per reset. Not the
   * recovery path (`claim` recovers abandoned rows itself). Deliberately unbounded: it does not
   * count against `DEFAULT_MAX_ABANDONMENTS`, because a caller invoking it by hand is present to
   * make that judgment. A sweeper built on it opts out of bounded recovery.
   */
  reclaim(now?: number): Promise<number>;

  // mutation: all five report a {@link TaskWriteOutcome}. Only `setAssignee` refuses anything; the
  // other four write to terminal tasks too (labelling a finished task is a real use).
  /**
   * Set the task's assignee. Declines on a terminal task, and on a dispatching board on an
   * `running` one (`immutable-assignee`): the running attempt's child session is keyed by the
   * old assignee, so a change would address a session nothing wakes.
   */
  setAssignee(id: string, assignee: string): Promise<TaskWriteOutcome>;
  setPriority(id: string, priority: number): Promise<TaskWriteOutcome>;
  addLabel(id: string, label: string): Promise<TaskWriteOutcome>;
  removeLabel(id: string, label: string): Promise<TaskWriteOutcome>;
  patchMetadata(id: string, patch: Record<string, unknown>): Promise<TaskWriteOutcome>;
  /**
   * Clear the row's resume-owed marker once its waiting turn has its answer, and the stop mirror a
   * cancelled row kept to pay it. Optional; a ref without it cannot host a wait.
   */
  clearResumeOwed?(id: string): Promise<TaskWriteOutcome>;
  /**
   * Mark an open waited-on row as owing its cancel: the wait is over and the waiting call's cancel
   * failed. The row's next ending clears it. Optional.
   */
  markCancelOwed?(id: string): Promise<TaskWriteOutcome>;
  /**
   * Take the row's wait slot in one conditional write, so of two requests that read it free one
   * wins. A lapsed slot, or a live one this request holds, is taken over; the same gate replayed
   * is `unchanged`. Declines `terminal`, and `disallowed` while another request holds it. Optional.
   */
  markWait?(id: string, slot: TaskWaitSlot): Promise<TaskWriteOutcome>;
  /**
   * At a wait's deadline, lapse the slot `gateId` holds for `requestId`; loses to an ending
   * already written (`terminal`). A later ending is held for that request until {@link releaseWait}.
   */
  lapseWait?(id: string, gateId: string, requestId: string): Promise<TaskWriteOutcome>;
  /**
   * Release a lapsed slot: if the request read the row, a held ending is delivered; otherwise it is
   * owed to the filer's notice.
   */
  releaseWait?(id: string, release: { readonly requestId: string; readonly read: boolean }): Promise<TaskWriteOutcome>;
  /**
   * The filer's wait found the row ended: drop the notice that answer delivered. `unchanged` when
   * none is owed or it is taken ({@link takeNotice}). Optional.
   */
  dropNoticeReadByWait?(id: string): Promise<TaskWriteOutcome>;
  /**
   * Take a notice the row owes for the `onTaskSettled` request `take.by`, in one conditional write,
   * so a wait's drop and a take never both go through. Optional.
   */
  takeNotice?(
    id: string,
    notice: { readonly attempt: number; readonly ending: TaskNoticeEnding },
    take: { readonly by: string; readonly replacing?: string }
  ): Promise<TaskWriteOutcome>;
  /** A touch of the board: pay every cascade owed past its due time, so one a crash left is paid. */
  payOwedCascades?(): Promise<number>;

  /**
   * Bring one row up to its committed state (a durable board reads the request's first snapshot).
   * Writes nothing. Optional.
   */
  refresh?(id: string): Promise<void>;

  /**
   * Read the rows named that this board hasn't read, by id, so {@link get} and {@link list}
   * answer them. A durable board reads only the tasks in play until asked; a board in memory
   * already holds every row and has no `load`.
   */
  load?(ids: readonly string[]): Promise<void>;
  /**
   * Read the tasks `id`'s ending cancelled, at every level (`Task.causedBy`), so {@link list}
   * answers them for the notice that names them. Absent on a board in memory.
   */
  loadCancelledBy?(id: string): Promise<void>;
  /**
   * Read the rows that ran in session `sessionId`, finished ones included, so {@link get} and
   * {@link list} answer them. Absent on a board in memory.
   */
  loadRanIn?(sessionId: string): Promise<void>;
  /**
   * Read the follow-ups of task `id` (the tasks whose `followUpOf` is `id`), finished ones
   * included, so {@link get} and {@link list} answer them. One index read. Absent on a board in
   * memory.
   */
  loadFollowUpsOf?(id: string): Promise<void>;
  /**
   * Read the rows whose ids start with `prefix`, finished ones included: for a caller that mints
   * the ids of a group of tasks under one prefix. One prefix read, never the whole board. Absent
   * on a board in memory.
   */
  loadIdsStartingWith?(prefix: string): Promise<void>;

  // query
  /** A row this board has read (on a durable board: in play, or read by id or page). */
  get(id: string): TaskHandle<TInput, TOutput> | undefined;
  /**
   * The row as stored now, where {@link get} reads the request's snapshot; on a durable board, a
   * row it hasn't read is read by id. Optional.
   */
  getCommitted?(id: string): Promise<TaskHandle<TInput, TOutput> | undefined>;
  /**
   * The tasks a request reads. On a board in memory, every task; on a durable board, the tasks in
   * play (open, or finished and still owing its filer: `./phase`) and any row this request read
   * by id or page. A durable board's history is read a page at a time ({@link listPage}), a
   * finished task by id ({@link load}, {@link getCommitted}).
   */
  list(filter?: TaskFilter): TaskHandle<TInput, TOutput>[];
  /**
   * One page of a durable board's finished tasks, newest first, matching `filter`: at most
   * `page.limit` (default {@link DEFAULT_TASK_PAGE}, at most {@link MAX_TASK_PAGE}) read past
   * `page.cursor`. `next` is set while more may remain. A page can be short, even empty, while
   * `next` is set: the filter runs on the page read. Absent on a board in memory, whose
   * {@link list} already holds every task.
   */
  listPage?(filter: TaskFilter | undefined, page: TaskPageQuery): Promise<TaskPage<TInput, TOutput>>;
  /**
   * The tasks under `id`, at every level, where they may sit on other boards: a board kept per
   * session reads the boards its tasks' sessions filed on, one `parent` index read a level.
   * Optional: without it a tree is read on this board alone.
   */
  listUnder?(id: string): Promise<Task[]>;
  count(filter?: TaskFilter): number;
}
