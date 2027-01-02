/**
 * Durable write provenance: how a caller finds out whether its own task write committed, after a
 * call that threw. Both backings announce a change after the durable write resolves, so a write can
 * commit and then throw, and the task's current fields can't tell whose write they show.
 *
 * Only the methods that take `TaskTransitionOptions` can correlate a write; the others bump the
 * revision and leave no receipt. A hand-written ref may keep none of this.
 */
import type { Task, TaskWriteReceipt } from "./schema/task";

/** How many receipts a task retains. Changing it can't make {@link didWriteLand} misread a record. */
const WRITE_LOG_CAP = 4;

/**
 * A caller's claim on one write it is about to make, minted by {@link beginTaskWrite}. Never
 * accepted from model or tool input.
 */
export interface TaskWriteToken {
  /** Recorded on the task only if the write commits a change. */
  readonly id: string;
  /** `task.revision` as observed before the write, if the task carries one. */
  readonly sinceRevision: number | undefined;
  /**
   * `task.incarnationId` as observed before the write. A delete and recreate under one id resets
   * `revision`, so {@link didWriteLand} gives no answer when either side lacks one or they differ.
   */
  readonly incarnationId: string | undefined;
}

/**
 * Open a correlated write against `task`, before making it:
 *
 * ```ts
 * const write = beginTaskWrite(tasks.get(taskId));
 * try {
 *   await tasks.complete(taskId, output, { ifAllowed: true, claim, write });
 * } catch (err) {
 *   if (didWriteLand(tasks.get(taskId), write) !== false) throw err; // committed, or can't tell
 * }
 * ```
 */
export function beginTaskWrite(task: Task | undefined): TaskWriteToken {
  return {
    // Not generateId(): ids are compared across processes, where its per-process counter and 24-bit
    // tail can collide, and a collision would report a write that never landed.
    id: `tw_${crypto.randomUUID()}`,
    sinceRevision: task?.revision,
    incarnationId: task?.incarnationId,
  };
}

/**
 * Did the write this token was minted for commit a change to `task`?
 *
 * - `true`: it committed.
 * - `false`: it changed nothing on this task (never landed, or a no-op). That alone doesn't make an
 *   error safe to swallow: a store that failed before committing reads the same.
 * - `undefined`: cannot tell. Don't treat it as `false`.
 *
 * The order of the checks matters: a receipt proves the write landed, and the revision checks
 * hold only once both sides name the same incarnation.
 */
export function didWriteLand(
  task: Task | undefined,
  token: TaskWriteToken
): boolean | undefined {
  if (task == null) return undefined;
  const log = task.writeLog ?? [];

  if (log.some((receipt) => receipt.id === token.id)) return true;

  // A recycled id resets `revision`, so both sides must carry a nonce, and the same one.
  if (token.incarnationId === undefined || task.incarnationId === undefined) {
    return undefined;
  }
  if (token.incarnationId !== task.incarnationId) return undefined;

  const { revision } = task;
  const baseline = token.sinceRevision;
  if (revision == null || baseline == null) return undefined;

  // A hand-written ref wrote from a stale snapshot; the proofs below assume a monotonic revision.
  if (revision < baseline) return undefined;

  if (revision === baseline) return false;

  // Eviction is oldest-first, so it can't have dropped this write's receipt and kept an older one.
  if (log.some((receipt) => receipt.revision <= baseline)) return false;

  // The log has never dropped a receipt. An absent marker proves nothing, hence `=== false`.
  if (task.writeLogTruncated === false) return false;

  return undefined;
}

/** A fresh task's provenance. {@link didWriteLand} needs the truncation marker present from the start. */
export function initialWriteProvenance(): Pick<
  Task,
  "revision" | "writeLogTruncated"
> {
  return { revision: 1, writeLogTruncated: false };
}

/**
 * Record what this write did, on the task it is about to commit. Call it inside the backing's
 * atomic section, against the `prev` read there, since a version conflict replays the mutator; and
 * only when the write commits a change.
 *
 * @param token The caller's write token; a write without one still bumps the revision.
 */
export function stampWrite<TInput, TOutput>(
  prev: Task<TInput, TOutput>,
  next: Task<TInput, TOutput>,
  token?: TaskWriteToken
): Task<TInput, TOutput> {
  const revision = (prev.revision ?? 0) + 1;

  if (token === undefined) {
    return {
      ...next,
      revision,
      // Carried from `prev`: a patch never edits the log.
      ...(prev.writeLog === undefined ? {} : { writeLog: prev.writeLog }),
      writeLogTruncated: prev.writeLogTruncated,
    };
  }

  const appended: TaskWriteReceipt[] = [
    ...(prev.writeLog ?? []),
    { id: token.id, revision },
  ];
  const dropped = appended.length - WRITE_LOG_CAP;

  return {
    ...next,
    revision,
    // Oldest-first, which `didWriteLand` relies on.
    writeLog: dropped > 0 ? appended.slice(dropped) : appended,
    // Keeps an absent marker absent unless this append dropped a receipt.
    writeLogTruncated: dropped > 0 ? true : prev.writeLogTruncated,
  };
}
