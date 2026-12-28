/**
 * A tool limit stops the tool's own work and nothing it started on purpose in
 * the background: a `.sideChain()` a tool dispatches keeps the request's
 * background signal, so the limit that aborts the tool's attempt leaves it
 * running to its end.
 */
import { defineFlow, generator, handler, sequencer } from "@flow-state-dev/core";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { GeneratorModel, GeneratorModelCallOptions, GeneratorModelResult } from "@flow-state-dev/core";
import { z } from "zod";
import { describe, expect, it } from "vitest";
import { runAction } from "../src";
import { createInMemoryStores } from "../src/host";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Calls `toolName` on its first step and answers on its second. */
function callsToolOnce(toolName: string): GeneratorModel {
  const seen: GeneratorModelCallOptions[] = [];
  return {
    modelId: "step-model",
    async generate() {
      throw new Error("legacy generate must not be called");
    },
    async generateStep(options): Promise<GeneratorModelResult> {
      seen.push(options);
      return seen.length === 1
        ? { toolCalls: [{ toolCallId: "c1", toolName, args: {} }], finishReason: "tool-calls" }
        : { text: "answered", finishReason: "stop" };
    },
  };
}

describe("a tool limit and the tool's background work", () => {
  it("aborts the tool's attempt and leaves the side chain it started running to its end", async () => {
    const background = { finished: false, abortedWhenDone: undefined as boolean | undefined };
    const toolAttempt = { aborted: false };
    const record = handler({
      name: "record",
      inputSchema: z.any(),
      execute: async (_input, ctx) => {
        await sleep(300);
        background.abortedWhenDone = ctx.signal?.aborted === true;
        background.finished = true;
      },
    });
    const hang = handler({
      name: "hang",
      inputSchema: z.any(),
      execute: (_input, ctx) =>
        new Promise((_resolve, reject) =>
          ctx.signal!.addEventListener("abort", () => {
            toolAttempt.aborted = true;
            reject(ctx.signal!.reason);
          }),
        ),
    });
    const tool = sequencer({ name: "work", inputSchema: z.any(), description: "Starts background work, then hangs." })
      .sideChain(record)
      .step(hang);
    const chat = generator({ name: "chat", model: callsToolOnce("work"), prompt: "p", tools: [tool] });
    const flow = defineFlow({
      kind: "tool-limit-side-chain",
      tools: { defaults: { timeoutMs: 100 } },
      actions: { run: { inputSchema: z.any(), block: chat } },
    })();

    const stores = createInMemoryStores();
    const result = await runAction({
      orgId: DEFAULT_ORG_ID,
      flow: flow as never,
      actionName: "run",
      input: {},
      userId: "u1",
      sessionId: "s1",
      stores,
      runtimeConfig: {},
    });
    await sleep(500);

    const items = (await stores.request.get(result.requestId!))?.items ?? [];
    const toolOutput = items.find((i) => i.type === "tool_output") as { error?: unknown; output?: unknown } | undefined;
    expect(JSON.stringify(toolOutput)).toContain('tool \\"work\\" timed out after 0.1s');
    expect(toolAttempt.aborted).toBe(true);
    expect(background).toEqual({ finished: true, abortedWhenDone: false });
  });
});
