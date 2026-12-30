/**
 * Durable write provenance: how a caller finds out whether its own task write committed, after a
 * call that threw.
 *
 * A task write can commit and *then* throw, because both backings announce the change after the
 * durable write resolves. A rejected promise carries no verdict, and reading the task back cannot
 * tell "my write committed, then another worker claimed it" from "my write never landed, a
 * reclaim re-queued it, then another worker claimed it".
 *
 * The record lives on the task, written inside the same atomic write: `revision` (bumped on every
 * committed write), `writeLog` (a bounded, newest-last log of receipts, appended only when the
 * caller passed a token), `writeLogTruncated` (tells eviction from absence) and `incarnationId`
 * (stamped once at creation; `revision` resets on a delete-then-recreate, and `createdAt`
 * collides there).
 *
 * Only the seven methods that take `TaskTransitionOptions` can correlate a write; `createTask`,
 * `createTasks`, `claim`, `reclaim` and the field mutators bump the revision and mint no receipt.
 * A hand-written ref keeps none of this, so a missing record means *cannot tell*, which is why
 * {@link didWriteLand} is three-valued.
 */
import type { Task, TaskWriteReceipt } from "./schema/task";

/**
 * How many receipts a task retains. A size knob, not a correctness parameter:
 * {@link didWriteLand} reads no cap, so changing it cannot make a written record misread.
 */
const WRITE_LOG_CAP = 4;

/**
 * A caller's claim on one write it is about to make. Minted by {@link beginTaskWrite} before the
 * write (so `sinceRevision` is a real baseline) and presented on `TaskTransitionOptions.write`.
 * First-party only: never accepted from model or tool input.
 */
export interface TaskWriteToken {
  /** Fresh id, recorded on the task if — and only if — the write commits a change. */
  readonly id: string;
  /**
   * `task.revision` as observed before the write; `undefined` when the task carries none, in which
   * case the read can only answer from receipt membership.
   */
  readonly sinceRevision: number | undefined;
  /**
   * `task.incarnationId` as observed before the write: task identity across delete/recreate (and
   * capacity eviction), which resets `revision` and would let a stale token pass the coverage arms
   * (the ABA case). `undefined` when the task was absent at mint time or predates the field; never
   * fabricated, and {@link didWriteLand} withholds when either side lacks one.
   */
  readonly incarnationId: string | undefined;
}

/**
 * Open a correlated write against `task`. Call it before the write, pass the result on the
 * write's options, and hand the same token to {@link didWriteLand} afterwards:
 *
 * ```ts
 * const write = beginTaskWrite(tasks.get(taskId));
 * try {
 *   await tasks.complete(taskId, output, { ifAllowed: true, claim, write });
 * } catch (err) {
 *   // The throw may come from the announcement, after the write committed.
 *   switch (didWriteLand(tasks.get(taskId), write)) {
 *     case true: throw new PostCommitFailure(err);   // real: report it
 *     case false: return;                            // never landed: routine
 *     case undefined: throw new UndeterminedWrite(err); // say so; never guess
 *   }
 * }
 * ```
 *
 * `task` may be `undefined`; the token then answers *cannot tell*.
 */
export function beginTaskWrite(task: Task | undefined): TaskWriteToken {
  return {
    // crypto.randomUUID(), not generateId(): the receipt id is persisted and compared across
    // processes, and generateId's per-process counter and 24-bit random tail can collide, which would
    // make membership return `true` for a write that never landed.
    id: `tw_${crypto.randomUUID()}`,
    sinceRevision: task?.revision,
    incarnationId: task?.incarnationId,
  };
}

/**
 * Did the write this token was minted for commit a change to `task`?
 *
 * - `true`: it committed; the receipt is in the record.
 * - `false`: it changed nothing on this task (never landed, or a no-op). Not on its own enough to
 *   decide whether to contain an error; the `declined` verdict on `TaskWriteOutcome` says why.
 * - `undefined`: **cannot tell.** No provenance, no baseline, a different incarnation, or the
 *   receipt may have been evicted. Surface it as its own condition; collapsing it into `false`
 *   reintroduces the confident wrong answer this exists to remove.
 *
 * The order is load-bearing. Membership runs first (a present receipt proves the write landed).
 * The incarnation check runs next, ahead of every revision arm, and withholds unless both sides
 * carry a nonce. Then, since a bounded log makes "never written" and "evicted" look alike, `false`
 * needs one of two proofs: a retained receipt at or below the baseline (eviction is oldest-first),
 * or a log that has never dropped anything (the only proof for a fresh task's empty log).
 *
 * Sound, not complete: it can withhold an answer an unbounded log would have given, never give a
 * wrong one.
 */
export function didWriteLand(
  task: Task | undefined,
  token: TaskWriteToken
): boolean | undefined {
  if (task == null) return undefined;
  const log = task.writeLog ?? [];

  // 1. Membership — the only arm that needs nothing from the token.
  if (log.some((receipt) => receipt.id === token.id)) return true;

  // 2. Incarnation: a recycled id resets `revision`, so withhold unless BOTH sides carry a nonce
  //    (a plain inequality would let a both-absent legacy pair through to the revision arms).
  if (token.incarnationId === undefined || task.incarnationId === undefined) {
    return undefined;
  }
  if (token.incarnationId !== task.incarnationId) return undefined;

  // 3. Nothing to reason from: no record on the task, or no baseline on the token.
  const { revision } = task;
  const baseline = token.sinceRevision;
  if (revision == null || baseline == null) return undefined;

  // A revision that went backwards means a mixed writer (a hand-written ref) wrote from a stale
  // snapshot; both coverage proofs assume a monotonic revision, so they prove nothing here.
  if (revision < baseline) return undefined;

  // 4. Nothing committed at all since the baseline.
  if (revision === baseline) return false;

  // 5. A retained receipt older than my baseline — oldest-first eviction cannot
  //    have dropped mine while keeping that one.
  if (log.some((receipt) => receipt.revision <= baseline)) return false;

  // 6. The log has never dropped a receipt, so the retained window covers
  //    everything. `=== false` rather than `!== true`: an ABSENT marker is a
  //    legacy or non-provenance record, which must fall through to cannot-tell.
  if (task.writeLogTruncated === false) return false;

  // 7. My receipt may have been evicted. Say so.
  return undefined;
}

/**
 * The provenance a freshly built task starts life with: revision 1 (creation is a committed
 * write), no log, and the truncation marker present from the start, which {@link didWriteLand}'s
 * arm 5 depends on.
 */
export function initialWriteProvenance(): Pick<
  Task,
  "revision" | "writeLogTruncated"
> {
  return { revision: 1, writeLogTruncated: false };
}

/**
 * Record what this write did, on the task it is about to commit.
 *
 * **Must be called inside the backing's atomic section**, against the `prev` it read: both
 * backings replay their mutator on a version conflict, and deriving the stamp from `prev` makes a
 * replay correct. Call it only on a path that commits a change, so a declined or no-op write
 * leaves no trace.
 *
 * @param prev The task as the atomic section read it.
 * @param next The task this write is committing.
 * @param token The caller's write token; omitted writes still bump the revision.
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
      // Unchanged: this branch does not touch the log.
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
    // Oldest-first, which is the property both of `didWriteLand`'s coverage
    // proofs rest on.
    writeLog: dropped > 0 ? appended.slice(dropped) : appended,
    // Monotonic and unknown-preserving: `true` only when this append dropped a receipt.
    writeLogTruncated: dropped > 0 ? true : prev.writeLogTruncated,
  };
}
