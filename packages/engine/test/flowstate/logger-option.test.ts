/**
 * `createFlowState({ logger })`: the host's logger is the runtime's from the
 * start, so an action run before the host could reach `getRuntime()` (a kit's
 * start-up work) logs through it and not the console.
 */
import { describe, expect, it, vi } from "vitest";
import { defineFlow, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { createFlowState, inMemoryStores } from "../../src";

const noopFlow = defineFlow({
  kind: "noop-flow",
  actions: {
    ping: handler({ name: "ping", inputSchema: z.object({}).passthrough(), execute: () => undefined })
  }
})();

describe("createFlowState — logger", () => {
  it("is the runtime's logger, and an action's traces reach it from the first run", async () => {
    const logger = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
    const fs = createFlowState({
      flows: [noopFlow],
      stores: { default: { primary: inMemoryStores() } },
      modelResolver: (() => undefined) as never,
      logger
    });
    expect((await fs.getRuntime()).runtimeConfig.logger).toBe(logger);
    const router = await fs.getRouter();
    const res = await router.POST(
      new Request("http://localhost/api/flows/noop-flow/actions/ping", {
        method: "POST",
        headers: { "content-type": "application/json", accept: "text/event-stream" },
        body: JSON.stringify({ userId: "u_alice", sessionId: "s_one", input: {} })
      }),
      { params: { path: ["noop-flow", "actions", "ping"] } }
    );
    const reader = res.body?.getReader();
    while (reader !== undefined && !(await reader.read()).done);
    expect(logger.info.mock.calls.map(([message]) => message)).toContain("[flow-state] action execution started");
    await fs.dispose();
  });
});
