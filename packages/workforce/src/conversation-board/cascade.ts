// FIX-2080 D2.
/**
 * The filed half of a task's cascade on a conversation's board:
 * when a task fails, retries or is cancelled, the open tasks its session
 * filed are cancelled, so no filed task outlives the task that filed it.
 *
 * - **Which tasks.** A task's session files its pieces on its own board, each
 *   under the task (`Task.parent`, server-written). The ending finds the
 *   boards that hold them through the ledger's `parent` index, read across the
 *   owner's sessions.
 * - **The debt.** Orchestration writes `Task.cascadeOwed` in the ending's own
 *   write for a row a run worked ({@link filedCascadeOver}`.owes`): only a run
 *   files pieces. So a crash between the ending and the cancels leaves it owed,
 *   not lost.
 * - **The payment.** Whichever request wrote the ending cancels the open
 *   pieces on those boards, directly: the task's own session (the claim gate's
 *   ending, a retry) reads its own board, and the conversation that filed it
 *   (a cancel) reaches it by naming that session, within the ending's own
 *   pass. One that fails leaves the debt for the board's next touch past
 *   its due time.
 *
 * Each piece's cancel is itself an ending on the session's board, so a piece
 * that filed work of its own cascades in turn, down the chain.
 *
 * The ledger hands in its own lookups ({@link LedgerAt}, {@link ChildBoards})
 * rather than this module importing them, since the ledger declares the payer.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import {
  isTerminalStatus,
  type DeclaredFiledCascade,
  type Task,
  type TaskCollectionRef
} from "@flow-state-dev/orchestration/tasks";
import {
  endsFiledWork,
  parentCancelledRefusal,
  readCommittedTask,
} from "@flow-state-dev/orchestration/internal";
import { boardSessionFromBirthState } from "./birth-state-board";
/** Session `session`'s conversation board. */
type LedgerAt = (ctx: BlockContext, session: string) => Promise<TaskCollectionRef | undefined>;
/** The sessions whose board holds a task under `taskId`. */
type ChildBoards = (ctx: BlockContext, taskId: string) => Promise<string[]>;

// FIX-2129.
/**
 * Refuse a piece of `taskId` before it is added, when the task is already
 * cancelled: a cancelled task's block runs on to its end, and a
 * piece it files then would outlive it, since the cascade cancels only what
 * was filed up to the cancel. Read against the committed row on the board
 * above, not this process's copy of it, so no claimable piece of a cancelled
 * task is ever written.
 *
 * @throws {TaskFilingRefusedError} `parent_cancelled`.
 */
export async function refuseIfParentCancelled(ctx: BlockContext, taskId: string, ledgerAt: LedgerAt): Promise<void> {
  const above = boardSessionFromBirthState(ctx);
  if (above === undefined) return;
  const ref = await ledgerAt(ctx, above);
  if (ref === undefined) return;
  const parent = await readCommittedTask(ref, taskId);
  if (parent?.status === "cancelled") throw parentCancelledRefusal(taskId);
}

/**
 * Once a piece of `taskId` is added on `board`, cancel it if the task has
 * already failed for good or been cancelled. The task's ending and the
 * piece's add are separate writes: an ending that lands before the add
 * finds nothing to cancel, so the add checks after itself.
 * A task cancelled before the filing is refused first
 * ({@link refuseIfParentCancelled}); this catches one cancelled meanwhile.
 *
 * @returns Whether the piece was cancelled.
 */
export async function cancelIfParentEnded(
  ctx: BlockContext,
  taskId: string,
  board: TaskCollectionRef,
  pieceId: string,
  ledgerAt: LedgerAt
): Promise<boolean> {
  const above = boardSessionFromBirthState(ctx);
  if (above === undefined) return false;
  const ledger = await ledgerAt(ctx, above);
  // Ended meanwhile: read as committed (a durable board reads a finished task by id).
  const parent = ledger === undefined ? undefined : await readCommittedTask(ledger, taskId);
  if (parent === undefined || (parent.status !== "failed" && parent.status !== "cancelled")) return false;
  const outcome = await board.cancel(pieceId, cancelReason(parent));
  return outcome.outcome === "recorded";
}

/** Why a cascade cancelled a piece, in the piece's row. */
function cancelReason(row: Task): string {
  const how = row.status === "queued" ? "is running again" : row.status === "cancelled" ? "was cancelled" : "failed";
  return `Its parent task "${row.id}" ${how}, so the work it filed was cancelled.`;
}

/**
 * The conversation ledger's filed-task payer: owed for a failure, a retry or
 * a cancel of a row a run worked, paid as the module header says.
 *
 * @param ledgerAt The ledger's own lookup, to reach a board the pieces are on.
 * @param childBoards The sessions whose board holds a piece of a task.
 */
export function filedCascadeOver(ledgerAt: LedgerAt, childBoards: ChildBoards): DeclaredFiledCascade {
  return {
    owes: (row, ending) => endsFiledWork(ending) && row.run != null,
    pay: async (ctx, row) => {
      if (row.cascadeOwed == null) return true;
      for (const session of await childBoards(ctx, row.id)) {
        const board = await ledgerAt(ctx, session);
        if (board === undefined) return false;
        await cancelPieces(board, row);
      }
      return true;
    }
  };
}

/** Cancel the open pieces of `row` on `board` that the ending its debt is for owes. */
async function cancelPieces(board: TaskCollectionRef, row: Task): Promise<void> {
  // Only the work filed by the ending this debt is for: a late payment
  // finds the next attempt's pieces under the same parent too. The piece's
  // `createdAt` and the debt's `endedAt` come from two boards' clocks,
  // possibly in two processes, so skew can misplace a piece across the
  // line. That takes a crash and skew both, so it isn't handled; if it
  // ever matters, the parent's `attempt` at filing is the skew-free key.
  // A debt that names no end time has none: every open piece is its.
  const endedAt = row.cascadeOwed?.endedAt;
  for (const piece of board.list({ parent: row.id })) {
    if (isTerminalStatus(piece.status)) continue;
    if (endedAt !== undefined && piece.createdAt > endedAt) continue;
    await board.cancel(piece.id, cancelReason(row));
  }
}
