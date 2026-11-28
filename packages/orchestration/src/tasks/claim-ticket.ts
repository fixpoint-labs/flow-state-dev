// FIX-981; BP-031.
/**
 * The bound claim ticket — the token a task write presents to prove it owns
 * the row it is writing to.
 *
 * The token this replaces was a bare attempt number. Attempt numbers are small
 * and collide constantly across a board — two freshly claimed tasks are both on
 * attempt 1 — so a token that is only a counter is satisfied by *a different
 * task that happens to sit on the same attempt*. A worker holding task "a"
 * could settle task "b" and the guard would pass.
 *
 * A ticket names its target, so the guard can ask "is this the task you
 * claimed?" before it asks anything about that task's state. Four fields, and
 * each closes a distinct way the wrong row could satisfy the check:
 *
 * - `collectionId` — two boards may both hold a task id, and a coordinator may
 *   legitimately file the same id on both.
 * - `taskId` — the cross-task case above, which is the defect this exists for.
 * - `attempt` — the same task, but a later claim than the caller's (a lease
 *   reclaim handed it on).
 * - `createdAt` — the same id, but a *different task*: deleted and recreated
 *   under that id, which resets `attempts` to 0 and would otherwise let a stale
 *   ticket match again (the ABA case). `Task.createdAt` is already persisted,
 *   so this costs no schema change.
 *
 * A fifth field, `incarnationId`, is **carried and not compared here**. The
 * guard's four fields are the ones every write presents; the nonce is for the
 * one holder that re-verifies its claim in a different process, where a
 * millisecond stamp is not enough to tell two incarnations apart. See its own
 * doc on {@link TaskClaimTicket}.
 *
 * Tickets are **server-derived and never caller-supplied**: they are
 * minted here from a claim the substrate just committed. A model naming a task
 * id therefore supplies the *target* of a check and never the *authority* for
 * it.
 */
import { z } from "zod";
import type { Task } from "./schema/task";

/**
 * Proof that the holder claimed a specific task on a specific board.
 *
 * Minted by {@link ticketForClaim} from a committed claim; presented on
 * `TaskTransitionOptions.claim`. Callers do not construct one by hand — a
 * hand-assembled ticket is an ownership assertion nobody checked.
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
  // FIX-2133 D3.
  /**
   * `task.turn` as of the claim: the row's turn generation.
   * Every claim of a row advances it, a same-attempt re-entry's included, so
   * two turns of one attempt hold different tickets and a turn's late write
   * never lands after its successor's claim. Checked by every claim-ticket
   * write, at `transitionDeclineReason`.
   */
  readonly turn: number;
  // BP-030.
  /**
   * `task.incarnationId` as of the claim — the row's identity nonce, and the
   * only one of these fields that survives a same-millisecond recreate.
   *
   * `createdAt` above is a millisecond clock, and a delete-then-recreate under
   * the same id lands in the same millisecond often enough (measured 198/200,
   * see `schema/task.ts`) that the two rows share it. Carried so a holder that
   * has to re-verify its claim *across a process boundary* — the child's task
   * gate is the one that does — can ask the question `createdAt` cannot answer.
   *
   * **Absent on a row persisted before `incarnationId` shipped, and on any
   * hand-written `TaskCollectionRef` that maintains no provenance**.
   * A reader compares it only when both sides carry one, exactly as
   * `didWriteLand`'s incarnation arm does; absent is "cannot tell", never "does
   * not match".
   */
  readonly incarnationId?: string;
  /**
   * `task.assignee` as of the claim. Server-derived like the rest: a board
   * whose fallback dispatches rows addresses the hand-over by it, and the
   * receiving gate checks the row still names it. Not part of the write fence.
   */
  readonly assignee?: string;
  /**
   * `task.createdBy` as of the claim: the user whose request filed the task,
   * as the substrate stamped it. A hand-over that looks its target up per
   * task resolves "the filer's own" against it. Not part of the write fence.
   */
  readonly createdBy?: string;
  /**
   * The session whose board the claim was taken on, on a session-scoped
   * ledger: the claiming ref's own (`TaskCollectionRef.session`). A board's
   * dispatch puts it on the dispatch so the receiving gate reads the row on
   * that session's board. Not part of the write fence: the ref a write goes
   * through already reads that board.
   */
  readonly session?: string;
  // FIX-1817.
  /**
   * `task.followUpOf` as of the claim: the finished task the
   * claimed row follows up. A hand-over keys the follow-up's session by it, so
   * the follow-up runs in that task's session. Not part of the write fence.
   */
  readonly followUpOf?: string;
}

/**
 * Runtime shape for a ticket carried on sequencer state.
 *
 * Needed because the board stamps the ticket onto its worker-body state, which
 * is schema-validated on every patch. Nothing validates a ticket at the guard —
 * the guard compares fields and a malformed one simply fails to match.
 */
export const taskClaimTicketSchema = z.object({
  collectionId: z.string(),
  taskId: z.string(),
  attempt: z.number(),
  createdAt: z.number(),
  /** The row's turn generation as of the claim. See {@link TaskClaimTicket.turn}. */
  turn: z.number().int().nonnegative(),
  // Declared, not merely allowed: a Zod object strips keys it does not name, so
  // an undeclared field would be dropped the moment the board patches the
  // ticket onto its worker-body state. Optional because the row it is copied
  // from may not carry one (BP-030).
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
 * Mint a ticket for a task the caller has just claimed.
 *
 * Pass the task **returned by `claim()`**, never the pre-claim task: `attempts`
 * is incremented by the claim, so a ticket built from a `createTask()` result
 * names an attempt nobody holds and every write presenting it is refused.
 *
 * `session` is the claiming ref's own (`TaskCollectionRef.session`), on a
 * session-scoped ledger.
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
    // Spread conditionally so an absent nonce stays an ABSENT KEY. A present
    // key holding `undefined` reads the same to `ticketNamesTask` and does not
    // to a JSON boundary, and this ticket's fields are copied onto a task
    // dispatch envelope that has to survive one.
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
 * True when `ticket` names `task` on `collectionId` — the target-binding
 * question, and the one part of the ownership guard that reads no mutable task
 * state at all.
 *
 * That property is why the guard evaluates this arm early (see
 * `TaskWriteDeclineReason`): every other arm's verdict can be an artifact of
 * the basis the caller happened to hold, and this one cannot. `createdAt` is
 * identity here, not freshness — a task recreated under a recycled id is a
 * different task, so a ticket for the old one does not name it.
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

// FIX-2288.
/**
 * {@link ticketNamesTask}, and the ticket's `incarnationId` matches the row's
 * when both carry one. For a write that lands on a settled row from
 * a request that may have outlived it, such as a run's spend: a row deleted and
 * recreated within the same millisecond keeps `createdAt` but not its nonce.
 * A legacy row or ticket without a nonce falls back to `createdAt` alone.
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
