/**
 * Shared helpers for the Task Board pattern: claim order resolution, ready-task filtering and the
 * work-in-flight predicates. These reads are non-atomic (a stale snapshot is fine for previews and
 * termination); CAS-correct operations go through `collection.claim`.
 */
import {
  fifoClaimOrder,
  isClaimable,
  leaseLapsed,
  priorityClaimOrder,
  type Task,
  type TaskCollectionRef,
  type ClaimOrder,
  type TaskStatus,
} from "../tasks";
import { hasOpenHold } from "../tasks/collection/holds";

/** The Task Board's `claimOrder` config: a `ClaimOrder`, or the name of a standard one. */
export type TaskBoardClaimOrderInput = ClaimOrder | "fifo" | "priority";

/** Resolve a `TaskBoardClaimOrderInput` to a concrete claim order. */
export function resolveClaimOrder(
  input: TaskBoardClaimOrderInput
): ClaimOrder {
  if (typeof input !== "string") return input;
  switch (input) {
    case "fifo":
      return fifoClaimOrder;
    case "priority":
      return priorityClaimOrder;
    default: {
      const _exhaustive: never = input;
      throw new Error(
        `[task-board] unknown claim order name "${String(_exhaustive)}"`
      );
    }
  }
}

/**
 * Would this row's work be routed to a child session rather than run in the asking drain? A board
 * derives it from its `dispatcher({ type: "task" })` assignees; the launching request must not wait
 * on those rows. A routing question, not a liveness one: {@link countWaitable} asks the lease
 * separately.
 */
export type RunsElsewhere = (task: Task) => boolean;

/**
 * Is this row **dispatched**: routed to a child session and still held by one (a live lease)?
 * A routed but abandoned row is recoverable, not dispatched. Exported so the exit question and the
 * board's completion meta answer it the same way. `runsElsewhere` absent (a plan board) means
 * nothing is dispatched.
 */
export function isDispatched(
  task: Task,
  now: number,
  runsElsewhere: RunsElsewhere | undefined
): boolean {
  if (runsElsewhere === undefined) return false;
  return (
    task.status === "in_progress" && runsElsewhere(task) && !leaseLapsed(task, now)
  );
}

/**
 * Count rows in `statuses`, minus the `in_progress` ones `runsElsewhere` places outside this drain,
 * and, with `excuseWaitingOnUser`, minus the running rows waiting on a user. Reads through `list`
 * because `TaskFilter` has no predicate slot.
 *
 * Only `in_progress` is excluded: excluding a `pending` dispatched row would let the drain exit
 * before dispatching anything.
 *
 * The exclusion holds only while the lease is live. A claimant or child that died leaves an
 * `in_progress` dispatched row nobody runs; excluded on routing alone, a worker parked in
 * `idleWait` would wake on it (`hasClaimableTask` sees it) and then `checkBoard` would report
 * `drained` before it could reclaim it. No persisted "dispatch accepted" mark could tell those
 * states apart (a crash lands on either side of it); the lease expires, so it can. The clock comes
 * from the collection, which stamped the deadline.
 */
function countWaitable(
  collection: TaskCollectionRef,
  statuses: TaskStatus[],
  runsElsewhere?: RunsElsewhere,
  excuseWaitingOnUser = false
): number {
  if (runsElsewhere === undefined && !excuseWaitingOnUser) {
    return collection.count({ status: statuses });
  }
  const rows = collection.list({ status: statuses });
  const now = collection.now();
  let waiting = 0;
  for (let i = 0; i < rows.length; i += 1) {
    const row = rows[i]!;
    if (isDispatched(row, now, runsElsewhere)) continue;
    // Any open hold: a person or an outside event moves the row, not a drain.
    if (excuseWaitingOnUser && waitsOnHold(row)) continue;
    waiting += 1;
  }
  return waiting;
}

/**
 * Whether a running row waits on something a drain does not move: an open user hold, or an
 * external wait (`actor: "system"`). Its lease is dropped and the release owes it a turn, so it is
 * not abandoned.
 */
export function waitsOnHold(row: Task): boolean {
  return row.status === "in_progress" && hasOpenHold(row);
}

/**
 * Count tasks the loop must wait on: `pending` and `in_progress` (a row waiting on a user
 * included), less the rows a child session is running (see {@link countWaitable}).
 */
export function inFlightCount(collection: TaskCollectionRef, runsElsewhere?: RunsElsewhere): number {
  return countWaitable(collection, ["pending", "in_progress"], runsElsewhere);
}

/**
 * Count the rows an active worker is holding: `in_progress`, less dispatched rows (as
 * `inFlightCount`) and rows waiting on a user. The `complete-or-blocked` arm reads it. Excusing the
 * waiting rows here only lets a board whose open rows all wait on a user report `blocked` instead
 * of spinning to its iteration limit.
 */
export function activeWorkerCount(collection: TaskCollectionRef, runsElsewhere?: RunsElsewhere): number {
  return countWaitable(collection, ["in_progress"], runsElsewhere, true);
}

/**
 * Read-only probe: does the collection hold a task the claim path would look at? Gates a sleeping
 * worker's wake-up, not dispatch (a sibling may win the race). Uses the substrate's shared
 * `isClaimable`, so it neither sleeps on recoverable work nor wakes for work `claim` won't take,
 * and the collection's clock, which stamped the leases.
 */
export function hasClaimableTask(collection: TaskCollectionRef): boolean {
  const candidates = collection.list({ status: ["pending", "in_progress"] });
  const lookup = (id: string): Task | undefined => collection.get(id);
  const now = collection.now();
  for (let i = 0; i < candidates.length; i += 1) {
    if (isClaimable(candidates[i], lookup, now)) return true;
  }
  return false;
}
