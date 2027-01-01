/** The plugin's flow: what its panels read (`show`), the user's pins, and what the panels and the cards ask Linear for. None of it changes Linear. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { Connector } from "@flow-state-dev/tools/connectors";
import type { MCPManager } from "@flow-state-dev/tools/mcp";
import { z } from "zod";
import { issueOf, issuesOf, listOf, MOST_LISTED, progressOf, querySchema } from "./cards";
import { MOST_PINS, pinSchema, stateSchema } from "./schema";
import { change, read, resources } from "./store";

export function createFlow({ server: linear, connect }: Connector) {
  const reader = <I extends z.ZodType, O>(name: string, inputSchema: I, ask: (server: MCPManager, input: z.infer<I>, signal?: AbortSignal) => Promise<O>) => ({
    inputSchema,
    block: handler({
      name,
      inputSchema,
      execute: async (input: z.infer<I>, ctx) => {
        const problem = await connect();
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
  const pinned = reader("pinned", z.object({ ids: z.array(z.string()).max(MOST_PINS) }), (server, { ids }, signal) => issuesOf(server, ids, signal));
  const pin = handler({
    name: "pin",
    inputSchema: pinSchema.extend({ on: z.boolean() }),
    resources,
    execute: ({ on, ...issue }, ctx) =>
      change(ctx, (now) => {
        const others = now.pins.filter((one) => one.id !== issue.id);
        if (on && others.length >= MOST_PINS) throw new Error(`${MOST_PINS} issues are pinned already. Unpin one first.`);
        return { state: { ...now, pins: on ? [issue, ...others] : others }, result: { pinned: on } };
      }),
  });
  const show = defineView({
    scope: "user",
    description: "Whether a key is set, the changes made in Linear, and the issues the user pinned.",
    block: handler({
      name: "show",
      inputSchema: z.object({}),
      outputSchema: stateSchema.extend({ hasKey: z.boolean() }),
      resources,
      execute: (_input, ctx) => ({ ...read(ctx), hasKey: linear !== undefined }),
    }),
  });
  return defineFlow({ kind: "linear", actions: { list, issue, progress, pinned, pin: { inputSchema: pin.inputSchema, block: pin } }, views: { show } })({ id: "linear" });
}
