// FIX-3022.
/**
 * The boards a coding task the kit's coder claims can be on, as an open
 * review's landing check reads them: the conversation's board, and a plan's
 * board for a step the plan runs inline. Both are user-scoped, so the check
 * reads them as the review's user.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import type { TaskCollectionRef } from "@flow-state-dev/orchestration/tasks";
import {
  CONVERSATION_LEDGER_ID,
  conversationLedgerAt,
  conversationLedgerResources,
  PLAN_LEDGER_ID,
  planLedgerAt,
  planLedgerResources,
} from "@flow-state-dev/workforce/internal";

/** The collections {@link codingBoardAt} reads, for the flow that reads them to declare. */
export const codingBoardResources = { ...conversationLedgerResources, ...planLedgerResources };

/** The board `ledgerId` names at `partition`; `undefined` for a board the coder never claims from, or no partition. */
export async function codingBoardAt(ledgerId: string, ctx: BlockContext, partition: string | undefined): Promise<TaskCollectionRef | undefined> {
  if (partition === undefined) return undefined;
  if (ledgerId === CONVERSATION_LEDGER_ID) return conversationLedgerAt(ctx, partition);
  if (ledgerId === PLAN_LEDGER_ID) return planLedgerAt(ctx, partition);
  return undefined;
}
