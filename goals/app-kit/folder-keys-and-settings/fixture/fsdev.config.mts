/**
 * The fixture app for the `fsdev run` leg: one flow whose action answers with
 * what its process environment holds after fsdev loaded its keys.
 */
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";

const probe = defineFlow({
  kind: "env-probe",
  actions: {
    read: {
      inputSchema: z.object({}).passthrough(),
      block: handler({
        name: "read",
        inputSchema: z.object({}).passthrough(),
        execute: () => ({
          local: process.env.GOAL_LOCAL_ONLY ?? null,
          key: process.env.OPENAI_API_KEY ?? null,
          allowHttp: process.env.TEAMMATES_ALLOW_HTTP ?? null,
        }),
      }),
    },
  },
})();

export default createFlowState({
  flows: [probe],
  root: import.meta.url,
  stores: { default: { primary: inMemoryStores() } },
});
