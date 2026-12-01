// FIX-3022.
/**
 * The boards a coding task the kit's coder claims can be on, as an open
 * review's landing check reads them: the conversation's board, and a plan's
 * board for a step the plan runs inline. Each is a session's own board, so the
 * check reads the one in the session the claim names, as the review's user.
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

/** The board `ledgerId` names in session `session`; `undefined` for a board the coder never claims from, or no session. */
export async function codingBoardAt(ledgerId: string, ctx: BlockContext, session: string | undefined): Promise<TaskCollectionRef | undefined> {
  if (session === undefined) return undefined;
  if (ledgerId === CONVERSATION_LEDGER_ID) return conversationLedgerAt(ctx, session);
  if (ledgerId === PLAN_LEDGER_ID) return planLedgerAt(ctx, session);
  return undefined;
}
