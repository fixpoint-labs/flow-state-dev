/** When a task that was handed over from the hub ends, its result comes back to the inbox. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { LONGEST } from "../ui/rules";
import { changeDesk, inWords, keep, keyOf, readDesk, resources } from "./store";

const settled = z.object({
  notice: z.object({ taskId: z.string(), ending: z.string(), output: z.unknown().optional() }).passthrough(),
  board: z.object({ session: z.string() }).passthrough(),
});
export const takeResult = handler({
  name: "takeHubResult",
  inputSchema: settled,
  outputSchema: z.object({}),
  resources,
  execute: async ({ notice, board }, ctx) => {
    // Every task on the team ends here. Which are the hub's goes by the conversation that holds the task,
    // which the host names: a label or a title is a teammate's to write.
    const work = readDesk(ctx).work.find((one) => one.session === board.session);
    if (work === undefined) return {};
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
