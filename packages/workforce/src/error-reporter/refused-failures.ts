/**
 * A refused session's final failures, reported before its notices are
 * settled unheard (`../conversation-board/refused-session`): its notice
 * entry will never run, so the report goes from the refused turn, under the
 * session's own board, through the same report the `taskSettled` fill makes.
 *
 * Not a `taskSettled` raise: the refused turn runs inside whichever block
 * loads the session's worker (`installation.resolveWorker`), often a flow's
 * own, and only a block that declares the point may raise it.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { owedNotices, taskFiler, taskSettledValue } from "@flow-state-dev/orchestration/internal";
import { CONVERSATION_LEDGER_ID, conversationLedgerAt } from "../conversation-board/ledger";
import { reportTaskFailure } from "./task-failure-fill";

/** Report every final failure the running session's board still owes a notice for. Throws when the intake didn't take one. */
export async function reportRefusedFailures(ctx: BlockContext): Promise<void> {
  const ledger = await conversationLedgerAt(ctx);
  if (ledger === undefined) return;
  const tasks = ledger.list();
  const session = ctx.session.identity.id;
  for (const task of tasks) {
    for (const notice of owedNotices(task, ledger.collectionId, tasks, taskFiler)) {
      await reportTaskFailure(ctx, taskSettledValue({ notice, task, boardId: CONVERSATION_LEDGER_ID, session }), "conversation-board-refused-session");
    }
  }
}
