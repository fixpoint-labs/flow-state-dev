/**
 * The advisory write-back seam: where a worker's result meets the store.
 *
 * Passing `{ ifAllowed, claim }` makes a late write-back decline instead of throw, which keeps one
 * worker's bad luck from abandoning every sibling on the board. But a custom store
 * (`taskBoard({ collection })`) that ignores the options still typechecks, throws on a late
 * result, and leaves the rest of the board `pending` forever. Certifying the store can't fix
 * that (a brand or arity probe checks only what the author declared), so containment lives here.
 *
 * ## The rule
 *
 * Snapshot the task, attempt the write with the caller's options unchanged, and on a **throw**
 * contain it only if a conforming store would have declined **before committing anything**:
 *
 * - **(a)** {@link transitionDeclineReason} already declined against the snapshot, or
 * - **(b)** a re-read shows a state this call could not have produced, and the predicate declines
 *   against it (not only terminal states: a reclaim re-pends mid-write too).
 *
 * **Rethrow everything else, unchanged**: a store failure on a task the worker still holds, and a
 * write that committed and then threw (the announcement runs after the commit). The snapshot is
 * taken before the write because, read afterwards, a committed write looks like someone else's
 * settlement.
 *
 * ## Limits
 *
 * It fires on a throw, so the guarantee is that the board survives a non-conforming store, not
 * that the store behaves. Attribution is not exact: an already-displaced snapshot plus an
 * unrelated outage is contained by (a), and a legacy write committed after another worker
 * advanced the attempt is contained by (b). The clauses are narrow because containing something
 * loud costs more than rethrowing something containable. Write provenance can't help: a
 * hand-written store keeps none.
 *
 * On a conforming store it costs one synchronous `get(id)` per write-back and changes nothing.
 */
import type { TaskChangeKind } from "./change-event";
import type { Task, TaskStatus } from "../schema/task";
import { routeFailure, sumGrantedRetries, transitionDeclineReason } from "./internal";
import type {
  FailOptions,
  TaskCollectionRef,
  TaskTransitionOptions,
  TaskWriteOutcome,
} from "./types";

/** The write-backs this seam wraps. */
type AdvisoryVerb = "complete" | "fail" | "cancel";

/**
 * What a write-back was aiming at. `status` is a prediction (the store picks the route inside its
 * own atomic write); `alternate` is the other status an overtakeable prediction could produce, so
 * clause (b) won't call such a row somebody else's work.
 */
interface WriteTarget {
  status: TaskStatus;
  kind: TaskChangeKind;
  alternate?: TaskStatus;
}

/**
 * Complete a task, containing the throw a non-conforming store raises where a conforming one
 * would have declined. A drop-in for `ref.complete(id, output, options)`.
 */
export async function advisoryComplete(
  ref: TaskCollectionRef,
  taskId: string,
  output: unknown,
  options: TaskTransitionOptions
): Promise<TaskWriteOutcome> {
  const before = observe(ref, taskId, "complete");
  try {
    return await ref.complete(taskId, output, options);
  } catch (err) {
    return containOrRethrow(ref, taskId, "complete", before, options, err);
  }
}

/**
 * Fail a task, containing the throw a non-conforming store raises where a conforming one would
 * have declined. A drop-in for `ref.fail(id, error, options)`, on both the terminal and the
 * retrying route (see {@link resolveTarget}).
 */
export async function advisoryFail(
  ref: TaskCollectionRef,
  taskId: string,
  error: string,
  options: FailOptions
): Promise<TaskWriteOutcome> {
  const before = observe(ref, taskId, "fail", options.noRetry === true);
  try {
    return await ref.fail(taskId, error, options);
  } catch (err) {
    return containOrRethrow(ref, taskId, "fail", before, options, err);
  }
}

/**
 * Cancel a task, containing the throw a non-conforming store raises where a conforming one would
 * have declined. A drop-in for `ref.cancel(id, reason, options)`, for a recorder ending the row
 * its worker holds.
 */
export async function advisoryCancel(
  ref: TaskCollectionRef,
  taskId: string,
  reason: string,
  options: TaskTransitionOptions
): Promise<TaskWriteOutcome> {
  const before = observe(ref, taskId, "cancel");
  try {
    return await ref.cancel(taskId, reason, options);
  } catch (err) {
    return containOrRethrow(ref, taskId, "cancel", before, options, err);
  }
}

/**
 * Everything that must be captured before the write; read afterwards, each describes the world
 * the failure left behind.
 *
 * - `task`: the snapshot clause (a) judges; read late, a committed write looks like somebody
 *   else's settlement.
 * - `at`: the lease arm's clock; read late, a store hanging past the lease reads as a lost claim.
 * - `grantedRetries`: decides a `fail`'s route; read late, a write that spent the last retry
 *   makes its own route look unreachable.
 */
interface CallBasis {
  task: Task | undefined;
  at: number;
  grantedRetries: number | undefined;
}

function observe(
  ref: TaskCollectionRef,
  taskId: string,
  verb: AdvisoryVerb,
  noRetry = false
): CallBasis {
  return {
    task: readQuietly(ref, taskId),
    at: readClock(ref),
    // A `noRetry` fail never takes the retry route, so the budget can't decide it.
    grantedRetries: noRetry ? undefined : readGrantedRetries(ref, verb),
  };
}

/**
 * The retry budget as it stood before the write, or `undefined` when it cannot change the answer.
 * Only a `fail` on a budgeted collection pays the O(tasks) sum.
 */
function readGrantedRetries(
  ref: TaskCollectionRef,
  verb: AdvisoryVerb
): number | undefined {
  if (verb !== "fail" || ref.maxTotalRetries == null) return undefined;
  try {
    return sumGrantedRetries(ref.list());
  } catch {
    return undefined;
  }
}

/**
 * Read a task, detached from the store, without letting the read displace the write's own error.
 * Detached (a shallow copy; every field read is a scalar) because a store may hand back the
 * object its write then mutates. A throwing `get` just removes an input: with neither snapshot nor
 * re-read, the original error propagates.
 */
function readQuietly(ref: TaskCollectionRef, taskId: string): Task | undefined {
  try {
    const task = ref.get(taskId);
    return task === undefined ? undefined : { ...task };
  } catch {
    return undefined;
  }
}

/**
 * The clock the lease arm compares against, sampled with the snapshot (see {@link CallBasis}).
 * Falls back to `Date.now()`, since a hand-written store is the one most likely to lack `now`.
 */
function readClock(ref: TaskCollectionRef): number {
  try {
    return typeof ref.now === "function" ? ref.now() : Date.now();
  } catch {
    return Date.now();
  }
}

/**
 * Where a write-back was headed, resolved the way the backings resolve it. `complete` and `cancel`
 * are fixed; `fail` may re-pend, and only {@link routeFailure} (which both backings call) knows.
 * Runs only on the error path. `noRetry` is always terminal.
 */
function resolveTarget(
  ref: TaskCollectionRef,
  verb: AdvisoryVerb,
  basis: Task,
  grantedRetries: number | undefined,
  noRetry: boolean
): WriteTarget {
  if (verb === "complete") return { status: "completed", kind: "completed" };
  if (verb === "cancel") return { status: "cancelled", kind: "cancelled" };
  if (noRetry) return { status: "errored", kind: "errored" };
  const routing = routeFailure(
    basis,
    () => grantedRetries ?? sumGrantedRetries(ref.list()),
    ref.maxTotalRetries ?? undefined
  );
  if (routing.action !== "retry") return { status: "errored", kind: "errored" };
  // A predicted retry is the one answer a concurrent write can overtake: a sibling can spend the
  // last retry between the sample and the store's atomic section. A predicted terminal stays
  // terminal, since the total never shrinks.
  const overtakeable = ref.maxTotalRetries != null && routing.countsAgainstBudget;
  return {
    status: "pending",
    kind: "retried",
    ...(overtakeable ? { alternate: "errored" as TaskStatus } : {}),
  };
}

/**
 * Contain the throw, or let it through. **Nothing here may displace the caller's error**: evidence
 * gathering that fails (a hand-written store may lack `now`, `list` or retry fields) means the
 * same as evidence that shows nothing.
 */
function containOrRethrow(
  ref: TaskCollectionRef,
  taskId: string,
  verb: AdvisoryVerb,
  before: CallBasis,
  options: FailOptions,
  err: unknown
): TaskWriteOutcome {
  let contained: TaskWriteOutcome | undefined;
  try {
    contained = attribute(ref, taskId, verb, before, options);
  } catch {
    contained = undefined;
  }
  if (contained !== undefined) return contained;
  throw err;
}

/**
 * The attribution rule: a decline when the throw is attributable to a pre-commit decline,
 * otherwise `undefined`. Calls `transitionDeclineReason` rather than re-deriving it, so it cannot
 * drift from the backings.
 */
function attribute(
  ref: TaskCollectionRef,
  taskId: string,
  verb: AdvisoryVerb,
  before: CallBasis,
  options: FailOptions
): TaskWriteOutcome | undefined {
  const snapshot = before.task;
  const current = readQuietly(ref, taskId);
  const basis = snapshot ?? current;
  // Neither a before nor an after, so the throw is the caller's (a missing task is not an advisory
  // decline).
  if (basis === undefined) return undefined;

  const target = resolveTarget(ref, verb, basis, before.grantedRetries, options.noRetry === true);

  // (a) The task was already declinable when this call ran, judged against the clock as of the
  // call: a clock read after a store hung past the lease would turn an outage into a lost claim.
  if (snapshot !== undefined) {
    const reason = transitionDeclineReason(
      snapshot,
      target.status,
      options,
      ref.collectionId,
      before.at,
      target.kind
    );
    if (reason !== undefined) {
      return { outcome: "declined", reason, status: snapshot.status };
    }
  }

  // (b) Something moved the task inside the snapshot-to-write window. "Could this be our own
  // write?" is only a gate (our own committed write is a post-commit failure to report); the
  // predicate decides, which also keeps an outage (task unchanged) from being contained.
  if (current !== undefined) {
    // Either status this write could have produced counts as ours: under uncertainty, rethrow.
    const couldBeOurs =
      (current.status === target.status || current.status === target.alternate) &&
      // The same attempt AND turn: two turns can share an attempt.
      (options.claim === undefined || (current.attempts === options.claim.attempt && (current.turn ?? 0) === options.claim.turn));
    if (!couldBeOurs) {
      const reason = transitionDeclineReason(
        current,
        target.status,
        options,
        ref.collectionId,
        before.at,
        target.kind
      );
      if (reason !== undefined) {
        return { outcome: "declined", reason, status: current.status };
      }
    }
  }

  return undefined;
}
