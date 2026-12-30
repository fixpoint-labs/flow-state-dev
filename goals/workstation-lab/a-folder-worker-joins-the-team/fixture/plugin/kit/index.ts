/**
 * The goal's plugin kit: one flow that answers with the greeting its settings hold
 * (`settings.json` → `plugins.team-extras`), so the goal can tell the kit loaded with the value its
 * settings page saved.
 */
import { z } from "zod";
import { defineFlow, defineKit, handler } from "@flow-state-dev/core";

export default defineKit({
  name: "team-extras",
  config: z.object({ greeting: z.string().optional() }),
  install: ({ config }) => ({
    flows: [
      defineFlow({
        kind: "team-extras",
        actions: {
          ask: handler({ name: "ask", inputSchema: z.object({}).passthrough(), execute: () => ({ greeting: config?.greeting ?? null }) }),
        },
      } as never)(),
    ],
  }),
});
