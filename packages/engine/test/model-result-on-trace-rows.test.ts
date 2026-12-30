/**
 * A model call's `block_trace` row says what the call spent and which model
 * answered, the same way wherever the block ran and whether or not it failed
 * after the model replied.
 */
import { defineFlow, generator, router, sequencer, DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { BlockTraceItem } from "@flow-state-dev/core/items";
import type { BlockDefinition, GeneratorModel, ToolsConfig } from "@flow-state-dev/core/types";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { runAction } from "../src";
import { createInMemoryStores } from "../src/host";

type AnyBlock = BlockDefinition<any, any>;

const identity = { actual: "acme/large-2", requested: "intent/reason", gateway: "acme" };
const answer = {
  usage: { promptTokens: 10, completionTokens: 5, totalTokens: 15, cacheReadInputTokens: 4, cacheCreationInputTokens: 1 },
  providerMetadata: { acme: { region: "eu" } },
};
const recorded = {
  modelUsage: {
    model: "model",
    promptTokens: 10,
    completionTokens: 5,
    totalTokens: 15,
    cacheReadTokens: 4,
    cacheCreationTokens: 1,
    providerMetadata: { acme: { region: "eu" } },
  },
  model: identity,
};

/** A generator whose model replies `{ ok }`. `ok: false` fails its schema, so it fails after the reply. */
function replies(ok: boolean, streaming: boolean): AnyBlock {
  const reply = { text: JSON.stringify({ ok }), structuredOutput: { ok }, ...answer };
  const model: GeneratorModel = {
    modelId: "model",
    async generate() {
      return { ...reply, resolvedIdentity: identity };
    },
    ...(streaming
      ? {
          async *stream() {
            yield { type: "text_delta" as const, textDelta: reply.text };
            yield { type: "finish" as const, finishReason: "stop", resolvedIdentity: identity, fullResult: reply };
          },
        }
      : {}),
  };
  return generator({
    name: "called",
    inputSchema: z.any(),
    outputSchema: z.object({ ok: z.literal(true) }),
    model,
    prompt: "p",
    repair: { mode: "fail" },
    ...(streaming ? { itemVisibility: { client: true, history: true } } : {}),
  });
}

/** A generator that calls `tool` once, then answers. */
function callsTool(tool: AnyBlock): AnyBlock {
  let steps = 0;
  const model: GeneratorModel = {
    modelId: "caller-model",
    async generate() {
      throw new Error("generateStep serves this model");
    },
    async generateStep() {
      steps += 1;
      return steps === 1
        ? { toolCalls: [{ toolCallId: "c1", toolName: tool.name, args: {} }], finishReason: "tool-calls" }
        : { text: "done", finishReason: "stop" };
    },
  };
  return generator({ name: "caller", inputSchema: z.any(), model, prompt: "p", tools: [tool] });
}

const places: Record<string, (block: AnyBlock) => AnyBlock> = {
  "action root": (block) => block,
  "sequencer step": (block) => sequencer({ name: "seq", inputSchema: z.any() }).step(block),
  "router branch": (block) => router({ name: "route", inputSchema: z.any(), routes: [block], execute: () => block }),
  "generator tool": callsTool,
};

async function run(block: AnyBlock, tools?: ToolsConfig) {
  const result = await runAction({
    orgId: DEFAULT_ORG_ID,
    flow: defineFlow({ kind: "trace-rows", actions: { run: { block, inputSchema: z.any() } }, tools })(),
    actionName: "run",
    input: {},
    requestId: "req_rows",
    userId: "user_1",
    sessionId: "sess_1",
    stores: createInMemoryStores(),
    runtimeConfig: {},
  });
  const traces = (result.items as BlockTraceItem[]).filter((i) => i.type === "block_trace");
  return traces.filter((trace) => trace.blockName === "called");
}

describe.each(Object.keys(places))("a generator run as: %s", (place) => {
  it.each([
    ["completed", false],
    ["failed", false],
    ["completed", true],
    ["failed", true],
  ] as const)("records its spend and the model that answered when it %s (streaming: %s)", async (status, streaming) => {
    const [trace] = await run(places[place]!(replies(status === "completed", streaming)));

    expect(trace).toMatchObject({ status, ...recorded });
  });
});

/**
 * A model that ignores its signal still answers after the tool limit ended its attempt. That late answer
 * must not land on the row of the retry that replaced it. The retry's model names nobody, so a name on
 * its row could only be the late one's.
 */
it("keeps a timed-out attempt's late answer off the row of its retry", async () => {
  const text = JSON.stringify({ ok: true });
  let calls = 0;
  let lateAnswer!: () => void;
  const late = new Promise<void>((resolve) => (lateAnswer = resolve));
  const model: GeneratorModel = {
    modelId: "model",
    async generate() {
      calls += 1;
      const reply = { text, structuredOutput: { ok: true }, ...answer };
      if (calls === 1) {
        await late;
        return { ...reply, resolvedIdentity: { actual: "acme/too-late" } };
      }
      lateAnswer();
      await new Promise((resolve) => setTimeout(resolve, 5));
      return reply;
    },
  };
  const called = generator({ name: "called", inputSchema: z.any(), outputSchema: z.object({ ok: z.boolean() }), model, prompt: "p" });

  const traces = await run(callsTool(called), { defaults: { timeoutMs: 50, retry: { maxAttempts: 2, baseDelayMs: 0 } } });

  expect(traces.map((trace) => trace.status)).toEqual(["failed", "completed"]);
  expect(traces[1]!.modelUsage).toEqual(recorded.modelUsage);
  expect(traces[1]!.model).toBeUndefined();
});
