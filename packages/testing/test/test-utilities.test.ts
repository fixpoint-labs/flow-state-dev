import { describe, expect, it } from "vitest";
import { z } from "zod";
import { defineCapability, defineFlow, defineResource, generator, handler, router, sequencer } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import {
  mockGenerator,
  testBlock,
  testFlow,
  testItems,
  snapshotTrace
} from "../src";

// The engine parses an action's input asynchronously; a block's own input, synchronously.
const passthroughSchema = {
  safeParse: (input: unknown) => ({ success: true as const, data: input }),
  safeParseAsync: async (input: unknown) => ({ success: true as const, data: input })
};

describe("testing utilities", () => {
  it("testBlock executes block and records state changes", async () => {
    const increment = handler({
      name: "increment",
      sessionStateSchema: z.object({ count: z.number().default(0) }),
      execute: async (input: { amount: number }, ctx) => {
        await ctx.session.incState({ count: input.amount });
        return { ok: true };
      }
    });

    const result = await testBlock(increment, {
      input: { amount: 2 },
      session: { state: { count: 1 } }
    });

    expect(result.error).toBeNull();
    expect(result.output).toEqual({ ok: true });
    expect(result.state.session.count).toBe(3);
    expect(result.stateChanges.some((change) => change.operation === "incState")).toBe(true);
  });

  it("fills missing scope fields from a child handler and its capability", async () => {
    const pins = defineCapability({
      name: "pins",
      userStateSchema: z.object({ pinned: z.array(z.string()).default([]) })
    });
    const read = handler({
      name: "read-state",
      inputSchema: z.object({}),
      uses: [pins],
      sessionStateSchema: z.object({ count: z.number().default(32), mode: z.string().default("auto") }),
      orgStateSchema: z.object({ active: z.boolean().default(true) }),
      execute: (_input, ctx) => ({
        count: ctx.session.state.count,
        mode: ctx.session.state.mode,
        pinned: ctx.user.state.pinned,
        active: ctx.org?.state.active
      })
    });
    const pipeline = sequencer({ name: "inspect", inputSchema: read.inputSchema }).step(read);

    const fresh = await testBlock(pipeline, { input: {} });
    expect(fresh.error).toBeNull();
    expect(fresh.output).toEqual({ count: 32, mode: "auto", pinned: [], active: true });

    const seeded = await testBlock(pipeline, {
      input: {},
      session: { state: { count: 0, other: "keep" } },
      user: { state: { pinned: ["first"] } },
      org: { state: { active: false } }
    });
    expect(seeded.error).toBeNull();
    expect(seeded.output).toEqual({ count: 0, mode: "auto", pinned: ["first"], active: false });
    expect(seeded.state.session.other).toBe("keep");

    // A hand-built instance contributes the flow's own schema alongside the block's.
    const flow: FlowInstance = {
      id: "hand-built",
      kind: "hand-built",
      cardinality: "singleton",
      actions: {},
      config: {},
      requireUser: true,
      isolateUserState: false,
      isolateOrgState: false,
      flowLevelResourceKeys: new Set(),
      session: { stateSchema: z.object({ label: z.string().default("supplied") }) }
    };
    const supplied = await testBlock(pipeline, { flow, input: {}, session: { state: { count: 8 } } });
    expect(supplied.error).toBeNull();
    expect(supplied.output).toEqual({ count: 8, mode: "auto", pinned: [], active: true });
    expect(supplied.state.session.label).toBe("supplied");
    expect(flow.scopeStateSchemas).toBeUndefined();
  });

  it("registers a block's declared resources so ctx.resources is wired without explicit seeding", async () => {
    // Regression: testBlock ran a block that declared a resource on
    // its `resources:` slot without registering it, so `ctx.resources.X` was
    // undefined and writing to it threw "Cannot read properties of undefined
    // (reading 'setState')". Production wires it via flow.resources collected from
    // the block's declaredResources; the harness must mirror that. This is the gap
    // that made round-robin / debate / routed-specialists fail in the benchmark.
    const ledger = defineResource({
      scope: "session",
      stateSchema: z.object({ entries: z.array(z.string()).default([]) }),
      writable: true
    });

    const record = handler({
      name: "record",
      resources: { ledger },
      execute: async (input: { note: string }, ctx) => {
        // Throws unless ctx.resources.ledger was registered from declaredResources.
        await ctx.resources.ledger.setState({ entries: [input.note] });
        return { ok: true };
      }
    });

    const result = await testBlock(record, { input: { note: "hello" } });

    expect(result.error).toBeNull();
    expect(result.output).toEqual({ ok: true });
  });

  it("testFlow executes one flow action end-to-end", async () => {
    const flow = defineFlow({
      kind: "test-flow",
      requireUser: true,
      actions: {
        run: {
          inputSchema: passthroughSchema as any,
          block: handler({
            name: "echo",
            execute: (input: { value: string }) => ({ echoed: input.value })
          })
        }
      }
    })();

    const result = await testFlow({
      flow,
      action: "run",
      input: { value: "hello" },
      userId: "user_1"
    });

    expect(result.status).toBe("completed");
    expect(result.output).toEqual({ echoed: "hello" });
  });

  it("testFlow supports generator mocking by block-name and model-id", async () => {
    const chat = generator({
      name: "chat-generator",
      model: "openai/gpt-4o-mini",
      prompt: "Reply to the user",
      outputSchema: passthroughSchema as any
    });
    const fallback = generator({
      name: "fallback-generator",
      model: "openai/gpt-4o-mini",
      prompt: "Fallback",
      outputSchema: passthroughSchema as any
    });

    const flow = defineFlow({
      kind: "generator-flow",
      requireUser: true,
      actions: {
        run: {
          inputSchema: passthroughSchema as any,
          block: router({
            name: "generator-router",
            routes: [chat, fallback],
            execute: (input: { message: string }) => (input.message === "primary" ? chat : fallback)
          })
        }
      }
    })();

    const byName = mockGenerator({
      name: "chat-generator",
      script: [{ structuredOutput: { reply: "from block-name" } }]
    });
    const byModel = mockGenerator({
      name: "openai/gpt-4o-mini",
      script: [{ structuredOutput: { reply: "from model-id" } }]
    });

    const primary = await testFlow({
      flow,
      action: "run",
      input: { message: "primary" },
      userId: "user_1",
      generators: { "chat-generator": byName },
      models: { "openai/gpt-4o-mini": byModel }
    });
    expect(primary.status).toBe("completed");
    expect(primary.output).toEqual({ reply: "from block-name" });

    const secondary = await testFlow({
      flow,
      action: "run",
      input: { message: "secondary" },
      userId: "user_1",
      generators: { "chat-generator": byName },
      models: { "openai/gpt-4o-mini": byModel }
    });
    expect(secondary.status).toBe("completed");
    expect(secondary.output).toEqual({ reply: "from model-id" });
  });

  it("testFlow falls back to unmockedDefault instead of throwing on a missing mock", async () => {
    const chat = generator({
      name: "chat-generator",
      model: "openai/gpt-5.4-mini",
      prompt: "Reply to the user",
      outputSchema: passthroughSchema as any
    });

    const flow = defineFlow({
      kind: "default-flow",
      requireUser: true,
      actions: {
        run: {
          inputSchema: passthroughSchema as any,
          block: chat
        }
      }
    })();

    const result = await testFlow({
      flow,
      action: "run",
      input: { message: "hi" },
      userId: "user_1",
      // No generator/model mock provided for chat-generator.
      unmockedGeneratorPolicy: "default",
      unmockedDefault: { structuredOutput: { reply: "default reply" } }
    });

    expect(result.status).toBe("completed");
    expect(result.output).toEqual({ reply: "default reply" });
  });

  it("testFlow shares state across runs when given the same stores", async () => {
    const counter = handler({
      name: "counter",
      inputSchema: z.object({ amount: z.number() }),
      sessionStateSchema: z.object({ count: z.number().default(0) }),
      execute: async (input, ctx) => {
        await ctx.session.incState({ count: input.amount });
        return { total: ctx.session.state.count };
      }
    });

    const flow = defineFlow({
      kind: "stateful-flow",
      requireUser: true,
      actions: { run: counter }
    })();

    const stores = createInMemoryStores();
    const sessionId = "test-resume-session";

    const r1 = await testFlow({
      flow,
      action: "run",
      input: { amount: 1 },
      userId: "user_1",
      sessionId,
      stores
    });
    expect(r1.status).toBe("completed");
    expect(r1.output).toEqual({ total: 1 });

    const r2 = await testFlow({
      flow,
      action: "run",
      input: { amount: 2 },
      userId: "user_1",
      sessionId,
      stores
    });
    expect(r2.status).toBe("completed");
    // Second run sees the first run's mutation — proof that the registry
    // is shared and seeding didn't reset the session.
    expect(r2.output).toEqual({ total: 3 });

    const session = await stores.session.get(sessionId);
    expect(session?.state.count).toBe(3);
  });

  it("testItems and snapshotTrace provide deterministic assertions", () => {
    const items = [
      {
        id: "item_1",
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: "hi" }],
        status: "completed",
        requestId: "req_1",
        itemIndex: 1,
        provenance: {
          blockName: "assistant",
          blockInstanceId: "assistant_1",
          phase: "main"
        },
        ts: 1
      },
      {
        id: "item_2",
        type: "block_trace",
        blockName: "summary",
        output: { ok: true },
        status: "completed",
        requestId: "req_1",
        itemIndex: 2,
        provenance: {
          blockName: "summary",
          blockInstanceId: "summary_1",
          phase: "sideChain"
        },
        ts: 2
      }
    ] as any;

    const selector = testItems(items);
    expect(selector.messages()).toHaveLength(1);
    expect(selector.blockOutputs("summary")).toHaveLength(1);
    expect(selector.sideChain()).toHaveLength(1);

    const trace = snapshotTrace({ items, requestId: "req_1", actionName: "run" });
    expect(trace.requestId).toBe("req_1");
    expect(trace.items).toHaveLength(2);
  });
});
