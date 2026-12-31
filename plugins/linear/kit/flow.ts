/** The plugin's flow: what its page reads (`show`), and the action that asks Linear whose key it has. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import { z } from "zod";
import type { Args } from "./card";
import { connect } from "./connection";
import { stateSchema } from "./schema";
import { read, resources } from "./store";

export function createFlow(linear: MCPManager | undefined) {
  const check = handler({
    name: "check",
    inputSchema: z.object({}),
    outputSchema: z.object({ name: z.string().nullable(), problem: z.string().nullable() }),
    execute: async (_input, ctx) => {
      if (linear === undefined) return { name: null, problem: "There is no Linear key yet." };
      const problem = await connect(linear);
      if (problem !== undefined) return { name: null, problem };
      const answer = (await linear.callTool("mcp__linear__GetCurrentUser", {}, { signal: ctx.signal })) as Args;
      const name = answer.structuredContent?.user?.name;
      return typeof name === "string" ? { name, problem: null } : { name: null, problem: "Linear didn't say whose key this is." };
    },
  });
  const show = defineView({
    scope: "user",
    description: "Whether a key is set, and the changes made in Linear.",
    block: handler({
      name: "show",
      inputSchema: z.object({}),
      outputSchema: stateSchema.extend({ hasKey: z.boolean() }),
      resources,
      execute: (_input, ctx) => ({ ...read(ctx), hasKey: linear !== undefined }),
    }),
  });
  return defineFlow({ kind: "linear", actions: { check: { inputSchema: check.inputSchema, block: check } }, views: { show } })({ id: "linear" });
}
