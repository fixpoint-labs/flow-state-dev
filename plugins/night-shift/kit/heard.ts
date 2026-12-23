/** Hears every task's ending on the server, so a job's is kept with no window open and before Owl reads it. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { editNight, resources } from "./store";

const settled = z.object({
  notice: z.object({ ending: z.string(), output: z.unknown().optional(), error: z.string().optional() }).passthrough(),
  task: z.object({ id: z.string(), metadata: z.record(z.unknown()).optional() }).passthrough(),
}).passthrough();
/** What the screen puts on each task it hands over: which job it is for, and which hand-over. */
const mark = z.object({ job: z.string(), turn: z.number() });

const wordsOf = (output: unknown): string => {
  if (typeof output === "string") return output;
  const text = (output as { text?: unknown } | null | undefined)?.text;
  return typeof text === "string" ? text : output == null ? "" : JSON.stringify(output);
};

export const hearEnding = handler({
  name: "night-shift-hear-ending",
  inputSchema: settled,
  outputSchema: z.void(),
  resources,
  execute: async ({ notice, task }, ctx) => {
    const job = mark.safeParse(task.metadata?.nightShift);
    const how = z.enum(["completed", "errored", "cancelled"]).safeParse(notice.ending);
    // Anybody else's task, or one that is about to run again.
    if (!job.success || !how.success) return;
    await editNight(ctx, {
      do: "ended",
      id: job.data.job,
      turn: job.data.turn,
      taskId: task.id,
      ending: { how: how.data, said: how.data === "completed" ? wordsOf(notice.output) : (notice.error ?? ""), at: Date.now() },
    });
  },
});
