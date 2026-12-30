/** `fsdev serve`'s config for the goal: one flow on the framework's default resolver. */
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { createMockModelResolver } from "@flow-state-dev/testing";

const open = defineFlow({
  kind: "open",
  actions: { ping: handler({ name: "ping", inputSchema: z.object({}).passthrough(), execute: () => ({ ok: true }) }) },
})();

export default createFlowState({
  flows: [open],
  modelResolver: createMockModelResolver({}),
  stores: { default: { primary: inMemoryStores() } },
});
