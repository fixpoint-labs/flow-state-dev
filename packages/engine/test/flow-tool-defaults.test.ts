/**
 * A flow's `tools.defaults` reach the tool calls of every generator that runs
 * in it, wherever the generator sits, and leave the generator itself as its
 * author built it.
 */
import { defineFlow, defineMixin, generator, handler, router, sequencer, DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { BlockDefinition, GeneratorModel } from "@flow-state-dev/core/types";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { runAction } from "../src";
import { createInMemoryStores } from "../src/host";

type AnyBlock = BlockDefinition<any, any>;

/** Calls its first tool, then answers with what the tool returned. */
function callsFirstTool(prompts: string[] = []): GeneratorModel {
  return {
    modelId: "model",
    async generate(options) {
      prompts.push(JSON.stringify(options.messages));
      const tool = options.tools![0]!;
      return { text: String(await tool.execute!({})) };
    },
  };
}

/** A tool that throws on its first call: one retry is what makes it succeed. */
function flakyTool() {
  let calls = 0;
  return handler({
    name: "flaky",
    inputSchema: z.any(),
    execute: () => {
      calls += 1;
      if (calls === 1) throw new Error("flaky");
      return "ran";
    },
  });
}

async function runWithDefaults(block: AnyBlock) {
  return runAction({
    orgId: DEFAULT_ORG_ID,
    flow: defineFlow({
      kind: "tool-defaults",
      tools: { defaults: { retry: { maxAttempts: 2, baseDelayMs: 0 } } },
      actions: { run: { block, inputSchema: z.any() } },
    })(),
    actionName: "run",
    input: {},
    requestId: "req_defaults",
    userId: "user_1",
    sessionId: "sess_1",
    stores: createInMemoryStores(),
    runtimeConfig: {},
  });
}

const places: Record<string, (chat: AnyBlock) => AnyBlock> = {
  "the action's root block": (chat) => chat,
  "a sequencer step": (chat) => sequencer({ name: "seq", inputSchema: z.any() }).step(chat),
  "a router branch": (chat) => router({ name: "route", inputSchema: z.any(), routes: [chat], execute: () => chat }),
  "another generator's tool": (chat) =>
    generator({ name: "outer", inputSchema: z.any(), model: callsFirstTool(), prompt: "p", tools: [chat] }),
};

describe("a flow's tool defaults", () => {
  it.each(Object.keys(places))("retry the tool, not the generator, when the generator is %s", async (place) => {
    const prompts: string[] = [];
    const chat = generator({ name: "chat", inputSchema: z.any(), model: callsFirstTool(prompts), prompt: "p", tools: [flakyTool()] });

    const result = await runWithDefaults(places[place]!(chat));

    expect(result.error).toBeUndefined();
    expect(result.output).toBe("ran");
    expect(prompts).toHaveLength(1);
  });

  it("keep the mapper of a generator's .connectOutput() copy", async () => {
    const chat = generator({ name: "chat", inputSchema: z.any(), model: callsFirstTool(), prompt: "p", tools: [flakyTool()] });

    const result = await runWithDefaults(chat.connectOutput((text: string) => ({ mapped: text })));

    expect(result.output).toEqual({ mapped: "ran" });
  });

  it("send a mixin's context to the model once", async () => {
    const prompts: string[] = [];
    const tone = defineMixin({
      name: "tone",
      presets: { default: ["plain"], plain: { context: [() => "Speak plainly."] } },
    });
    const chat = generator({
      name: "chat",
      inputSchema: z.any(),
      model: callsFirstTool(prompts),
      prompt: "p",
      tools: [flakyTool()],
      uses: [tone],
    });

    await runWithDefaults(chat);

    expect(prompts[0]!.split("Speak plainly.")).toHaveLength(2);
  });
});
