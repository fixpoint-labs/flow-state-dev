/**
 * Collection caps: the two bounds a collection enforces on insertion, the cumulative retry
 * budget, and the typed breach.
 *
 * - `maxEnqueuedTasks`: tasks added while others wait in `pending`, checked at creation against
 *   the resulting `pending` count, so a draining task frees a slot. Bounds one fan-out burst.
 * - `maxTotalTasks`: the ledger's lifetime size, terminal tasks included. Never refunded, so it
 *   catches a drain-then-re-enqueue runaway.
 * - `maxTotalRetries`: how many times the collection may put a FAILED task back in the queue,
 *   enforced inside `fail()`'s atomic write; at the bound the task settles `errored`. `unblock`
 *   and `reclaim` also re-pend a task but are uncapped and spend no budget, so `pending` can
 *   transiently exceed `maxEnqueuedTasks`.
 *
 * Caps belong to the collection, applied where it is constructed; a board handed a collection it
 * did not build applies none.
 *
 * ## Lifetime (the canonical statement; cite this, don't restate it)
 *
 * No cap is a stored counter: each is derived from the ledger at check time (map size, `pending`
 * count, and the sum of each task's `retryLedger` grants, written at authorization; not
 * `attempts`, which also moves for re-claims). So the caps persist exactly as far as the ledger:
 *
 * - **On the request** (`backing: "state"`, no `state`): ends with the request.
 * - **On a sequencer's state, resumed from a checkpoint**: the sequencer restores its whole
 *   accumulator, so the counts come back with the ledger. Only a sequencer checkpoints: a board
 *   on a generator's own state (any `StateRef` is accepted) starts over.
 * - **Resource-backed**: no cap is enforced. `maxInstances` is a capacity limit over live
 *   instances, not a lifetime ceiling, and `createTasks` there is not atomic. Retries are still
 *   counted (the count feeds the board's report), but enforcement needs a CAS across instances,
 *   so `maxTotalRetries` is a compile error on `ResourceBackingSpec` and the ref reports
 *   `maxTotalRetries: null`.
 *
 * Retry counting begins at upgrade: an older task carries no grant count and reads as zero. No
 * backfill from `attempts`, which would count non-retries. The only exposed case, a sequencer
 * board resumed across a deploy, overshoots by at most one budget, once. We promise neither that
 * counts survive a resume nor that they reset.
 *
 * ## Enforcement boundary
 *
 * The caps are closed over by one resolved `TaskCollectionRef`, and `getOrCreateTaskCollection`
 * never caches: a second ref built without these options enforces nothing. Every writer for a
 * bounded board must resolve through the board's `collectionFactory`/`capability`, or be handed
 * `board.caps`.
 */

/** Which bound a {@link TaskCapExceededError} reports. */
export type TaskCapKind = "total" | "enqueued";

/**
 * A task creation was refused because it would cross one of the collection's caps. Thrown after
 * the CAS write no-ops, so nothing is inserted.
 */
export class TaskCapExceededError extends Error {
  /** Which bound was crossed. */
  readonly cap: TaskCapKind;
  /** The configured limit for that bound. */
  readonly limit: number;
  /** The count the insertion would have produced. */
  readonly attempted: number;

  constructor(options: { cap: TaskCapKind; limit: number; attempted: number; collectionId: string }) {
    super(
      options.cap === "enqueued"
        ? `[tasks] collection "${options.collectionId}" allows at most ${options.limit} enqueued ` +
            `task(s) at creation time (this would make ${options.attempted} pending) — drain the ` +
            `board to free enqueue slots, then add more`
        : `[tasks] collection "${options.collectionId}" allows at most ${options.limit} task(s) ` +
            `in total (this would make ${options.attempted}) — the lifetime ceiling counts every ` +
            `task ever created, including completed ones, and is never refunded by draining`,
    );
    this.name = "TaskCapExceededError";
    this.cap = options.cap;
    this.limit = options.limit;
    this.attempted = options.attempted;
  }
}

/**
 * The collection's caps. A finite integer sets the bound; `null` means explicitly unbounded;
 * omission takes the construction point's default (so omission is not an off switch).
 */
export interface TaskCapOptions {
  /** Lifetime task count, terminal tasks included. `null` = unbounded. */
  maxTotalTasks?: number | null;
  /** Enqueued-at-creation `pending` count. `null` = unbounded. */
  maxEnqueuedTasks?: number | null;
  /**
   * Cumulative failure retries this collection may authorize, across every task. `null` =
   * unbounded.
   *
   * Only the defaulting surfaces (those that go through {@link resolveTaskCapDefaults}) turn an
   * omitted value into {@link DEFAULT_MAX_TOTAL_RETRIES}; a direct construction leaves it unbounded.
   *
   * - **`0` is legal**: run every task once, never retry. A first attempt is never refused.
   * - **Spent at authorization**, not execution: a re-pended task never re-claimed keeps its grant
   *   spent, so the bound can only under-spend.
   * - **Only failure retries count**, not `unblock` or `reclaim`.
   *
   * Enforced only on `backing: "state"`; the resource backing counts but reports `null`.
   */
  maxTotalRetries?: number | null;
}

/** Default lifetime ceiling applied where a board/library constructs a collection. */
const DEFAULT_MAX_TOTAL_TASKS = 500;

/** Default enqueue-burst ceiling applied where a board/library constructs a collection. */
const DEFAULT_MAX_ENQUEUED_TASKS = 100;

/**
 * Default cumulative retry budget. Invisible in normal operation (a 25-task board retrying each
 * task twice uses 50) and decisive on a storm. It will bind a large board on a bad day; raise it
 * with `maxTotalRetries`, or pass `null` to opt out.
 */
export const DEFAULT_MAX_TOTAL_RETRIES = 50;

function assertCapValue(label: string, name: string, value: number | null | undefined): void {
  if (value === undefined || value === null) return;
  if (!Number.isInteger(value) || value < 1) {
    throw new Error(
      `${label} ${name} must be a positive integer, or null for explicitly unbounded (got ${value})`,
    );
  }
}

/**
 * Validate the retry budget: nonnegative, unlike {@link assertCapValue}'s positive rule, because
 * `maxTotalRetries: 0` ("never retry") is coherent where `maxTotalTasks: 0` is not.
 */
function assertRetryBudgetValue(
  label: string,
  name: string,
  value: number | null | undefined
): void {
  if (value === undefined || value === null) return;
  if (!Number.isInteger(value) || value < 0) {
    throw new Error(
      `${label} ${name} must be a nonnegative integer (0 means "never retry"), or null for ` +
        `explicitly unbounded (got ${value})`,
    );
  }
}

/**
 * Reject a nonsensical cap configuration at construction: `NaN`/`Infinity`/`0`/negative/fractional,
 * and an enqueue bound above the lifetime ceiling, are refused rather than silently disabling the
 * guard.
 *
 * @param label Prefix identifying the construction site in the error message.
 */
export function validateTaskCaps(label: string, caps: TaskCapOptions): void {
  assertCapValue(label, "maxTotalTasks", caps.maxTotalTasks);
  assertCapValue(label, "maxEnqueuedTasks", caps.maxEnqueuedTasks);
  assertRetryBudgetValue(label, "maxTotalRetries", caps.maxTotalRetries);
  // No ordering rule involves the retry budget: it counts re-runs, not tasks.
  if (
    typeof caps.maxTotalTasks === "number" &&
    typeof caps.maxEnqueuedTasks === "number" &&
    caps.maxEnqueuedTasks > caps.maxTotalTasks
  ) {
    throw new Error(
      `${label} maxEnqueuedTasks (${caps.maxEnqueuedTasks}) must be <= maxTotalTasks ` +
        `(${caps.maxTotalTasks}) — an enqueue bound above the lifetime ceiling can never bind`,
    );
  }
}

/**
 * Apply the defaults to a caller's partial caps and validate the result: the one place the
 * defaults become a concrete configuration, so two sites cannot drift apart. `null` survives
 * (it is the explicit unbounded opt-out), so this never uses `?? DEFAULT`.
 *
 * @param label Prefix identifying the construction site in a validation error.
 * @param caps The caller's partial options; omitted axes take their default.
 */
export function resolveTaskCapDefaults(label: string, caps: TaskCapOptions): TaskCapOptions {
  // Validate what the caller supplied first, so the ordering rule never fires on a pairing this
  // function invented.
  validateTaskCaps(label, caps);

  const maxTotalTasks =
    caps.maxTotalTasks === undefined ? DEFAULT_MAX_TOTAL_TASKS : caps.maxTotalTasks;

  // An omitted enqueue bound is derived from the resolved total, so `{ maxTotalTasks: 50 }` is not
  // a contradiction. One-directional: lowering the burst to fit a ceiling is safe; raising a
  // ceiling the caller never touched is not, so an explicit burst above it still throws.
  const maxEnqueuedTasks =
    caps.maxEnqueuedTasks === undefined
      ? typeof maxTotalTasks === "number"
        ? Math.min(DEFAULT_MAX_ENQUEUED_TASKS, maxTotalTasks)
        : DEFAULT_MAX_ENQUEUED_TASKS
      : caps.maxEnqueuedTasks;

  const maxTotalRetries =
    caps.maxTotalRetries === undefined ? DEFAULT_MAX_TOTAL_RETRIES : caps.maxTotalRetries;

  const resolved: TaskCapOptions = { maxTotalTasks, maxEnqueuedTasks, maxTotalRetries };
  // Still catches an explicit enqueue bound above a defaulted total.
  validateTaskCaps(label, resolved);
  return resolved;
}

/**
 * The retry-budget opt-out for a surface whose tasks never retry (`eventActors`). `null`, not
 * omission: omission re-applies the finite default at every defaulting site, while `null`
 * survives them all.
 */
export const RETRY_BUDGET_NOT_APPLICABLE = null;
