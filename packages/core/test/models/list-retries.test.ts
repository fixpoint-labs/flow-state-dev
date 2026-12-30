/**
 * A fallback list's `maxAttemptsPerModel` is the whole count of calls one
 * failing model gets: on `generate`, `generateStep`, `stream` and
 * `streamStep`, before output and mid-answer. The list marks each call it
 * makes, and the AI SDK adapter then makes one provider call, with no retry
 * of its own under the list's. A retry after output first clears the half
 * answer (`step_reset`). These are the rules of the list's loop; the goal
 * check counts the same calls over real HTTP.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockLanguageModelV3 } from "ai/test";
import { APICallError } from "ai";
import type { GeneratorModel, GeneratorModelStreamChunk } from "../../src/types";
import { wrapAiSdkModel } from "../../src/models";
import { createFallbackModel, type FallbackModelEntry } from "../../src/models/fallbackModel";
import { Rests } from "../../src/models/move-on";
import { LIST_CALL } from "../../src/models/prepared-model";
import { attemptUsageOf, markNoRestart, setAttemptUsage } from "../../src/models/step-attempt";
import { z } from "zod";
import { generator, handler } from "../../src";
import { createMockContext, runForTest } from "../helpers";

const usage = {
  inputTokens: { total: 7, noCache: 7, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 2, text: 2, reasoning: undefined }
};
const finishStop = { type: "finish", finishReason: { unified: "stop", raw: undefined }, usage };
const finishError = { type: "finish", finishReason: { unified: "error", raw: undefined }, usage };
const overloaded = { type: "error", error: { message: "server overloaded", code: "overloaded", isRetryable: true } };
const messages = [{ role: "user", content: "go" }];

function unavailable(headers: Record<string, string> = {}): APICallError {
  return new APICallError({
    message: "service unavailable",
    url: "https://api.example.com",
    requestBodyValues: {},
    statusCode: Object.keys(headers).length > 0 ? 429 : 503,
    responseHeaders: headers
  });
}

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

async function drain(iterable: AsyncIterable<GeneratorModelStreamChunk>) {
  const chunks: GeneratorModelStreamChunk[] = [];
  let error: unknown;
  try {
    for await (const chunk of iterable) chunks.push(chunk);
  } catch (err) {
    error = err;
  }
  return { chunks, error };
}

/** Runs `work` while the fake clock runs out every wait. */
async function settled<T>(work: Promise<T>): Promise<T> {
  let done = false;
  const tracked = work.finally(() => {
    done = true;
  });
  tracked.catch(() => {});
  for (let i = 0; i < 200 && !done; i++) await vi.advanceTimersByTimeAsync(500);
  return tracked;
}

const texts = (chunks: GeneratorModelStreamChunk[]) =>
  chunks.filter((c) => c.type === "text_delta").map((c) => c.textDelta).join("");

function entry(modelId: string, model: GeneratorModel): FallbackModelEntry {
  return { modelId, providerName: modelId.split("/")[0]!, model };
}

const policy = (maxAttemptsPerModel: number) => ({ maxAttemptsPerModel, baseDelayMs: 100, maxDelayMs: 1_000 });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the AI SDK adapter, called by a list", () => {
  it("makes one provider call for a marked generate, where an unmarked one gets the SDK's retries", async () => {
    const marked = new MockLanguageModelV3({ doGenerate: async () => Promise.reject(unavailable()) });
    await expect(settled(wrapAiSdkModel(marked).generate({ messages, [LIST_CALL]: true } as any))).rejects.toThrow();
    expect(marked.doGenerateCalls).toHaveLength(1);

    const lone = new MockLanguageModelV3({ doGenerate: async () => Promise.reject(unavailable()) });
    await expect(settled(wrapAiSdkModel(lone).generate({ messages }))).rejects.toThrow();
    expect(lone.doGenerateCalls).toHaveLength(3);
  });

  it("makes one provider call for a marked streamStep: no mid-answer retry, no step_reset", async () => {
    const mock = new MockLanguageModelV3({
      doStream: async () =>
        streamOf([{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "half" }, overloaded, finishError])
    });
    const { chunks, error } = await settled(drain(wrapAiSdkModel(mock).streamStep!({ messages, [LIST_CALL]: true } as any)));
    expect(mock.doStreamCalls).toHaveLength(1);
    expect((error as Error)?.name).toBe("ModelStreamError");
    expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
  });

  it("makes one provider call for a marked streamStep that fails before output", async () => {
    const mock = new MockLanguageModelV3({ doStream: async () => Promise.reject(unavailable()) });
    const { error } = await settled(drain(wrapAiSdkModel(mock).streamStep!({ messages, [LIST_CALL]: true } as any)));
    expect(error).toBeDefined();
    expect(mock.doStreamCalls).toHaveLength(1);
  });
});

/** A real adapter over a mock model: `fail` streams for the first `failures` calls, then the answer. */
function scripted(fail: () => Promise<any>, failures = Infinity, answer = "Second model answer.") {
  let call = 0;
  return new MockLanguageModelV3({
    doStream: async () =>
      call++ < failures
        ? fail()
        : streamOf([{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: answer }, finishStop]),
    doGenerate: async () =>
      call++ < failures
        ? Promise.reject(unavailable())
        : {
            content: [{ type: "text", text: answer }],
            finishReason: { unified: "stop", raw: undefined },
            usage,
            warnings: []
          }
  });
}
const before503 = () => Promise.reject(unavailable());
const midAnswer = async () =>
  streamOf([{ type: "text-start", id: "t1" }, { type: "text-delta", id: "t1", delta: "half" }, overloaded, finishError]);

function list(first: MockLanguageModelV3, second: MockLanguageModelV3, attempts: number) {
  return createFallbackModel({
    groupName: "chat",
    models: [entry("openai/first", wrapAiSdkModel(first)), entry("openai/second", wrapAiSdkModel(second))],
    retryPolicy: policy(attempts)
  });
}

describe("a fallback list's model that keeps failing", () => {
  for (const attempts of [1, 4]) {
    it(`gets ${attempts} call(s) on streamStep before output, then the next model answers`, async () => {
      const first = scripted(before503);
      const second = scripted(before503, 0);
      const { chunks, error } = await settled(drain(list(first, second, attempts).streamStep!({ messages })));
      expect(error).toBeUndefined();
      expect(first.doStreamCalls).toHaveLength(attempts);
      expect(texts(chunks)).toBe("Second model answer.");
    });
  }

  for (const attempts of [1, 4]) {
    it(`gets ${attempts} call(s) on generate, then the next model answers`, async () => {
      const first = scripted(before503);
      const second = scripted(before503, 0);
      const result = await settled(list(first, second, attempts).generate({ messages }));
      expect(first.doGenerateCalls).toHaveLength(attempts);
      expect(result.text).toBe("Second model answer.");
    });

    it(`gets ${attempts} call(s) on a one-step stream before output, then the next model answers`, async () => {
      const first = scripted(before503);
      const second = scripted(before503, 0);
      const { chunks, error } = await settled(drain(list(first, second, attempts).stream!({ messages })));
      expect(error).toBeUndefined();
      expect(first.doStreamCalls).toHaveLength(attempts);
      expect(texts(chunks)).toBe("Second model answer.");
    });

    it(`gets ${attempts} call(s) on streamStep when its answer is cut off, then the next model answers`, async () => {
      const cutOff = async () =>
        streamOf([
          { type: "text-start", id: "t1" },
          { type: "text-delta", id: "t1", delta: "half" },
          { ...finishStop, finishReason: { unified: "interrupted", raw: undefined } }
        ]);
      const first = scripted(cutOff);
      const second = scripted(before503, 0);
      const { chunks, error } = await settled(drain(list(first, second, attempts).streamStep!({ messages })));
      expect(error).toBeUndefined();
      expect(first.doStreamCalls).toHaveLength(attempts);
      const afterLastReset = chunks.slice(chunks.map((c) => c.type).lastIndexOf("step_reset") + 1);
      expect(texts(afterLastReset)).toBe("Second model answer.");
    });

    it(`gets ${attempts} call(s) on streamStep when it fails mid-answer, each half answer cleared first`, async () => {
      const first = scripted(midAnswer);
      const second = scripted(before503, 0);
      const { chunks, error } = await settled(drain(list(first, second, attempts).streamStep!({ messages })));
      expect(error).toBeUndefined();
      expect(first.doStreamCalls).toHaveLength(attempts);
      // One reset after each half answer, so what is left after the last is the next model's answer alone.
      const types = chunks.map((c) => c.type);
      expect(types.filter((t) => t === "step_reset")).toHaveLength(attempts);
      expect(texts(chunks.slice(types.lastIndexOf("step_reset") + 1))).toBe("Second model answer.");
      // Each withdrawn attempt's usage rides on its reset, so it is counted.
      for (const reset of chunks.filter((c) => c.type === "step_reset")) expect(reset.usage).toMatchObject({ promptTokens: 7 });
    });
  }

  it("asks the same model again after a mid-answer failure, and the next model is not called once it answers", async () => {
    const first = scripted(midAnswer, 1, "Recovered answer.");
    const second = scripted(before503, 0);
    const { chunks, error } = await settled(drain(list(first, second, 3).streamStep!({ messages })));
    expect(error).toBeUndefined();
    expect(first.doStreamCalls).toHaveLength(2);
    expect(second.doStreamCalls).toHaveLength(0);
    const types = chunks.map((c) => c.type);
    expect(types.filter((t) => t === "step_reset")).toHaveLength(1);
    expect(texts(chunks.slice(types.indexOf("step_reset") + 1))).toBe("Recovered answer.");
  });

  it("names every attempt when every model fails", async () => {
    const first = scripted(before503);
    const second = scripted(before503);
    const error = await settled(list(first, second, 2).generate({ messages })).catch((err: unknown) => err);
    expect((error as Error).message.match(/openai\/first/g)).toHaveLength(2);
    expect((error as Error).message.match(/openai\/second/g)).toHaveLength(2);
  });
});

/** A model whose calls fail with `errors[i]` until they run out, then answer; each call's time is kept. */
function timedModel(errors: Error[]) {
  const times: number[] = [];
  const model: GeneratorModel = {
    modelId: "openai/first",
    async generate() {
      times.push(Date.now());
      const error = errors[times.length - 1];
      if (error !== undefined) throw error;
      return { text: "answer" };
    },
    async *streamStep() {
      times.push(Date.now());
      const error = errors[times.length - 1];
      if (error !== undefined) throw error;
      yield { type: "text_delta", textDelta: "answer" };
      yield { type: "finish", finishReason: "stop", fullResult: { text: "answer" } };
    }
  };
  return { model, times };
}

function answering(): GeneratorModel & { calls: () => number; at: () => number | undefined } {
  let calls = 0;
  let at: number | undefined;
  return {
    modelId: "openai/second",
    calls: () => calls,
    at: () => at,
    async generate() {
      calls++;
      at = Date.now();
      return { text: "second" };
    },
    async *streamStep() {
      calls++;
      at = Date.now();
      yield { type: "text_delta", textDelta: "second" };
      yield { type: "finish", finishReason: "stop", fullResult: { text: "second" } };
    }
  };
}

const gaps = (times: number[]) => times.slice(1).map((t, i) => t - times[i]!);

describe("the wait between a list's calls to one model", () => {
  it("doubles from baseDelayMs, up to maxDelayMs", async () => {
    const { model, times } = timedModel([unavailable(), unavailable(), unavailable(), unavailable(), unavailable()]);
    const fallback = createFallbackModel({
      groupName: "chat",
      models: [entry("openai/first", model)],
      retryPolicy: { maxAttemptsPerModel: 6, baseDelayMs: 100, maxDelayMs: 500 }
    });
    await settled(fallback.generate({ messages }));
    expect(gaps(times)).toEqual([100, 200, 400, 500, 500]);
  });

  for (const path of ["generate", "streamStep"] as const) {
    it(`waits as long as the provider's retry-after asks, on ${path}`, async () => {
      const { model, times } = timedModel([unavailable({ "retry-after-ms": "600" })]);
      const fallback = createFallbackModel({ groupName: "chat", models: [entry("openai/first", model)], retryPolicy: policy(3) });
      if (path === "generate") await settled(fallback.generate({ messages }));
      else await settled(drain(fallback.streamStep!({ messages })));
      expect(gaps(times)).toEqual([600]);
    });

    it(`waits until the date a retry-after names, on ${path}`, async () => {
      vi.setSystemTime(Date.UTC(2027, 0, 1, 12, 0, 0));
      const inOneSecond = new Date(Date.now() + 1_000).toUTCString();
      const { model, times } = timedModel([unavailable({ "retry-after": inOneSecond })]);
      const fallback = createFallbackModel({ groupName: "chat", models: [entry("openai/first", model)], retryPolicy: policy(3) });
      if (path === "generate") await settled(fallback.generate({ messages }));
      else await settled(drain(fallback.streamStep!({ messages })));
      expect(gaps(times)).toEqual([1_000]);
    });

    it(`moves to the next model at once when the provider asks for longer than maxDelayMs, on ${path}`, async () => {
      const { model, times } = timedModel([unavailable({ "retry-after": "2" })]);
      const second = answering();
      const fallback = createFallbackModel({
        groupName: "chat",
        models: [entry("openai/first", model), entry("openai/second", second)],
        retryPolicy: policy(3)
      });
      if (path === "generate") await settled(fallback.generate({ messages }));
      else await settled(drain(fallback.streamStep!({ messages })));
      expect(times).toHaveLength(1);
      expect(second.calls()).toBe(1);
      expect(second.at()! - times[0]!).toBe(0);
    });

    it(`makes no further call when the request is cancelled during the wait, on ${path}`, async () => {
      const failed = unavailable();
      setAttemptUsage(failed, { promptTokens: 3, completionTokens: 0, totalTokens: 3 });
      const { model, times } = timedModel([failed, failed, failed]);
      const second = answering();
      const fallback = createFallbackModel({
        groupName: "chat",
        models: [entry("openai/first", model), entry("openai/second", second)],
        retryPolicy: policy(3)
      });
      const abort = new AbortController();
      const work =
        path === "generate"
          ? fallback.generate({ messages, signal: abort.signal }).then(() => undefined, (err: unknown) => err)
          : drain(fallback.streamStep!({ messages, signal: abort.signal })).then((r) => r.error);
      await vi.advanceTimersByTimeAsync(50);
      abort.abort(new Error("cancelled"));
      const error = await settled(work);
      await vi.advanceTimersByTimeAsync(5_000);
      expect((error as Error).message).toBe("cancelled");
      expect(times).toHaveLength(1);
      expect(second.calls()).toBe(0);
      // The failed attempt was still billed.
      expect(attemptUsageOf(error)).toMatchObject({ promptTokens: 3 });
    });
  }
});

describe("what a list does not ask again", () => {
  it("a model that ran something inside the failed call: no same-model retry, the turn fails", async () => {
    let calls = 0;
    const failed = unavailable();
    const model: GeneratorModel = {
      modelId: "openai/first",
      async generate() {
        throw new Error("unused");
      },
      async *streamStep() {
        calls++;
        yield { type: "tool_result", toolResult: { toolCallId: "s1", toolName: "web_search", result: {} } } as GeneratorModelStreamChunk;
        throw failed;
      }
    };
    const second = answering();
    const fallback = createFallbackModel({
      groupName: "chat",
      models: [entry("openai/first", model), entry("openai/second", second)],
      retryPolicy: policy(3)
    });
    const { chunks, error } = await settled(drain(fallback.streamStep!({ messages })));
    expect(error).toBe(failed);
    expect(calls).toBe(1);
    expect(second.calls()).toBe(0);
    expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
  });

  it("an error marked no-restart, after output", async () => {
    const failed = unavailable();
    markNoRestart(failed);
    let calls = 0;
    const model: GeneratorModel = {
      modelId: "openai/first",
      async generate() {
        throw new Error("unused");
      },
      async *streamStep() {
        calls++;
        yield { type: "text_delta", textDelta: "half" };
        throw failed;
      }
    };
    const fallback = createFallbackModel({ groupName: "chat", models: [entry("openai/first", model)], retryPolicy: policy(3) });
    const { error } = await settled(drain(fallback.streamStep!({ messages })));
    expect(error).toBe(failed);
    expect(calls).toBe(1);
  });

  it("a multi-step call: it is not marked, so the model keeps its own retries", async () => {
    const seen: boolean[] = [];
    const model: GeneratorModel = {
      modelId: "openai/first",
      async generate(options) {
        seen.push((options as Record<symbol, unknown>)[LIST_CALL] === true);
        return { text: "answer" };
      }
    };
    const fallback = createFallbackModel({ groupName: "chat", models: [entry("openai/first", model)], retryPolicy: policy(3) });
    await fallback.generate({ messages, maxSteps: 4 });
    await fallback.generate({ messages });
    expect(seen).toEqual([false, true]);
  });
});

describe("a list inside a list", () => {
  function nested(first: MockLanguageModelV3, second: MockLanguageModelV3) {
    const inner = createFallbackModel({
      groupName: "chat",
      models: [entry("openai/first", wrapAiSdkModel(first))],
      retryPolicy: policy(3)
    });
    // A generator's model array: fixed at two attempts, its first entry the intent's list.
    return createFallbackModel({
      groupName: "array",
      models: [entry("fsd/chat", inner), entry("openai/second", wrapAiSdkModel(second))],
      retryPolicy: policy(2)
    });
  }

  it("the inner list owns the count on generate: 3 calls, not 3 times 2", async () => {
    const first = scripted(before503);
    const second = scripted(before503, 0);
    const result = await settled(nested(first, second).generate({ messages }));
    expect(first.doGenerateCalls).toHaveLength(3);
    expect(result.text).toBe("Second model answer.");
  });

  it("an inner ordered list that fails as its one model would alone is not asked again either", async () => {
    // With one failure in it, an ordered list rethrows that model's own error, a retryable 503.
    const first = scripted(before503);
    const second = scripted(before503, 0);
    const inner = createFallbackModel({
      groupName: "openai/first",
      models: [entry("openai/first", wrapAiSdkModel(first))],
      retryPolicy: policy(1),
      rests: new Rests()
    });
    const outer = createFallbackModel({
      groupName: "array",
      models: [entry("openai/first", inner), entry("openai/second", wrapAiSdkModel(second))],
      retryPolicy: policy(2)
    });
    const result = await settled(outer.generate({ messages }));
    expect(first.doGenerateCalls).toHaveLength(1);
    expect(result.text).toBe("Second model answer.");
  });

  it("the inner list owns the count on streamStep, and its exhaustion after output moves to the next model", async () => {
    const first = scripted(midAnswer);
    const second = scripted(before503, 0);
    const { chunks, error } = await settled(drain(nested(first, second).streamStep!({ messages })));
    expect(error).toBeUndefined();
    expect(first.doStreamCalls).toHaveLength(3);
    const types = chunks.map((c) => c.type);
    expect(texts(chunks.slice(types.lastIndexOf("step_reset") + 1))).toBe("Second model answer.");
  });

  it("an inner list that ends after output with every model failed moves to the outer list's next model", async () => {
    // Inner model A answers half, then fails; inner model B fails before output: the inner list throws an AggregateError after output.
    const innerA = scripted(midAnswer);
    const innerB = scripted(before503);
    const outerNext = scripted(before503, 0);
    const inner = createFallbackModel({
      groupName: "chat",
      models: [entry("openai/a", wrapAiSdkModel(innerA)), entry("openai/b", wrapAiSdkModel(innerB))],
      retryPolicy: policy(1)
    });
    const outer = createFallbackModel({
      groupName: "array",
      models: [entry("fsd/chat", inner), entry("openai/next", wrapAiSdkModel(outerNext))],
      retryPolicy: policy(2)
    });
    const { chunks, error } = await settled(drain(outer.streamStep!({ messages })));
    expect(error).toBeUndefined();
    expect([innerA.doStreamCalls.length, innerB.doStreamCalls.length, outerNext.doStreamCalls.length]).toEqual([1, 1, 1]);
    const types = chunks.map((c) => c.type);
    expect(texts(chunks.slice(types.lastIndexOf("step_reset") + 1))).toBe("Second model answer.");
  });
});

describe("the step after a local tool", () => {
  it("is asked again like any step, and the tool runs once", async () => {
    vi.useRealTimers();
    const toolRuns: unknown[] = [];
    const adder = handler({
      name: "adder",
      inputSchema: z.object({ a: z.number() }),
      outputSchema: z.object({ sum: z.number() }),
      execute: (input) => {
        toolRuns.push(input);
        return { sum: input.a + 1 };
      }
    });
    let calls = 0;
    const model: GeneratorModel = {
      modelId: "openai/first",
      async generate() {
        throw new Error("unused");
      },
      async *streamStep() {
        calls++;
        if (calls === 1) {
          yield {
            type: "finish",
            finishReason: "tool-calls",
            fullResult: { toolCalls: [{ toolCallId: "c1", toolName: "adder", args: { a: 1 } }], finishReason: "tool-calls" }
          } as GeneratorModelStreamChunk;
          return;
        }
        if (calls === 2) throw unavailable();
        yield { type: "text_delta", textDelta: "done" };
        yield { type: "finish", finishReason: "stop", fullResult: { text: "done", finishReason: "stop" } };
      }
    };
    const fallback = createFallbackModel({
      groupName: "chat",
      models: [entry("openai/first", model)],
      retryPolicy: { maxAttemptsPerModel: 2, baseDelayMs: 1, maxDelayMs: 10 }
    });
    const block = generator({ name: "tool-gen", model: fallback, prompt: "p", tools: [adder] });
    await expect(runForTest(block, {}, createMockContext())).resolves.toBe("done");
    expect(calls).toBe(3);
    expect(toolRuns).toEqual([{ a: 1 }]);
  });
});

