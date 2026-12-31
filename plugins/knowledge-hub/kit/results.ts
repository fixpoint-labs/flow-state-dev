/** When a task that was handed over from the hub ends, its result comes back to the inbox. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { LONGEST, WORK_LABEL } from "../ui/rules";
import { changeDesk, inWords, keep, keyOf, readDesk, resources } from "./store";

const settled = z.object({
  notice: z.object({ taskId: z.string(), ending: z.string(), output: z.unknown().optional() }).passthrough(),
  task: z.object({ labels: z.array(z.string()).optional() }).passthrough(),
});
export const takeResult = handler({
  name: "takeHubResult",
  inputSchema: settled,
  outputSchema: z.object({}),
  resources,
  execute: async ({ notice, task }, ctx) => {
    const id = task.labels?.find((one) => one.startsWith(WORK_LABEL))?.slice(WORK_LABEL.length);
    const work = id === undefined ? undefined : readDesk(ctx).work.find((one) => one.id === id);
    // Every task on the team ends here, and only those from the hub are its business.
    if (work === undefined) return {};
    const state = notice.ending === "completed" ? "done" : notice.ending === "errored" ? "failed" : "open";
    await changeDesk(ctx, (desk) => ({ state: { ...desk, work: desk.work.map((one) => (one.id === id ? { ...one, state, ended: notice.taskId, task: state === "open" ? null : one.task } : one)) }, result: null }));
    const text = typeof notice.output === "string" ? notice.output.trim() : "";
    if (state === "done" && text !== "") {
      const name = readDesk(ctx).team.find((one) => one.id === work.who)?.name ?? "A teammate";
      // A full hub refuses it. The notice must not come again and again for that: the task still has the result.
      await inWords(() => keep(ctx, { id: keyOf("r", notice.taskId), text: text.slice(0, LONGEST.text), by: "teammate", name, kind: "memory", situation: `The result of “${work.title}”, which came from the hub.` }));
    }
    return {};
  },
});
