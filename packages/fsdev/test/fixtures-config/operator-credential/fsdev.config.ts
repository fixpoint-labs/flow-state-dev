/**
 * Test fixture: an app whose one user is the operator, behind an operator
 * credential. `fsdev dev` prints a link carrying it and never writes it into a
 * page; a caller without it is refused.
 */
import { createFlowState } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { operatorCredential } from "@flow-state-dev/node";
import { createMockModelResolver } from "@flow-state-dev/testing";
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";

const pingFlow = defineFlow({
  kind: "ping",
  actions: {
    ping: handler({
        name: "ping",
        inputSchema: z.object({}).passthrough(),
        execute: () => undefined,
      }),
  },
})();

export default createFlowState({
  flows: [pingFlow],
  modelResolver: createMockModelResolver({}),
  stores: { default: { primary: { capabilities: ["primary"], resolve: () => Promise.resolve(createInMemoryStores()) } } },
  ...operatorCredential({ userId: "owner", orgId: "org_fixture" }),
});
