/**
 * The two cascades, and how a board pays one. A failure or a cancel cancels the ended row's open
 * dependents on this board; a failure, a retry or a cancel cancels the open tasks the row filed,
 * through the board's `cascadeFiled` payer.
 *
 * The debt is `Task.cascadeOwed`, written in the ending's own write, so a crash before the cascade
 * leaves it owed. The ending's own pass pays it at once, and a touch of the board pays any past
 * due. Reclaiming a lapsed lease is no ending and cascades nothing: the re-run adopts the work.
 */
import type { Task } from "../schema/task";
import { isTerminalStatus } from "../schema/task-status";
import type { TaskEnding } from "./ending";

/** The label a cascade's cancel carries, which pattern outputs read as `"skipped"`. */
export const SKIPPED_LABEL = "skipped";

/** A board's payer for the tasks a task filed (`defineTaskCollection({ cascadeFiled })`). */
export interface TaskFiledCascade {
  /**
   * Whether this ending owes the filed half. A pure function, run inside the ending's write. Only a
   * failure, a cancel or a retry can owe it.
   */
  readonly owes: (row: Task, ending: TaskEnding) => boolean;
  /**
   * Cancel the open tasks `row` filed by `row.cascadeOwed.endedAt`: a payment can come late, after
   * the row's next attempt filed tasks of its own. `true` once paid (nothing left to cancel
   * included); `false` leaves the cascade owed for a later touch.
   */
  readonly pay: (row: Task) => Promise<boolean>;
}

/** The endings whose row's dependents are cancelled: a failure for good, and a cancel. */
export function endsDependents(ending: TaskEnding): boolean {
  return ending.kind === "errored" || ending.kind === "cancelled";
}

/** The endings that cancel what a task filed: a failure, a retry, and a cancel. */
export function endsFiledWork(ending: TaskEnding): boolean {
  return ending.kind === "errored" || ending.kind === "retried" || ending.kind === "cancelled";
}

export function openDependentsOf<T extends Pick<Task, "deps" | "status">>(rows: Iterable<T>, id: string): T[] {
  const found: T[] = [];
  for (const row of rows) {
    if (!isTerminalStatus(row.status) && row.deps?.includes(id) === true) found.push(row);
  }
  return found;
}

/** The fields a cascade's cancel writes besides the status. */
export function cascadeCancelPatch(dependent: Task, cause: Task, now: number): Partial<Task> {
  const labels = dependent.labels ?? [];
  return {
    ...skippedFor(cause),
    labels: labels.includes(SKIPPED_LABEL) ? labels : [...labels, SKIPPED_LABEL],
    completedAt: now,
    leaseUntil: undefined,
    claimedBy: undefined,
  };
}

/** Why a row is skipped for `cause`'s ending: the `error` and `causedBy` a skip carries. */
export function skippedFor(cause: Pick<Task, "id" | "status">): { error: string; causedBy: string } {
  return { error: `dep ${cause.id} ${cause.status === "cancelled" ? "was cancelled" : "failed"}`, causedBy: cause.id };
}

/** What a backing hands {@link payCascade}: its committed reads and its own writes. */
export interface CascadeWrites {
  get(id: string): Task | undefined;
  list(): readonly Task[];
  /** Cancel an open dependent as a cascade (an advisory write: a settled row declines). */
  cancelDependent(id: string, cause: Task): Promise<void>;
  /** Clear the debt, if it is still the one with this due time. */
  settle(id: string, due: number): Promise<void>;
  /** The board's payer for filed tasks; none on a plain board. */
  readonly filed?: TaskFiledCascade;
}

/**
 * Pay the cascade `id`'s ending owes, if any. A half that throws, or a filed half not yet paid,
 * leaves the debt for a touch; the cancels are advisory, so paying twice cancels nothing twice.
 *
 * @returns `true` once the debt is cleared.
 */
async function payCascade(writes: CascadeWrites, id: string): Promise<boolean> {
  const row = writes.get(id);
  const owed = row?.cascadeOwed;
  if (row === undefined || owed == null) return false;
  if (row.status === "failed" || row.status === "cancelled") {
    for (const dependent of openDependentsOf(writes.list(), row.id)) {
      await writes.cancelDependent(dependent.id, row);
    }
  }
  if (writes.filed !== undefined && !(await writes.filed.pay(row))) return false;
  await writes.settle(id, owed.due);
  return true;
}

/**
 * The ending's own pass: pay what the row just written owes, never failing the write that already
 * committed.
 */
export async function payCascadeAfterWrite(writes: CascadeWrites, row: Task | undefined): Promise<void> {
  if (row?.cascadeOwed == null) return;
  try {
    await payCascade(writes, row.id);
  } catch {
    // Owed still: the next touch past its due time pays it.
  }
}

/**
 * Cancel every unstarted row whose dependency has failed or been cancelled. An ending sees only the
 * rows its own process read, so it can miss a dependent another process filed; this catches it.
 * Repeats until a pass cancels nothing, so a chain goes in one touch.
 *
 * @returns How many rows were cancelled.
 */
async function cancelDeadDependents(writes: CascadeWrites, now: number): Promise<number> {
  let cancelled = 0;
  for (let pass = true; pass; ) {
    pass = false;
    for (const row of writes.list()) {
      const dead = deadDependencyOf(row, (id) => writes.get(id), now);
      if (dead === undefined) continue;
      await writes.cancelDependent(row.id, dead);
      // A cancel that declined leaves the row as it was: don't pass again on it.
      if (writes.get(row.id)?.status === "cancelled") {
        cancelled += 1;
        pass = true;
      }
    }
  }
  return cancelled;
}

/**
 * The dependency an unstarted row is cancelled for: one that failed or was cancelled, unless its own
 * debt isn't due yet (the ending's own pass is paying it).
 */
function deadDependencyOf<T extends Pick<Task, "deps" | "status" | "cascadeOwed">>(
  row: Pick<Task, "deps" | "status">,
  get: (id: string) => T | undefined,
  now: number
): T | undefined {
  if (row.status !== "queued" && row.status !== "waiting") return undefined;
  for (const id of row.deps ?? []) {
    const dep = get(id);
    if (dep === undefined || (dep.status !== "failed" && dep.status !== "cancelled")) continue;
    if (dep.cascadeOwed != null && dep.cascadeOwed.due > now) continue;
    return dep;
  }
  return undefined;
}

/**
 * Whether a touch at `now` would cancel a row the caller already holds. An in-memory read, so a hot
 * path can skip {@link payOwedCascades} when it is `false`. It can't see a row another process
 * filed, nor a debt with only its filed half left.
 */
export function owesATouch(rows: readonly Pick<Task, "id" | "deps" | "status" | "cascadeOwed">[], now: number): boolean {
  const byId = new Map(rows.map((row) => [row.id, row]));
  return rows.some((row) => deadDependencyOf(row, (id) => byId.get(id), now) !== undefined);
}

/**
 * A touch of the board: cancel the dependents an ending missed, then pay every cascade past its due
 * time.
 *
 * @returns How many debts were cleared.
 */
export async function payOwedCascades(writes: CascadeWrites, now: number): Promise<number> {
  await cancelDeadDependents(writes, now);
  let paid = 0;
  for (const row of writes.list()) {
    if (row.cascadeOwed == null || row.cascadeOwed.due > now) continue;
    try {
      if (await payCascade(writes, row.id)) paid += 1;
    } catch {
      // Left owed for the next touch.
    }
  }
  return paid;
}
