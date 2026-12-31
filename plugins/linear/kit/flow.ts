/** The plugin's flow: what its page reads (`show`), and the action that asks Linear whose key it has. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { LinearProblem, type Connection } from "./connection";
import { me } from "./linear";
import { stateSchema } from "./schema";
import { read, resources } from "./store";

export function createFlow(linear: Connection) {
  const check = handler({
    name: "check",
    inputSchema: z.object({}),
    outputSchema: z.object({ name: z.string().nullable(), problem: z.string().nullable() }),
    execute: async (_input, ctx) => {
      try {
        return { name: (await me(linear, ctx.signal)).name, problem: null };
      } catch (error) {
        if (error instanceof LinearProblem) return { name: null, problem: error.message };
        throw error;
      }
    },
  });
  const show = defineView({
    scope: "user",
    description: "Whether a key is set, and the changes made in Linear.",
    block: handler({
      name: "show",
      inputSchema: z.object({}),
      outputSchema: stateSchema.extend({ hasKey: z.boolean(), host: z.string() }),
      resources,
      execute: (_input, ctx) => ({ ...read(ctx), hasKey: linear.hasKey(), host: linear.host }),
    }),
  });
  return defineFlow({ kind: "linear", actions: { check: { inputSchema: check.inputSchema, block: check } }, views: { show } })({ id: "linear" });
}
