/**
 * Limits on one model call (FIX-861): the AI SDK adapter passes a generator's
 * `timeout` (or its 4-minute defaults) to the SDK's clocks, bounds the wait
 * before the provider answers the request itself, and fails a stalled call
 * with an error that names the limit and its length.
 *
 * The models here are hand-rolled AI SDK language models that accept a call
 * and then send nothing, the way a wedged provider does: the clocks have to
 * end the call, nothing in the model throws.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { wrapAiSdkModel } from "../../src/models";
import { modelStallOf } from "../../src/errors/model-stall";
import { createFallbackModel } from "../../src/models/fallbackModel";
import type { GeneratorModel, GeneratorModelStreamChunk } from "../../src/types";

type StallMode = "first" | "mid" | "no-headers" | "late-headers";

/** A language model that stalls in `mode`; records each call's abort signal. */
function stallingModel(mode: StallMode) {
  const signals: AbortSignal[] = [];
  const model = {
    specificationVersion: "v4",
    provider: "mock",
    modelId: "stall",
    supportedUrls: {},
    signals,
    doGenerate({ abortSignal }: { abortSignal?: AbortSignal }) {
      if (abortSignal) signals.push(abortSignal);
      return new Promise((_, reject) => {
        abortSignal?.addEventListener("abort", () => reject(abortSignal.reason));
      });
    },
    doStream({ abortSignal }: { abortSignal?: AbortSignal }) {
      if (abortSignal) signals.push(abortSignal);
      if (mode === "late-headers") {
        // Answers the request after 600ms, then sends no output.
        return new Promise((resolve) => setTimeout(() => resolve(streamFor("first", abortSignal)), 600));
      }
      if (mode === "no-headers") {
        return new Promise((_, reject) => {
          abortSignal?.addEventListener("abort", () => reject(abortSignal.reason));
        });
      }
      return Promise.resolve(streamFor(mode, abortSignal));
    },
  };
  function streamFor(mode: StallMode, abortSignal: AbortSignal | undefined) {
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: "stream-start", warnings: [] });
            if (mode === "mid") {
              c.enqueue({ type: "text-start", id: "t" });
              c.enqueue({ type: "text-delta", id: "t", delta: "hello " });
            }
            abortSignal?.addEventListener("abort", () => {
              try {
                c.error(abortSignal.reason);
              } catch {
                // already closed
              }
            });
          },
        }),
      };
  }
  return model;
}

/** A language model that streams `deltas` text deltas `gapMs` apart, then finishes. */
function steadyModel(deltas: number, gapMs: number) {
  return {
    specificationVersion: "v4",
    provider: "mock",
    modelId: "steady",
    supportedUrls: {},
    async doGenerate() {
      throw new Error("not used");
    },
    async doStream() {
      return {
        stream: new ReadableStream({
          async start(c) {
            c.enqueue({ type: "stream-start", warnings: [] });
            c.enqueue({ type: "text-start", id: "t" });
            for (let i = 0; i < deltas; i++) {
              await new Promise((r) => setTimeout(r, gapMs));
              c.enqueue({ type: "text-delta", id: "t", delta: `${i} ` });
            }
            c.enqueue({ type: "text-end", id: "t" });
            c.enqueue({
              type: "finish",
              finishReason: { unified: "stop", raw: "stop" },
              usage: {
                inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
                outputTokens: { total: 1, text: 1, reasoning: undefined },
              },
            });
            c.close();
          },
        }),
      };
    },
  };
}

const messages = [{ role: "user", content: "hi" }];

async function drain(stream: AsyncIterable<GeneratorModelStreamChunk>): Promise<{ text: string; error?: Error }> {
  let text = "";
  try {
    for await (const chunk of stream) {
      if (chunk.type === "text_delta") text += chunk.textDelta ?? "";
    }
    return { text };
  } catch (error) {
    return { text, error: error as Error };
  }
}

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("model call limits: streamed calls", () => {
  it("fails a call that sends nothing with an error naming firstChunkMs and its length", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const model = wrapAiSdkModel(stallingModel("first"), "stall");
    const started = Date.now();
    const { text, error } = await drain(model.stream!({ messages, timeout: { firstChunkMs: 100, chunkMs: 100 } }));

    expect(text).toBe("");
    expect(error?.message).toBe("The model sent nothing for 100ms (timeout.firstChunkMs).");
    expect(modelStallOf(error)).toEqual({ limit: "firstChunkMs", ms: 100 });
    expect(Date.now() - started).toBeLessThan(2000);
  });

  it("fails a call that stops mid-answer naming chunkMs, keeping what it sent", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const model = wrapAiSdkModel(stallingModel("mid"), "stall");
    const { text, error } = await drain(model.stream!({ messages, timeout: { firstChunkMs: 100, chunkMs: 2000 } }));

    expect(text).toBe("hello ");
    expect(error?.message).toBe("The model stopped sending for 2s (timeout.chunkMs).");
    expect(modelStallOf(error)?.limit).toBe("chunkMs");
  });

  it("bounds a provider that never answers the request with firstChunkMs, and drops the request", async () => {
    // The SDK's own first-output clock starts only once the stream exists, so
    // without the adapter's bound this call waits forever (POC headers.mjs).
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const language = stallingModel("no-headers");
    const model = wrapAiSdkModel(language, "stall");
    const { error } = await drain(model.stream!({ messages, timeout: { firstChunkMs: 100 } }));

    expect(error?.message).toBe("The model sent nothing for 100ms (timeout.firstChunkMs).");
    expect(language.signals).toHaveLength(1);
    expect(language.signals[0]!.aborted).toBe(true);
  });

  it("counts the wait for headers against firstChunkMs, not only the wait after them", async () => {
    // Headers at 600ms, then nothing: the limit of 1s runs from the request, so
    // the call ends at about 1s, not at 600ms plus the SDK's own full second.
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const model = wrapAiSdkModel(stallingModel("late-headers"), "stall");
    const started = Date.now();
    const { error } = await drain(model.stream!({ messages, timeout: { firstChunkMs: 1000 } }));

    expect(error?.message).toBe("The model sent nothing for 1s (timeout.firstChunkMs).");
    expect(Date.now() - started).toBeLessThan(1400);
  });

  it("never fails a long answer that keeps streaming, whatever stepMs says", async () => {
    // stepMs is not passed on a stream: the SDK's step clock is not reset by
    // output, so it would cut off an answer that streams steadily.
    const model = wrapAiSdkModel(steadyModel(6, 50), "steady");
    const { text, error } = await drain(model.stream!({ messages, timeout: { stepMs: 100, chunkMs: 1000 } }));

    expect(error).toBeUndefined();
    expect(text).toBe("0 1 2 3 4 5 ");
  });

  it("applies 4 minutes to a call whose generator sets no timeout", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const model = wrapAiSdkModel(stallingModel("first"), "stall");
    let settled: { error?: Error } | undefined;
    void drain(model.stream!({ messages })).then((r) => (settled = r));

    await vi.advanceTimersByTimeAsync(239_000);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(settled?.error?.message).toBe("The model sent nothing for 4 minutes (timeout.firstChunkMs).");
  });

  it("keeps a key's default when the generator sets only another", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const model = wrapAiSdkModel(stallingModel("mid"), "stall");
    let settled: { error?: Error } | undefined;
    void drain(model.stream!({ messages, timeout: { firstChunkMs: 1_000 } })).then((r) => (settled = r));

    await vi.advanceTimersByTimeAsync(239_000);
    expect(settled).toBeUndefined();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(settled?.error?.message).toBe("The model stopped sending for 4 minutes (timeout.chunkMs).");
  });

  it("sets no limit at all for timeout: false", async () => {
    vi.useFakeTimers();
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const model = wrapAiSdkModel(stallingModel("no-headers"), "stall");
    let settled: unknown;
    void drain(model.stream!({ messages, timeout: false })).then((r) => (settled = r));

    await vi.advanceTimersByTimeAsync(30 * 60_000);
    expect(settled).toBeUndefined();
  });

  it("reads a person's stop during a stall as a stop, not a stall", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    const controller = new AbortController();
    const model = wrapAiSdkModel(stallingModel("no-headers"), "stall");
    setTimeout(() => controller.abort(), 50);
    const { error } = await drain(model.stream!({ messages, signal: controller.signal, timeout: { firstChunkMs: 5_000 } }));

    expect(error).toBeDefined();
    expect(modelStallOf(error)).toBeUndefined();
  });

  it("leaves no clock running once a call has answered", async () => {
    vi.useFakeTimers();
    const model = wrapAiSdkModel(steadyModel(2, 10), "steady");
    const done = drain(model.stream!({ messages, timeout: { firstChunkMs: 60_000 } }));
    await vi.advanceTimersByTimeAsync(100);
    expect((await done).error).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("model call limits: unstreamed calls", () => {
  it("fails a call that never returns with an error naming stepMs", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const model = wrapAiSdkModel(stallingModel("first"), "stall");
    const error = await model
      .generate({ messages, outputSchema: z.object({ ok: z.boolean() }), timeout: { stepMs: 3000, firstChunkMs: 100 } })
      .then(() => undefined, (e: Error) => e);

    expect(error?.message).toBe("The model sent no answer within 3s (timeout.stepMs).");
    expect(error?.name).toBe("ModelCallError");
    expect(modelStallOf(error)).toEqual({ limit: "stepMs", ms: 3000 });
  });
});

describe("model call limits: a fallback list", () => {
  function answering(modelId: string): GeneratorModel {
    return {
      modelId,
      generate: vi.fn(async () => ({ text: `answer from ${modelId}`, structuredOutput: { ok: true } })),
      stream: vi.fn(async function* () {
        yield { type: "text_delta" as const, textDelta: `answer from ${modelId}` };
        yield { type: "finish" as const, finishReason: "stop" };
      }),
    };
  }

  function list(first: GeneratorModel, second: GeneratorModel): GeneratorModel {
    return createFallbackModel({
      groupName: "g",
      models: [
        { modelId: "mock/stall", providerName: "mock", model: first },
        { modelId: "mock/answer", providerName: "mock", model: second },
      ],
      retryPolicy: { maxAttemptsPerModel: 2, baseDelayMs: 1, maxDelayMs: 1 },
    });
  }

  it("moves past a streamed model that sent nothing in time, and the next one answers", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const second = answering("answer");
    const model = list(wrapAiSdkModel(stallingModel("first"), "stall"), second);
    const { text, error } = await drain(model.stream!({ messages, timeout: { firstChunkMs: 100 } }));

    expect(error).toBeUndefined();
    expect(text).toBe("answer from answer");
  });

  it("fails the turn on a model that stopped mid-answer, rather than starting a second answer", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const second = answering("answer");
    const model = list(wrapAiSdkModel(stallingModel("mid"), "stall"), second);
    const { text, error } = await drain(model.stream!({ messages, timeout: { chunkMs: 100 } }));

    expect(text).toBe("hello ");
    expect(error?.message).toBe("The model stopped sending for 100ms (timeout.chunkMs).");
    expect(second.stream).not.toHaveBeenCalled();
  });

  it("moves past an unstreamed model that passed stepMs without trying it again", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const language = stallingModel("first");
    const second = answering("answer");
    const model = list(wrapAiSdkModel(language, "stall"), second);
    const result = await model.generate({ messages, timeout: { stepMs: 100 } });

    expect(result.text).toBe("answer from answer");
    expect(language.signals).toHaveLength(1);
  });

  it("reads a list where every model stalled as a stall", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const model = list(wrapAiSdkModel(stallingModel("first"), "a"), wrapAiSdkModel(stallingModel("no-headers"), "b"));
    const { error } = await drain(model.stream!({ messages, timeout: { firstChunkMs: 100 } }));

    expect(error).toBeInstanceOf(AggregateError);
    expect(modelStallOf(error)).toEqual({ limit: "firstChunkMs", ms: 100 });
  });
});
