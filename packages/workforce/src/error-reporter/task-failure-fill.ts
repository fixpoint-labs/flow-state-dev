/**
 * A task that failed for good is reported to the Error Reporter as its
 * conversation settles the notice: Workforce's `taskSettled` fill,
 * `workforce-report-task-failure`. It runs before the notice is acknowledged,
 * so a report the intake didn't take throws, the notice stays owed, and the
 * report goes again with it (epic decision (f)).
 *
 * The reach is today's: conversation-board failures only. A refused turn
 * reports through the same {@link reportTaskFailure} (`./refused-failures`);
 * an ending no conversation hears is reported by Workforce's fill of
 * `orchestration.taskUndeliverable` ({@link reportUndeliverableFill}).
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { taskSettledHook, taskUndeliverableHook, type TaskSettledValue } from "@flow-state-dev/orchestration/internal";
import { CONVERSATION_LEDGER_ID } from "../conversation-board/ledger";
import { sendTaskReport } from "./report-owed";

/**
 * Report a settled notice's final failure on a conversation's board. Throws
 * when the intake didn't take it, so the notice stays owed.
 *
 * @param from Which settle site sends it, as the intake records it.
 */
export async function reportTaskFailure(
  ctx: BlockContext,
  { notice, task, board }: TaskSettledValue,
  from = "conversation-task-report"
): Promise<void> {
  if (notice.ending !== "errored" || board.boardId !== CONVERSATION_LEDGER_ID) return;
  const outcome = await sendTaskReport(ctx, task, { attempt: notice.attempt, error: notice.error ?? "" }, board, from);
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

// FIX-3143 D2.
/**
 * The fill of `orchestration.taskUndeliverable`: a final failure no
 * conversation hears (its filer's record is gone while its board remains, or
 * its notice aged out), reported once, from the site that settled it. Nothing
 * resends an undeliverable notice, so a report the intake doesn't take is
 * logged and lost, never thrown.
 */
export const reportUndeliverableFill = handler({
  name: "workforce-report-undeliverable",
  inputSchema: taskUndeliverableHook.inputSchema,
  execute: async (value: TaskSettledValue, ctx) => {
    try {
      await reportTaskFailure(ctx, value, "conversation-board-undeliverable");
    } catch (error) {
      console.warn("[workforce] an undeliverable task's failure wasn't taken by the Error Reporter, and nothing resends it", {
        taskId: value.notice.taskId,
        error: (error as Error).message
      });
    }
    return {};
  }
});
