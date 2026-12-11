/**
 * Every model call carries the run's principal to the resolver.
 *
 * A host that serves more than one principal resolves each call with that
 * principal's keys and refuses a call that names none (the app kit's
 * multi-principal resolver). The engine is the one place that knows the run's
 * verified identity, so it must hand it over on every call; a call that went
 * without it would either fail or fall back to the process's keys.
 */
import { defineFlow, generator, DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { ModelResolver } from "@flow-state-dev/core/types";
import type { ResolveModelCallOptions } from "@flow-state-dev/core";
import { createMockModelResolver } from "@flow-state-dev/testing";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { runAction } from "../src";
import { createInMemoryStores } from "../src/host";

describe("a model call's principal", () => {
  it("is the run's userId and orgId", async () => {
    const mock = createMockModelResolver({});
    const seen: (ResolveModelCallOptions | undefined)[] = [];
    const resolver = Object.assign(
      (modelId: string, blockName?: string, options?: ResolveModelCallOptions) => {
        seen.push(options);
        return mock(modelId, blockName, options);
      },
      { resolveId: (id: string) => mock.resolveId(id) },
    ) as ModelResolver;
    const flow = defineFlow({
      kind: "principal-call",
      actions: {
        reply: generator({ name: "replier", model: "test/model", inputSchema: z.any(), prompt: "hi" }),
      },
    })({ id: "principal-call" });

    await runAction({
      sessionId: oneOffSessionId(),
      orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "reply",
      input: {},
      userId: "alice",
      stores: createInMemoryStores(),
      runtimeConfig: { modelResolver: resolver },
    });

    expect(seen.length).toBeGreaterThan(0);
    for (const options of seen) expect(options?.principal).toEqual({ userId: "alice", orgId: DEFAULT_ORG_ID });
  });
});
