/**
 * A task that failed for good is reported to the Error Reporter as its
 * conversation settles the notice: Workforce's `taskSettled` fill,
 * `workforce-report-task-failure`. It runs before the notice is acknowledged,
 * so a report the intake didn't take throws, the notice stays owed, and the
 * report goes again with it (epic decision (f)).
 *
 * The reach is today's: conversation-board failures only, heard or settled
 * unheard by a refused turn. An ending no conversation hears is reported by
 * Workforce's `onUndeliverable` (`./undeliverable`), the one other copy.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskSettledHook, type TaskSettledValue } from "@flow-state-dev/orchestration";
import { CONVERSATION_LEDGER_ID } from "../conversation-board/ledger";
import { sendTaskReport } from "./report-owed";

/**
 * Report a settled notice's final failure on a conversation's board. Throws
 * when the intake didn't take it, so the notice stays owed.
 */
export async function reportTaskFailure(ctx: BlockContext, { notice, task, board, heard }: TaskSettledValue): Promise<void> {
  if (notice.ending !== "errored" || board.boardId !== CONVERSATION_LEDGER_ID) return;
  const outcome = await sendTaskReport(
    ctx,
    task,
    { attempt: notice.attempt, error: notice.error ?? "" },
    board,
    heard ? "conversation-task-report" : "conversation-board-refused-session"
  );
  if (outcome === "not-taken") {
    throw new Error(`The Error Reporter didn't take task "${notice.taskId}"'s failure yet; its notice stays owed.`);
  }
}

/** The fill. Throws when the intake didn't take the report, which leaves the notice owed. */
export const reportTaskFailureFill = handler({
  name: "workforce-report-task-failure",
  inputSchema: taskSettledHook.inputSchema,
  execute: async (value: TaskSettledValue, ctx) => {
    await reportTaskFailure(ctx, value);
    return {};
  }
});
