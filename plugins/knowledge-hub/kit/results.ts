/** When a task ends: the result of one that was handed over from the hub comes back to the inbox, and any other is heard. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { LONGEST } from "../ui/rules";
import { hearTask } from "./listen";
import { changeDesk, inWords, keep, keyOf, readDesk, resources } from "./store";

const settled = z.object({
  notice: z.object({ taskId: z.string(), ending: z.string(), output: z.unknown().optional() }).passthrough(),
  task: z.object({ title: z.string().optional(), assignee: z.string().optional(), metadata: z.record(z.string(), z.unknown()).optional() }).passthrough().optional(),
  board: z.object({ session: z.string() }).passthrough(),
});
export const takeResult = handler({
  name: "takeHubResult",
  inputSchema: settled,
  outputSchema: z.object({}),
  resources,
  execute: async ({ notice, task: ended, board }, ctx) => {
    // Every task on the team ends here. Which are the hub's goes by the conversation that holds the task,
    // which the host names: a label or a title is a teammate's to write.
    const work = readDesk(ctx).work.find((one) => one.session === board.session);
    if (work === undefined) {
      if (notice.ending === "completed" && ended !== undefined) await hearTask(ctx, notice, ended, board.session);
      return {};
    }
    const state = notice.ending === "completed" ? "done" : notice.ending === "errored" ? "failed" : "open";
    const task = state === "open" ? null : { sessionId: board.session, taskId: notice.taskId };
    await changeDesk(ctx, (desk) => ({ state: { ...desk, work: desk.work.map((one) => (one.session === board.session ? { ...one, state, task } : one)) }, result: null }));
    const text = typeof notice.output === "string" ? notice.output.trim() : "";
    if (state === "done" && text !== "") {
      const name = readDesk(ctx).team.find((one) => one.id === work.who)?.name ?? "A teammate";
      // A full hub refuses it. The notice must not come again and again for that: the task still has the result.
      await inWords(() => keep(ctx, { id: keyOf("r", notice.taskId), text: text.slice(0, LONGEST.text), by: "teammate", name, kind: "memory", situation: `The result of “${work.title}”, which came from the hub.` }));
    }
    return {};
  },
});
