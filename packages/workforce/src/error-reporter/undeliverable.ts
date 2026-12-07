/**
 * Workforce's `onUndeliverable` for a conversation's board: an ending no
 * conversation will hear (its filer is gone, or the pass aged the notice
 * out). Its line is said where the writer runs, and a final failure is
 * reported to the Error Reporter from there. The one report copy beside the
 * `taskSettled` fill (`./task-failure-fill`): no `taskSettled` is raised for
 * such an ending, because no block declaring it settles it.
 *
 * Supplied to the board's delivery by `../board-delivery`, so the board never
 * imports the reporter.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import type { DeclaredDelivery, Task, TaskNotice } from "@flow-state-dev/orchestration/tasks";
import { taskTitle } from "@flow-state-dev/orchestration/tasks";
import { boardSessionFromBirthState } from "../conversation-board/birth-state-board";
import { sendTaskReport } from "./report-owed";

/** The `onUndeliverable` for the board whose notices name `ledgerId`. */
export function reportUndeliverable(ledgerId: string): NonNullable<DeclaredDelivery["onUndeliverable"]> {
  return async (ctx: BlockContext, task: Task, notice: TaskNotice, detail: string) => {
    // The task's ending stands; the conversation that filed it can't be told.
    ctx.emit.message(`The conversation that filed task "${taskTitle(task)}" couldn't be told it ${notice.ending}: ${detail}`);
    // The board the task is on: the conversation this session was opened
    // for, or, in a workstream's session, the one whose routed task it works.
    const session = boardSessionFromBirthState(ctx);
    if (notice.ending === "errored" && session !== undefined) {
      await sendTaskReport(
        ctx,
        task,
        { attempt: notice.attempt, error: notice.error ?? "" },
        { boardId: ledgerId, session },
        "conversation-board-undeliverable"
      );
    }
  };
}
