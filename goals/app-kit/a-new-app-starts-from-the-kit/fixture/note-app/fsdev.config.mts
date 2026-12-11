/** The same app for `fsdev dev --app`: its flow over an in-memory store. */
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";

const notes = defineFlow({
  kind: "notes",
  actions: {
    info: {
      inputSchema: z.object({}).passthrough(),
      block: handler({ name: "info", inputSchema: z.object({}).passthrough(), execute: () => ({ title: "from fsdev", pid: process.pid }) }),
    },
  },
})();

export default createFlowState({ flows: [notes], root: import.meta.url, stores: { default: { primary: inMemoryStores() } } });
