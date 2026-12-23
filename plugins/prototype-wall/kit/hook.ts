/** Hears the end of every turn and every task: a builder that stopped without pinning its version has failed it, and the wall says so. */
import { handler } from "@flow-state-dev/core";
import { z } from "zod";
import { builderIn, conversationIn } from "./mixin";
import { BUILDERS, turnOf } from "../ui/rules";
import { editWall, resources } from "./store";

export const turnEnded = handler({
  name: "prototypeWallTurnEnded",
  inputSchema: z.object({ status: z.string(), requestId: z.string() }).passthrough(),
  outputSchema: z.object({}),
  resources,
  execute: async (input, ctx) => {
    const builder = builderIn(ctx);
    if (builder !== undefined) {
      const why = input.status === "completed" ? `${builder.name} stopped without a prototype.` : `${builder.name} couldn't finish.`;
      const here = conversationIn(ctx);
      // The build this turn had, and one opened in this conversation that its builder never read.
      await editWall(ctx, () => [turnOf(here, input.requestId), here].map((conversation) => ({ do: "fail", conversation, why })));
    }
    return {};
  },
});

/** A builder's task that ended before it read its version never had a turn on the wall, so the task's own end says it. */
export const taskEnded = handler({
  name: "prototypeWallTaskEnded",
  inputSchema: z
    .object({
      notice: z.object({ ending: z.string() }).passthrough(),
      task: z.object({ goal: z.string().nullish(), assignee: z.string().nullish(), run: z.object({ sessionId: z.string(), requestId: z.string() }).partial().passthrough().nullish() }).passthrough(),
    })
    .passthrough(),
  outputSchema: z.object({}),
  resources,
  execute: async ({ notice, task }, ctx) => {
    const builder = BUILDERS.find((one) => one.worker === task.assignee);
    const version = /\bBuild version (v-[\w-]+)/.exec(task.goal ?? "")?.[1];
    if (builder === undefined || version === undefined || notice.ending === "retried") return {};
    const why = notice.ending === "completed" ? `${builder.name} stopped without a prototype.` : `${builder.name} couldn't finish.`;
    const had = [`task:${version}`, ...(task.run?.sessionId && task.run.requestId ? [turnOf(task.run.sessionId, task.run.requestId)] : [])];
    await editWall(ctx, () => had.map((conversation) => ({ do: "fail", conversation, why })));
    return {};
  },
});
