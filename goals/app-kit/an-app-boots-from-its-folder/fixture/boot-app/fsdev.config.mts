/** The same app for `fsdev dev --app`: one flow that answers which planted names reached its process. */
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";

const boot = defineFlow({
  kind: "boot",
  actions: {
    info: {
      inputSchema: z.object({}).passthrough(),
      block: handler({
        name: "info",
        inputSchema: z.object({}).passthrough(),
        execute: () => ({
          title: "from fsdev",
          pid: process.pid,
          refused: Object.entries(process.env).filter(([, value]) => value?.startsWith("goal-refused-")).map(([name]) => name),
          local: process.env.GOAL_LOCAL_ONLY ?? null,
        }),
      }),
    },
  },
})();

export default createFlowState({ flows: [boot], stores: { default: { primary: inMemoryStores() } } });
