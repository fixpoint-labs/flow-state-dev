/**
 * The AI SDK adapter's mid-answer retry (FIX-3375): a provider error part
 * after the step started streaming is retried once, on the step path, when
 * the provider marks it retryable and nothing ran inside the failed attempt.
 * Between the attempts the adapter yields `step_reset`, so the generator can
 * take the half answer back. An error part that is not retried ends the call
 * with a `ModelStreamError` naming the provider's error, instead of a normal
 * finish that would pass the half answer off as the reply.
 *
 * Real `streamText` over the SDK's mock language model: the error parts take
 * the SDK's own path (normalized to a `StreamProviderError`).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { wrapAiSdkModel } from "../../src/models";
import { attemptUsageOf, isNoRestart } from "../../src/models/step-attempt";

const usage = {
  inputTokens: { total: 7, noCache: 7, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 2, text: 2, reasoning: undefined }
};
const finishStop = { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage };
const finishError = { type: "finish", finishReason: { unified: "error", raw: undefined }, usage };
const overloaded = { type: "error", error: { message: "server overloaded", code: "overloaded", isRetryable: true } };
const invalid = { type: "error", error: { message: "invalid request", code: "invalid_request_error", isRetryable: false } };

function streamOf(parts: unknown[]) {
  return {
    stream: new ReadableStream({
      start(controller) {
        for (const part of parts) controller.enqueue(part as any);
        controller.close();
      }
    })
  };
}

/** A model whose Nth stream call sends the Nth part list. */
function scriptedModel(attempts: unknown[][]) {
  let call = 0;
  return new MockLanguageModelV3({
    doStream: async () => streamOf(attempts[Math.min(call++, attempts.length - 1)]!)
  });
}

async function collectStep(model: ReturnType<typeof wrapAiSdkModel>, options: Record<string, unknown> = {}) {
  const chunks: any[] = [];
  let error: unknown;
  const run = (async () => {
    try {
      for await (const chunk of model.streamStep!({ messages: [{ role: "user", content: "go" }], ...options })) {
        chunks.push(chunk);
      }
    } catch (err) {
      error = err;
    }
  })();
  // The retry waits before its second call; let the fake clock run it out.
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(1_000);
  await run;
  return { chunks, error };
}

const texts = (chunks: any[]) => chunks.filter((c) => c.type === "text_delta").map((c) => c.textDelta).join("");

describe("AI SDK adapter — mid-answer provider error", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("retries a retryable error once, with step_reset between the attempts", async () => {
    const mock = scriptedModel([
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "partial" }, overloaded, finishError],
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "Final answer." }, finishStop]
    ]);
    const { chunks, error } = await collectStep(wrapAiSdkModel(mock));

    expect(error).toBeUndefined();
    expect(mock.doStreamCalls).toHaveLength(2);
    const types = chunks.map((c) => c.type);
    expect(types.indexOf("step_reset")).toBeGreaterThan(types.indexOf("text_delta"));
    expect(types.filter((t) => t === "step_reset")).toHaveLength(1);
    // What streamed after the reset is the answer, and only it.
    const afterReset = chunks.slice(types.indexOf("step_reset") + 1);
    expect(texts(afterReset)).toBe("Final answer.");
    expect(chunks.at(-1)?.type).toBe("finish");
    expect(chunks.at(-1)?.fullResult?.text).toBe("Final answer.");
  });

  it("carries the withdrawn attempt's usage on step_reset, so it can be counted", async () => {
    const mock = scriptedModel([
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "partial" }, overloaded, finishError],
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "ok" }, finishStop]
    ]);
    const { chunks } = await collectStep(wrapAiSdkModel(mock));
    const reset = chunks.find((c) => c.type === "step_reset");
    expect(reset?.usage).toMatchObject({ promptTokens: 7, completionTokens: 2 });
  });

  it("fails with the error named when the retry fails too, and says what it spent", async () => {
    const mock = scriptedModel([
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "half one" }, overloaded, finishError],
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "half two" }, overloaded, finishError]
    ]);
    const { chunks, error } = await collectStep(wrapAiSdkModel(mock));

    expect(mock.doStreamCalls).toHaveLength(2);
    expect((error as Error)?.name).toBe("ModelStreamError");
    expect((error as Error).message).toMatch(/server overloaded/);
    expect(chunks.filter((c) => c.type === "step_reset")).toHaveLength(1);
    expect(chunks.some((c) => c.type === "finish")).toBe(false);
    expect(attemptUsageOf(error)).toMatchObject({ promptTokens: 7 });
  });

  it("does not retry an error the provider marks not retryable", async () => {
    const mock = scriptedModel([
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "partial" }, invalid, finishError],
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "never" }, finishStop]
    ]);
    const { chunks, error } = await collectStep(wrapAiSdkModel(mock));

    expect(mock.doStreamCalls).toHaveLength(1);
    expect((error as Error)?.name).toBe("ModelStreamError");
    expect((error as Error).message).toMatch(/invalid request/);
    expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
    expect(texts(chunks)).toBe("partial");
  });

  it("retries a step that had only started a tool call", async () => {
    const mock = scriptedModel([
      [
        { type: "tool-input-start", id: "call_1", toolName: "lookup" },
        { type: "tool-input-delta", id: "call_1", delta: '{"q":' },
        overloaded,
        finishError
      ],
      [{ type: "tool-call", toolCallId: "call_1", toolName: "lookup", input: '{"q":"x"}' }, { ...finishStop, finishReason: { unified: "tool-calls", raw: undefined } }]
    ]);
    const { chunks, error } = await collectStep(wrapAiSdkModel(mock), {
      tools: [{ name: "lookup", description: "look", parameters: z.object({ q: z.string() }) }]
    });
    expect(error).toBeUndefined();
    expect(mock.doStreamCalls).toHaveLength(2);
    expect(chunks.some((c) => c.type === "step_reset")).toBe(true);
  });

  it("does not restart a step once something ran inside it, and marks the error so no fallback restarts it either", async () => {
    const mock = scriptedModel([
      [
        { type: "tool-call", toolCallId: "ws_1", toolName: "web_search", input: "{}", providerExecuted: true },
        { type: "tool-result", toolCallId: "ws_1", toolName: "web_search", result: { hits: 1 }, providerExecuted: true },
        { type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "partial" },
        overloaded,
        finishError
      ],
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "never" }, finishStop]
    ]);
    const { chunks, error } = await collectStep(wrapAiSdkModel(mock));

    expect(mock.doStreamCalls).toHaveLength(1);
    expect((error as Error)?.name).toBe("ModelStreamError");
    expect(isNoRestart(error)).toBe(true);
    expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
  });

  it("does not restart a step after a provider-run tool failed inside it", async () => {
    const mock = scriptedModel([
      [
        { type: "tool-call", toolCallId: "ws_1", toolName: "web_search", input: "{}", providerExecuted: true },
        { type: "tool-result", toolCallId: "ws_1", toolName: "web_search", result: { error: "blocked" }, isError: true, providerExecuted: true },
        { type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "partial" },
        overloaded,
        finishError
      ],
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "never" }, finishStop]
    ]);
    const { chunks, error } = await collectStep(wrapAiSdkModel(mock));

    expect(mock.doStreamCalls).toHaveLength(1);
    expect(isNoRestart(error)).toBe(true);
    expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
  });

  it("stops waiting and does not retry when the request is cancelled during the wait", async () => {
    const mock = scriptedModel([
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "partial" }, overloaded, finishError],
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "never" }, finishStop]
    ]);
    const controller = new AbortController();
    const chunks: any[] = [];
    let error: unknown;
    const run = (async () => {
      try {
        for await (const chunk of wrapAiSdkModel(mock).streamStep!({
          messages: [{ role: "user", content: "go" }],
          signal: controller.signal
        })) {
          chunks.push(chunk);
        }
      } catch (err) {
        error = err;
      }
    })();
    await vi.advanceTimersByTimeAsync(100);
    controller.abort();
    await vi.advanceTimersByTimeAsync(5_000);
    await run;

    expect(mock.doStreamCalls).toHaveLength(1);
    expect(error).toBeDefined();
    expect(String((error as Error).name ?? error)).toMatch(/abort/i);
    expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
    // The failed attempt was billed: what it spent rides on the abort, so it is counted.
    expect(attemptUsageOf(error)).toMatchObject({ promptTokens: 7, completionTokens: 2 });
  });

  it("ends the multi-step stream path with a ModelStreamError too, without a retry", async () => {
    const mock = scriptedModel([
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "partial" }, overloaded, finishError],
      [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "never" }, finishStop]
    ]);
    const chunks: any[] = [];
    let error: unknown;
    try {
      for await (const chunk of wrapAiSdkModel(mock).stream!({ messages: [{ role: "user", content: "go" }] })) {
        chunks.push(chunk);
      }
    } catch (err) {
      error = err;
    }
    expect(mock.doStreamCalls).toHaveLength(1);
    expect((error as Error)?.name).toBe("ModelStreamError");
    expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
  });
});
