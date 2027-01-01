// FIX-3461 D3.
/**
 * The second caller of a task's screenshot delete: a task that ends without
 * a run of its own to settle it (you stopped it while its pull request was open)
 * keeps none either.
 *
 * Two parts, since only the flow that kept a file can delete it: a fill of
 * Workforce's `taskSettled` point, run in the conversation that hears the
 * ending, and the coding flow's internal entry it sends each run session to.
 * The manager has usually dropped them already; then the fill sends nothing.
 *
 * A cancel a teammate makes with its own task tool owes no notice, so
 * nothing raises the point: the board's next finished run deletes that task's
 * (`dropEndedTasksScreenshots`).
 */
import { handler } from "@flow-state-dev/core";
import { dispatchThroughSeam, requestHostOf } from "@flow-state-dev/core/internal";
import { errorText } from "@flow-state-dev/core/helpers";
import { taskSettledHook, type TaskSettledValue } from "@flow-state-dev/orchestration/internal";
import { z } from "zod";
import { dropTaskScreenshots, readTaskResult, TASK_RESULTS, taskResultAt, taskResultCollection } from "../task-result";

/** The coding flow's internal entry that deletes one ended task's screenshots. */
export const DROP_SCREENSHOTS = "dropScreenshots";

const dropInputSchema = z.object({ boardId: z.string(), session: z.string(), taskId: z.string(), incarnationId: z.string().optional(), attempt: z.number() });

/** The entry's definition, for the coding flow's `internal.actions`. It touches nothing of the session it runs in, so it runs beside a run there. */
export const dropScreenshotsEntry = {
  inputSchema: dropInputSchema,
  concurrency: "allow" as const,
  block: handler({
    name: "coder-drop-screenshots",
    inputSchema: dropInputSchema,
    outputSchema: z.object({}),
    resources: { [TASK_RESULTS]: taskResultCollection },
    execute: async (input, ctx) => {
      await dropTaskScreenshots(ctx, taskResultAt(input.boardId, input.session, { id: input.taskId, incarnationId: input.incarnationId }), input.attempt);
      return {};
    },
  }),
};

/** The fill. A delete that can't be sent leaves the files kept: cleaning up never keeps a conversation from hearing its task end. */
export const dropScreenshotsFill = handler({
  name: "harnesses-drop-screenshots",
  inputSchema: taskSettledHook.inputSchema,
  resources: { [TASK_RESULTS]: taskResultCollection },
  execute: async ({ notice, task, board }: TaskSettledValue, ctx) => {
    const run = task.run?.sessionId;
    if (run === undefined) return {};
    try {
      const kept = await readTaskResult(ctx, taskResultAt(board.boardId, board.session, task));
      if (kept?.screenshots == null) return {};
      const ran = await requestHostOf(ctx)?.sessions?.read(run);
      if (ran === undefined) return {};
      const sent = await dispatchThroughSeam(ctx, {
        type: "internal",
        action: DROP_SCREENSHOTS,
        flowKind: ran.flowId ?? ran.flowKind,
        session: { id: run },
        payload: { boardId: board.boardId, session: board.session, taskId: task.id, incarnationId: task.incarnationId, attempt: notice.attempt },
        from: "harnesses-drop-screenshots",
      });
      if (!sent.ok) console.warn(`[harness-manager] the screenshots of ended task "${task.id}" weren't deleted: ${sent.detail}`);
    } catch (error) {
      console.warn(`[harness-manager] the screenshots of ended task "${task.id}" weren't deleted: ${errorText(error)}`);
    }
    return {};
  },
});
