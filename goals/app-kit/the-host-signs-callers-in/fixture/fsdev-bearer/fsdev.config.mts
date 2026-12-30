/** `fsdev serve`'s config for the goal: one flow behind a bearer secret, from the environment. */
import { z } from "zod";
import { defineFlow, handler } from "@flow-state-dev/core";
import { createBearerSecretPrincipalResolver, createFlowState, inMemoryStores } from "@flow-state-dev/engine";
import { createMockModelResolver } from "@flow-state-dev/testing";

const secured = defineFlow({
  kind: "secured",
  actions: { ping: handler({ name: "ping", inputSchema: z.object({}).passthrough(), execute: () => ({ ok: true }) }) },
})();

export default createFlowState({
  flows: [secured],
  modelResolver: createMockModelResolver({}),
  stores: { default: { primary: inMemoryStores() } },
  resolvePrincipal: createBearerSecretPrincipalResolver({ secret: process.env.GOAL_BEARER_SECRET ?? "", principal: { userId: "service", orgId: "goal-org" }, requireBearer: true }),
});
