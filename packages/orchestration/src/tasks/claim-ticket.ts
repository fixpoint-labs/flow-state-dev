/**
 * The bound claim ticket: the token a task write presents to prove it owns the row. Attempt
 * numbers alone collide across a board (fresh claims are all attempt 1), so a ticket names its
 * target, and each field closes a way the wrong row could pass:
 *
 * - `collectionId`: two boards may hold the same task id.
 * - `taskId`: a worker holding task "a" must not settle task "b".
 * - `attempt`: a later claim of the same task (a lease reclaim).
 * - `createdAt`: the same id on a recreated task, whose `attempts` reset (the ABA case).
 *
 * `incarnationId` is carried, not compared here: it is for a holder that re-verifies across a
 * process boundary. Tickets are minted from a committed claim, never supplied by a caller: a model
 * naming a task id supplies the target of the check, never its authority.
 */
import { z } from "zod";
import type { Task } from "./schema/task";

/**
 * Proof that the holder claimed a specific task on a specific board. Minted by
 * {@link ticketForClaim} and presented on `TaskTransitionOptions.claim`; never built by hand.
 */
export interface TaskClaimTicket {
  /** The board the claim was taken on. */
  readonly collectionId: string;
  /** The task the claim was taken on. */
  readonly taskId: string;
  /** `task.attempts` as of the claim — i.e. post-increment, this attempt. */
  readonly attempt: number;
  /** `task.createdAt` as of the claim — task identity across delete/recreate. */
  readonly createdAt: number;
  /**
   * `task.turn` as of the claim. Every claim advances it, so a turn's late write never lands after
   * its successor's claim.
   */
  readonly turn: number;
  /**
   * `task.incarnationId` as of the claim: the only identity field that survives a same-millisecond
   * recreate, for a holder re-verifying across a process boundary (the child's task gate). Absent on
   * a row a hand-written ref wrote; compared only when both sides carry one.
   */
  readonly incarnationId?: string;
  /**
   * `task.assignee` as of the claim: a fallback dispatcher addresses the hand-over by it, and the
   * receiving gate checks it. Not part of the write fence.
   */
  readonly assignee?: string;
  /**
   * `task.createdBy` as of the claim, against which a hand-over resolves "the filer's own". Not
   * part of the write fence.
   */
  readonly createdBy?: string;
  /**
   * The session whose board the claim was taken on, on a session-scoped ledger; a dispatch carries
   * it so the receiving gate reads that board. Not part of the write fence.
   */
  readonly session?: string;
  /**
   * `task.followUpOf` as of the claim; a hand-over keys the follow-up's session by it. Not part of
   * the write fence.
   */
  readonly followUpOf?: string;
}

/**
 * Runtime shape for a ticket carried on sequencer state, which is validated on every patch. The
 * guard itself compares fields; a malformed ticket just fails to match.
 */
export const taskClaimTicketSchema = z.object({
  collectionId: z.string(),
  taskId: z.string(),
  attempt: z.number(),
  createdAt: z.number(),
  /** The row's turn generation as of the claim. See {@link TaskClaimTicket.turn}. */
  turn: z.number().int().nonnegative(),
  // Declared, not merely allowed: Zod strips unnamed keys on every state patch.
  incarnationId: z.string().optional(),
  /** The claimed row's assignee, when it has one. See {@link TaskClaimTicket.assignee}. */
  assignee: z.string().optional(),
  /** The claimed row's filer, when recorded. See {@link TaskClaimTicket.createdBy}. */
  createdBy: z.string().optional(),
  /** The session whose board the claim was taken on. See {@link TaskClaimTicket.session}. */
  // Non-empty when present, as on the dispatch envelope it is copied to.
  session: z.string().min(1).optional(),
  /** The finished task the claimed row follows up. See {@link TaskClaimTicket.followUpOf}. */
  followUpOf: z.string().optional(),
});

/**
 * Mint a ticket for a task the caller has just claimed. Pass the task **returned by `claim()`**:
 * its `attempts` was incremented, so a pre-claim task names an attempt nobody holds. `session` is
 * the claiming ref's own.
 */
export function ticketForClaim(
  collectionId: string,
  claimed: Task,
  session?: string
): TaskClaimTicket {
  return {
    collectionId,
    taskId: claimed.id,
    attempt: claimed.attempts,
    createdAt: claimed.createdAt,
    turn: claimed.turn ?? 0,
    // An absent nonce stays an absent key, since the ticket is copied onto a dispatch envelope that
    // crosses a JSON boundary.
    ...(claimed.incarnationId !== undefined
      ? { incarnationId: claimed.incarnationId }
      : {}),
    ...(claimed.assignee !== undefined ? { assignee: claimed.assignee } : {}),
    ...(claimed.createdBy !== undefined ? { createdBy: claimed.createdBy } : {}),
    ...(session !== undefined ? { session } : {}),
    ...(claimed.followUpOf !== undefined ? { followUpOf: claimed.followUpOf } : {}),
  };
}

/**
 * True when `ticket` names `task` on `collectionId`: the target-binding arm, which reads no mutable
 * state, so the guard evaluates it early. `createdAt` is identity here, not freshness.
 */
export function ticketNamesTask(
  ticket: TaskClaimTicket,
  collectionId: string,
  task: Task
): boolean {
  return (
    ticket.collectionId === collectionId &&
    ticket.taskId === task.id &&
    ticket.createdAt === task.createdAt
  );
}

/**
 * {@link ticketNamesTask}, plus a matching `incarnationId` when both carry one, for a write from a
 * request that may have outlived the row (a run's spend). Without a nonce, `createdAt` alone.
 */
export function ticketNamesIncarnation(
  ticket: TaskClaimTicket,
  collectionId: string,
  task: Task
): boolean {
  return (
    ticketNamesTask(ticket, collectionId, task) &&
    (ticket.incarnationId === undefined ||
      task.incarnationId === undefined ||
      ticket.incarnationId === task.incarnationId)
  );
}
