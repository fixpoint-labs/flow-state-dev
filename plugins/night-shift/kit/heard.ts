/** Hears every task's ending on the server, so a job's is kept with no window open and before the checker reads it. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { wordsOf } from "../ui/rules";
import { editList, resources } from "./store";

const settled = z.object({
  notice: z.object({ ending: z.string(), output: z.unknown().optional(), error: z.string().optional() }).passthrough(),
  task: z.object({ id: z.string(), metadata: z.record(z.unknown()).optional() }).passthrough(),
}).passthrough();
/** What the screen puts on each task it hands over: which job it is for, and the key the server made for that hand-over. Anybody can write a mark; only the key makes it count. */
const mark = z.object({ job: z.string(), key: z.string() });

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
    await editList(ctx, {
      do: "ended",
      id: job.data.job,
      key: job.data.key,
      taskId: task.id,
      ending: { how: how.data, said: how.data === "completed" ? wordsOf(notice.output) : (notice.error ?? ""), at: Date.now() },
    });
  },
});
