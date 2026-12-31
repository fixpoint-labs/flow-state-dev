/** The plugin's flow: what its page reads (`show`), and what the page and the cards ask Linear for. None of it changes Linear. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import { z } from "zod";
import type { Args } from "./card";
import { issueOf, listOf, MOST_LISTED, progressOf, querySchema } from "./cards";
import { connect } from "./connection";
import { CHANGES, stateSchema } from "./schema";
import { change, read, resources } from "./store";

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
  const reader = <I extends z.ZodType, O>(name: string, inputSchema: I, ask: (server: MCPManager, input: z.infer<I>, signal?: AbortSignal) => Promise<O>) => ({
    inputSchema,
    block: handler({
      name,
      inputSchema,
      execute: async (input: z.infer<I>, ctx) => {
        const problem = linear === undefined ? "There is no Linear key." : await connect(linear);
        if (problem !== undefined) throw new Error(problem);
        const found = await ask(linear!, input, ctx.signal);
        if (found === undefined) throw new Error("Linear doesn't have this any more.");
        return found;
      },
    }),
  });
  const list = reader("list", z.object({ query: querySchema, first: z.number().int().positive().nullable() }), (server, { query, first }, signal) => listOf(server, query, signal, Math.min(first ?? MOST_LISTED, MOST_LISTED)));
  const issue = reader("issue", z.object({ id: z.string() }), (server, { id }, signal) => issueOf(server, id, signal));
  const progress = reader("progress", z.object({ type: z.enum(["Project", "Cycle", "ProjectMilestone"]), id: z.string() }), (server, { type, id }, signal) => progressOf(server, type, id, signal));
  const setApproval = handler({
    name: "set-asking",
    inputSchema: z.object({ tool: z.enum(CHANGES), needed: z.boolean() }),
    outputSchema: z.object({ unasked: z.array(z.enum(CHANGES)) }),
    resources,
    execute: ({ tool, needed }, ctx) =>
      change(ctx, (now) => {
        const unasked = [...now.unasked.filter((one) => one !== tool), ...(needed ? [] : [tool])];
        return { state: { ...now, unasked }, result: { unasked } };
      }),
  });
  const show = defineView({
    scope: "user",
    description: "Whether a key is set, the changes made in Linear, and which are made without asking.",
    block: handler({
      name: "show",
      inputSchema: z.object({}),
      outputSchema: stateSchema.extend({ hasKey: z.boolean() }),
      resources,
      execute: (_input, ctx) => ({ ...read(ctx), hasKey: linear !== undefined }),
    }),
  });
  return defineFlow({ kind: "linear", actions: { check: { inputSchema: check.inputSchema, block: check }, list, issue, progress, setApproval: { inputSchema: setApproval.inputSchema, block: setApproval } }, views: { show } })({ id: "linear" });
}
