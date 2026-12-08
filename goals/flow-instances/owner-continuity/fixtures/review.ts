/**
 * One collection definition, instantiated twice by the goal. Each instance
 * writes the marker it was created with into session state, so a later read
 * says which copy actually ran.
 */
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";

export const REVIEW_KIND = "review";

const inputSchema = z.object({});
const markerConfig = z.object({ marker: z.string() });

export const reviewDefinition = defineFlow({
  kind: REVIEW_KIND,
  cardinality: "collection",
  configSchema: markerConfig,
  actions: {
    run: {
      inputSchema,
      block: handler({
        name: "review-run",
        inputSchema,
        outputSchema: z.object({ marker: z.string() }),
        flowConfigSchema: markerConfig,
        execute: async (_input, ctx) => {
          const { marker } = ctx.flow.config;
          await ctx.session.patchState({ marker });
          return { marker };
        },
      }),
    },
  },
  session: {
    stateSchema: z.object({ marker: z.string().nullable().default(null) }),
  },
});

/** A registered copy of `review` that records `marker` on every run. */
export function reviewInstance(id: string, marker: string) {
  return reviewDefinition({ id, config: { marker } });
}
