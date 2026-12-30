/**
 * The AI SDK adapter on a cut-off answer: a streamed call whose finish reason
 * is `interrupted` (the provider's stream ended with no completion signal) is
 * a provider failure, not a whole answer. `streamStep` clears it with
 * `step_reset` and asks once more while nothing ran inside the call; the
 * legacy `stream` path fails with no retry. A `length` or `content-filter`
 * finish still completes.
 *
 * Real `streamText` over the SDK's mock language model.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { wrapAiSdkModel } from "../../src/models";
import { attemptUsageOf, isNoRestart } from "../../src/models/step-attempt";
import { isRetryableError } from "../../src/models/retry-rules";
import { isCutOffAnswer } from "../../src/errors/cut-off-answer";

const usage = {
  inputTokens: { total: 7, noCache: 7, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 2, text: 2, reasoning: undefined }
};
const finishOf = (unified: string) => ({ type: "finish", finishReason: { unified, raw: undefined }, usage });
const text = (delta: string) => [{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta }];
const CUT_OFF_MESSAGE = "The provider stopped the answer before it finished (finish reason: interrupted).";

function scriptedModel(attempts: unknown[][]) {
  let call = 0;
  return new MockLanguageModelV3({
    doStream: async () => {
      const parts = attempts[Math.min(call++, attempts.length - 1)]!;
      return {
        stream: new ReadableStream({
          start(controller) {
            for (const part of parts) controller.enqueue(part as any);
            controller.close();
          }
        })
      };
    }
  });
}

async function collect(iterable: AsyncIterable<any>) {
  const chunks: any[] = [];
  let error: unknown;
  const run = (async () => {
    try {
      for await (const chunk of iterable) chunks.push(chunk);
    } catch (err) {
      error = err;
    }
  })();
  for (let i = 0; i < 20; i++) await vi.advanceTimersByTimeAsync(1_000);
  await run;
  return { chunks, error };
}

const step = (mock: MockLanguageModelV3) =>
  collect(wrapAiSdkModel(mock).streamStep!({ messages: [{ role: "user", content: "go" }] }));
const texts = (chunks: any[]) => chunks.filter((c) => c.type === "text_delta").map((c) => c.textDelta).join("");

describe("AI SDK adapter — cut-off answer", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.spyOn(console, "warn").mockImplementation(() => {});
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("retries a cut-off step once, with step_reset, and the retry's answer is the reply", async () => {
    const mock = scriptedModel([
      [...text("The answer is half"), finishOf("interrupted")],
      [...text("The whole answer."), finishOf("stop")]
    ]);
    const { chunks, error } = await step(mock);

    expect(error).toBeUndefined();
    expect(mock.doStreamCalls).toHaveLength(2);
    const types = chunks.map((c) => c.type);
    expect(types.filter((t) => t === "step_reset")).toHaveLength(1);
    expect(texts(chunks.slice(types.indexOf("step_reset") + 1))).toBe("The whole answer.");
    expect(chunks.at(-1)?.fullResult?.text).toBe("The whole answer.");
    // The withdrawn attempt's usage is carried, so it is counted.
    expect(chunks.find((c) => c.type === "step_reset")?.usage).toMatchObject({ promptTokens: 7, completionTokens: 2 });
  });

  it("fails the step with the cut-off named when the retry is cut off too", async () => {
    const mock = scriptedModel([
      [...text("half one"), finishOf("interrupted")],
      [...text("half two"), finishOf("interrupted")]
    ]);
    const { chunks, error } = await step(mock);

    expect(mock.doStreamCalls).toHaveLength(2);
    expect((error as Error)?.name).toBe("ModelStreamError");
    expect((error as Error).message).toBe(CUT_OFF_MESSAGE);
    expect(isCutOffAnswer((error as Error).cause)).toBe(true);
    // Retryable, so a fallback list applies its own rules to it.
    expect(isRetryableError(error)).toBe(true);
    expect(chunks.some((c) => c.type === "finish")).toBe(false);
    expect(attemptUsageOf(error)).toMatchObject({ promptTokens: 7 });
  });

  it("retries a stream that was cut off before any text", async () => {
    const mock = scriptedModel([[finishOf("interrupted")], [...text("ok"), finishOf("stop")]]);
    const { error } = await step(mock);
    expect(error).toBeUndefined();
    expect(mock.doStreamCalls).toHaveLength(2);
  });

  it("does not retry a cut-off step once something ran inside it", async () => {
    const mock = scriptedModel([
      [
        { type: "tool-call", toolCallId: "ws_1", toolName: "web_search", input: "{}", providerExecuted: true },
        { type: "tool-result", toolCallId: "ws_1", toolName: "web_search", result: { hits: 1 }, providerExecuted: true },
        ...text("partial"),
        finishOf("interrupted")
      ],
      [...text("never"), finishOf("stop")]
    ]);
    const { chunks, error } = await step(mock);

    expect(mock.doStreamCalls).toHaveLength(1);
    expect((error as Error)?.message).toBe(CUT_OFF_MESSAGE);
    expect(isNoRestart(error)).toBe(true);
    expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
  });

  it("fails the legacy stream path on a cut-off, with no retry", async () => {
    const mock = scriptedModel([[...text("partial"), finishOf("interrupted")], [...text("never"), finishOf("stop")]]);
    const { chunks, error } = await collect(wrapAiSdkModel(mock).stream!({ messages: [{ role: "user", content: "go" }] }));

    expect(mock.doStreamCalls).toHaveLength(1);
    expect((error as Error)?.message).toBe(CUT_OFF_MESSAGE);
    expect(chunks.some((c) => c.type === "step_reset" || c.type === "finish")).toBe(false);
  });

  it.each(["length", "content-filter"])("completes a step that finished on %s", async (reason) => {
    const mock = scriptedModel([[...text("Stopped here"), finishOf(reason)]]);
    const { chunks, error } = await step(mock);

    expect(error).toBeUndefined();
    expect(mock.doStreamCalls).toHaveLength(1);
    expect(chunks.at(-1)).toMatchObject({ type: "finish", finishReason: reason });
  });
});
