import { describe, expect, it, vi } from "vitest";
import type { GeneratorModel, GeneratorModelResult } from "@flow-state-dev/core/types";
import { createFallbackModel } from "../../src/models/fallbackModel";
import { isRetryableError } from "../../src/models/retry-rules";
import type { FallbackModelEntry } from "../../src/models/fallbackModel";
import { attemptUsageOf, markNoRestart, setAttemptUsage } from "../../src/models/step-attempt";
import { attemptAccountOf, setAttemptAccount } from "../../src/models/model-account";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function mockModel(
  modelId: string,
  overrides: Partial<GeneratorModel> = {}
): GeneratorModel {
  return {
    modelId,
    generate: vi.fn().mockResolvedValue({
      text: `response from ${modelId}`,
      finishReason: "stop",
      usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
    } satisfies GeneratorModelResult),
    ...overrides,
  };
}

function mockEntry(
  modelId: string,
  overrides: Partial<GeneratorModel> = {}
): FallbackModelEntry {
  const [providerName] = modelId.split("/");
  return {
    modelId,
    providerName: providerName!,
    model: mockModel(modelId, overrides),
  };
}

function retryableError(message: string): Error {
  const err = new Error(message);
  (err as any).isRetryable = true;
  return err;
}

function nonRetryableError(message: string): Error {
  return new Error(message);
}

function statusCodeError(message: string, statusCode: number): Error {
  const err = new Error(message);
  (err as any).statusCode = statusCode;
  return err;
}

/**
 * Mirrors the marker `createModelResolver`'s lazy loader stamps on
 * provider/gateway package load failures (`name: "ProviderLoadError"`).
 * The fallback loops recognize it by name (realm/module safe).
 */
function providerLoadError(message: string): Error {
  const err = new Error(message, { cause: new Error("import failed") });
  err.name = "ProviderLoadError";
  return err;
}

const FAST_RETRY = {
  maxAttemptsPerModel: 2,
  baseDelayMs: 1,
  maxDelayMs: 10,
};

// ---------------------------------------------------------------------------
// isRetryableError
// ---------------------------------------------------------------------------

describe("isRetryableError", () => {
  it("returns true for errors with isRetryable = true", () => {
    expect(isRetryableError(retryableError("rate limited"))).toBe(true);
  });

  it("returns false for plain errors", () => {
    expect(isRetryableError(new Error("bad request"))).toBe(false);
  });

  it("returns false for non-Error values", () => {
    expect(isRetryableError("string error")).toBe(false);
    expect(isRetryableError(null)).toBe(false);
  });

  it("returns true for 429 status code", () => {
    expect(isRetryableError(statusCodeError("rate limit", 429))).toBe(true);
  });

  it("returns true for 500 status code", () => {
    expect(isRetryableError(statusCodeError("server error", 500))).toBe(true);
  });

  it("returns true for 502 status code", () => {
    expect(isRetryableError(statusCodeError("bad gateway", 502))).toBe(true);
  });

  it("returns true for 503 status code", () => {
    expect(isRetryableError(statusCodeError("unavailable", 503))).toBe(true);
  });

  it("returns false for 400 status code", () => {
    expect(isRetryableError(statusCodeError("bad request", 400))).toBe(false);
  });

  // One reading of a failure: what `moveOnFor` calls busy is what is worth
  // asking again, so a model that answers with only a status is not passed
  // over for the next one without its own second try.
  it.each([408, 504, 529])("returns true for a bare %i, which a list also moves on from", (status) => {
    expect(isRetryableError(statusCodeError("busy", status))).toBe(true);
  });

  it("returns true for a connection that dropped or a host that was not found", () => {
    expect(isRetryableError(new Error("read ECONNRESET"))).toBe(true);
    expect(isRetryableError(new Error("getaddrinfo ENOTFOUND api.example.com"))).toBe(true);
  });

  it("returns false for an account out of budget, though the provider answers 429 and marks it retryable", async () => {
    const { APICallError } = await import("ai");
    const spent = new APICallError({
      message: "You exceeded your current quota",
      url: "https://api.example.com",
      requestBodyValues: {},
      statusCode: 429,
      responseBody: JSON.stringify({ error: { code: "insufficient_quota" } })
    });
    expect(spent.isRetryable).toBe(true);
    expect(isRetryableError(spent)).toBe(false);
  });

  it("returns true for network errors", () => {
    expect(isRetryableError(new Error("fetch failed"))).toBe(true);
    expect(isRetryableError(new Error("ECONNREFUSED"))).toBe(true);
    expect(isRetryableError(new Error("ETIMEDOUT"))).toBe(true);
  });

  // Real AI SDK 7 error instances — pins the duck-typed reads
  // (`isRetryable`, `LoadAPIKeyError` constructor name, `statusCode`)
  // against the installed SDK, not hand-built fakes.
  describe("against real AI SDK 7 error instances", () => {
    it("treats a v7 LoadAPIKeyError as non-retryable (falls to next model)", async () => {
      const { LoadAPIKeyError } = await import("ai");
      const err = new LoadAPIKeyError({ message: "OPENAI_API_KEY is missing" });
      expect(err.constructor.name).toBe("LoadAPIKeyError");
      expect(err.name).toBe("AI_LoadAPIKeyError");
      expect(isRetryableError(err)).toBe(false);
    });

    it("honours a v7 APICallError's own isRetryable flag", async () => {
      const { APICallError } = await import("ai");
      const retryable = new APICallError({
        message: "rate limited",
        url: "https://api.example.com",
        requestBodyValues: {},
        statusCode: 429
      });
      expect(retryable.isRetryable).toBe(true);
      expect(isRetryableError(retryable)).toBe(true);

      const nonRetryable = new APICallError({
        message: "bad request",
        url: "https://api.example.com",
        requestBodyValues: {},
        statusCode: 400
      });
      expect(nonRetryable.isRetryable).toBe(false);
      expect(isRetryableError(nonRetryable)).toBe(false);
    });

    // FIX-3375: the adapter wraps a stream's failure in a ModelStreamError,
    // and the SDK's own retry wraps the last provider error in a RetryError.
    // Read only at the wrapper, a 429 or an overloaded error mid-answer
    // never counts, so neither the retry nor a fallback list moves on.
    it("reads through a ModelStreamError to its cause", async () => {
      const { APICallError } = await import("ai");
      const overloaded = new APICallError({
        message: "overloaded",
        url: "https://api.example.com",
        requestBodyValues: {},
        statusCode: 503
      });
      const wrapped = new Error("AI SDK stream failed", { cause: overloaded });
      wrapped.name = "ModelStreamError";
      expect(isRetryableError(wrapped)).toBe(true);

      const refused = new Error("AI SDK stream failed", {
        cause: new APICallError({ message: "bad", url: "u", requestBodyValues: {}, statusCode: 400 })
      });
      refused.name = "ModelStreamError";
      expect(isRetryableError(refused)).toBe(false);
    });

    it("reads through the SDK's RetryError to its lastError (a 429 that used up maxRetries)", async () => {
      const { APICallError, RetryError } = await import("ai");
      const rateLimited = new APICallError({
        message: "rate limited",
        url: "https://api.example.com",
        requestBodyValues: {},
        statusCode: 429
      });
      const exhausted = new RetryError({
        message: "Failed after 3 attempts. Last error: rate limited",
        reason: "maxRetriesExceeded",
        errors: [rateLimited, rateLimited, rateLimited]
      });
      expect(isRetryableError(exhausted)).toBe(true);
      const wrapped = new Error("AI SDK stream failed", { cause: exhausted });
      wrapped.name = "ModelStreamError";
      expect(isRetryableError(wrapped)).toBe(true);
    });

    it("treats a StreamProviderError the SDK built from an overloaded error part as retryable", async () => {
      const { StreamProviderError } = await import("ai");
      const fromPart = new StreamProviderError({ message: "server overloaded", code: "overloaded", isRetryable: true });
      expect(isRetryableError(fromPart)).toBe(true);
      const notRetryable = new StreamProviderError({ message: "invalid request", code: "invalid_request_error", isRetryable: false });
      expect(isRetryableError(notRetryable)).toBe(false);
    });
  });
});

// ---------------------------------------------------------------------------
// createFallbackModel
// ---------------------------------------------------------------------------

describe("createFallbackModel", () => {
  it("throws when no models are provided", () => {
    expect(() =>
      createFallbackModel({
        groupName: "empty",
        models: [],
        retryPolicy: FAST_RETRY,
      })
    ).toThrow('Model group "empty" has no available models');
  });

  it("has modelId of fsd:groupName", () => {
    const model = createFallbackModel({
      groupName: "fast",
      models: [mockEntry("anthropic/claude-haiku")],
      retryPolicy: FAST_RETRY,
    });
    expect(model.modelId).toBe("fsd:fast");
  });

  describe("generate", () => {
    it("succeeds with the first model when no errors", async () => {
      const entry = mockEntry("anthropic/claude-haiku");
      const model = createFallbackModel({
        groupName: "fast",
        models: [entry, mockEntry("openai/gpt-4o-mini")],
        retryPolicy: FAST_RETRY,
      });

      const result = await model.generate({ messages: [{ role: "user", content: "hi" }] });
      expect(result.text).toBe("response from anthropic/claude-haiku");
      expect(entry.model.generate).toHaveBeenCalledTimes(1);
    });

    it("retries on retryable error then succeeds", async () => {
      const generate = vi
        .fn()
        .mockRejectedValueOnce(retryableError("rate limited"))
        .mockResolvedValueOnce({ text: "ok", finishReason: "stop" });

      const model = createFallbackModel({
        groupName: "fast",
        models: [mockEntry("anthropic/claude-haiku", { generate })],
        retryPolicy: FAST_RETRY,
      });

      const result = await model.generate({ messages: [] });
      expect(result.text).toBe("ok");
      expect(generate).toHaveBeenCalledTimes(2);
    });

    it("falls back to next model after max retries", async () => {
      const failingGenerate = vi
        .fn()
        .mockRejectedValue(retryableError("always fails"));

      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { generate: failingGenerate }),
          mockEntry("openai/gpt-4o-mini"),
        ],
        retryPolicy: FAST_RETRY,
      });

      const result = await model.generate({ messages: [] });
      expect(result.text).toBe("response from openai/gpt-4o-mini");
      expect(failingGenerate).toHaveBeenCalledTimes(2); // maxAttemptsPerModel
    });

    it("skips to the next model at once when the key is rejected", async () => {
      const failingGenerate = vi
        .fn()
        .mockRejectedValue(statusCodeError("auth failed", 401));

      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { generate: failingGenerate }),
          mockEntry("openai/gpt-4o-mini"),
        ],
        retryPolicy: FAST_RETRY,
      });

      const result = await model.generate({ messages: [] });
      expect(result.text).toBe("response from openai/gpt-4o-mini");
      expect(failingGenerate).toHaveBeenCalledTimes(1); // no retry
    });

    it("stops at a bad request: the next model is not sent what the first refused", async () => {
      const next = vi.fn();
      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { generate: vi.fn().mockRejectedValue(statusCodeError("bad request", 400)) }),
          mockEntry("openai/gpt-4o-mini", { generate: next }),
        ],
        retryPolicy: FAST_RETRY,
      });

      await expect(model.generate({ messages: [] })).rejects.toThrow("bad request");
      expect(next).not.toHaveBeenCalled();
    });

    it("skips a candidate whose provider package fails to load (mirror of the stream path)", async () => {
      const failingGenerate = vi
        .fn()
        .mockRejectedValue(
          providerLoadError('Provider package "@ai-sdk/anthropic" failed to load.')
        );

      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { generate: failingGenerate }),
          mockEntry("openai/gpt-5.4-mini"),
        ],
        retryPolicy: FAST_RETRY,
      });

      const result = await model.generate({ messages: [] });
      expect(result.text).toBe("response from openai/gpt-5.4-mini");
      expect(failingGenerate).toHaveBeenCalledTimes(1); // no retry — broken installs don't heal
    });

    it("throws with summary when all models fail", async () => {
      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", {
            generate: vi.fn().mockRejectedValue(retryableError("rate limited")),
          }),
          mockEntry("openai/gpt-4o-mini", {
            generate: vi.fn().mockRejectedValue(retryableError("timeout")),
          }),
        ],
        retryPolicy: FAST_RETRY,
      });

      await expect(model.generate({ messages: [] })).rejects.toThrow(
        'All models in group "fast" failed'
      );
    });
  });

  describe("stream", () => {
    it("is undefined when no model supports streaming", () => {
      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { stream: undefined }),
        ],
        retryPolicy: FAST_RETRY,
      });
      expect(model.stream).toBeUndefined();
    });

    it("streams from the first model", async () => {
      async function* fakeStream() {
        yield { type: "text_delta" as const, textDelta: "hello" };
        yield { type: "finish" as const, finishReason: "stop" };
      }

      const model = createFallbackModel({
        groupName: "fast",
        models: [mockEntry("anthropic/claude-haiku", { stream: fakeStream })],
        retryPolicy: FAST_RETRY,
      });

      expect(model.stream).toBeDefined();
      const chunks = [];
      for await (const chunk of model.stream!({ messages: [] })) {
        chunks.push(chunk);
      }
      expect(chunks).toHaveLength(2);
      expect(chunks[0]?.type).toBe("text_delta");
    });

    it("falls back to next model when first stream throws", async () => {
      async function* failingStream(): AsyncGenerator<any> {
        throw retryableError("connection reset");
      }

      async function* workingStream() {
        yield { type: "text_delta" as const, textDelta: "fallback" };
        yield { type: "finish" as const, finishReason: "stop" };
      }

      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { stream: failingStream }),
          mockEntry("openai/gpt-4o-mini", { stream: workingStream }),
        ],
        retryPolicy: FAST_RETRY,
      });

      const chunks = [];
      for await (const chunk of model.stream!({ messages: [] })) {
        chunks.push(chunk);
      }
      expect(chunks[0]?.textDelta).toBe("fallback");
    });

    it("falls through to the next model when the first candidate's provider package fails to load", async () => {
      // A resolvable-but-broken install surfaces from the lazy loader as a
      // ProviderLoadError-marked rejection before any chunk is yielded. The
      // install cannot succeed on retry, but the next candidate uses a
      // different package — the stream loop must skip to it, mirroring the
      // generate loop's non-retryable fall-through (AI SDK 7 migration: v6
      // filtered such candidates at resolve time).
      async function* brokenLoadStream(): AsyncGenerator<any> {
        throw providerLoadError('Provider package "@ai-sdk/anthropic" failed to load.');
      }

      async function* workingStream() {
        yield { type: "text_delta" as const, textDelta: "fallback" };
        yield { type: "finish" as const, finishReason: "stop" };
      }

      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { stream: brokenLoadStream }),
          mockEntry("openai/gpt-5.4-mini", { stream: workingStream }),
        ],
        retryPolicy: FAST_RETRY,
      });

      const chunks = [];
      for await (const chunk of model.stream!({ messages: [] })) {
        chunks.push(chunk);
      }
      expect(chunks[0]?.textDelta).toBe("fallback");
    });

    it("still surfaces an arbitrary non-retryable error instead of falling through", async () => {
      // Only provider-load failures get the skip treatment; other
      // non-retryable model errors (auth, bad request) must surface.
      async function* failingStream(): AsyncGenerator<any> {
        throw nonRetryableError("auth failed");
      }

      async function* workingStream() {
        yield { type: "text_delta" as const, textDelta: "should not reach" };
      }

      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { stream: failingStream }),
          mockEntry("openai/gpt-5.4-mini", { stream: workingStream }),
        ],
        retryPolicy: FAST_RETRY,
      });

      await expect(async () => {
        for await (const _chunk of model.stream!({ messages: [] })) {
          // drain
        }
      }).rejects.toThrow("auth failed");
    });
  });

  // FIX-3375 D3: a model that fails after it started its answer. On the step
  // path the list clears the half answer (step_reset) and moves on; on the
  // multi-step stream path a restart could run a tool twice, so it fails.
  // One attempt per model here: asking the same model again is list-retries.test.ts's.
  describe("a model that fails mid-answer", () => {
    const ONE_TRY = { ...FAST_RETRY, maxAttemptsPerModel: 1 };
    function midAnswerFailure(error: Error) {
      return async function* (): AsyncGenerator<any> {
        yield { type: "text_delta" as const, textDelta: "half" };
        throw error;
      };
    }
    async function* answering() {
      yield { type: "text_delta" as const, textDelta: "answer" };
      yield { type: "finish" as const, finishReason: "stop" };
    }
    async function drain(iterable: AsyncIterable<any>) {
      const chunks: any[] = [];
      let error: unknown;
      try {
        for await (const chunk of iterable) chunks.push(chunk);
      } catch (err) {
        error = err;
      }
      return { chunks, error };
    }

    it("on the step path, clears the half answer with step_reset and moves to the next model", async () => {
      const failed = retryableError("overloaded");
      setAttemptUsage(failed, { promptTokens: 4, completionTokens: 1, totalTokens: 5 });
      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { streamStep: midAnswerFailure(failed) }),
          mockEntry("openai/gpt-6-luna", { streamStep: answering }),
        ],
        retryPolicy: ONE_TRY,
      });
      const { chunks, error } = await drain(model.streamStep!({ messages: [] }));
      expect(error).toBeUndefined();
      expect(chunks.map((c) => c.type)).toEqual(["text_delta", "step_reset", "text_delta", "finish"]);
      expect(chunks[2]?.textDelta).toBe("answer");
      // What the failed model spent rides on the reset, so it is counted.
      expect(chunks[1]?.usage).toEqual({ promptTokens: 4, completionTokens: 1, totalTokens: 5 });
    });

    // FIX-3430: a failed attempt's tokens count to its own account, not the one that answered.
    it("counts what a model spent before it showed anything, to its own account", async () => {
      const failing = (error: Error) =>
        async function* (): AsyncGenerator<any> {
          throw error;
        };
      const usage = { promptTokens: 4, completionTokens: 0, totalTokens: 4 };
      const account = { provider: "anthropic", key: "x4Qa" };
      const failure = () => {
        const failed = retryableError("overloaded");
        setAttemptUsage(failed, usage);
        setAttemptAccount(failed, account);
        return failed;
      };
      const list = (...streams: Array<() => AsyncGenerator<any>>) =>
        createFallbackModel({
          groupName: "fast",
          models: streams.map((streamStep, i) => mockEntry(`openai/m${i}`, { streamStep })),
          retryPolicy: ONE_TRY,
        });

      const moved = await drain(list(failing(failure()), answering).streamStep!({ messages: [] }));
      expect(moved.chunks.map((c) => c.type)).toEqual(["step_reset", "text_delta", "finish"]);
      expect(moved.chunks[0]).toMatchObject({ usage, account });

      // With no model left, the last one's is on the error that ends the call, and is not counted twice.
      const ended = await drain(list(failing(failure()), failing(failure())).streamStep!({ messages: [] }));
      expect(ended.chunks.map((c) => c.type)).toEqual(["step_reset"]);
      expect(attemptUsageOf(ended.error)).toEqual(usage);
      expect(attemptAccountOf(ended.error)).toEqual(account);
    });

    it("does not move on once something ran inside the failed call", async () => {
      const failed = retryableError("overloaded");
      markNoRestart(failed);
      const next = vi.fn(answering);
      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { streamStep: midAnswerFailure(failed) }),
          mockEntry("openai/gpt-6-luna", { streamStep: next }),
        ],
        retryPolicy: ONE_TRY,
      });
      const { chunks, error } = await drain(model.streamStep!({ messages: [] }));
      expect(error).toBe(failed);
      expect(next).not.toHaveBeenCalled();
      expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
    });

    it("keeps the last model's half answer: no reset when no model is left to try", async () => {
      const failed = retryableError("overloaded");
      const model = createFallbackModel({
        groupName: "fast",
        models: [mockEntry("anthropic/claude-haiku", { streamStep: midAnswerFailure(failed) })],
        retryPolicy: ONE_TRY,
      });
      const { chunks, error } = await drain(model.streamStep!({ messages: [] }));
      expect(error).toBe(failed);
      expect(chunks.map((c) => c.type)).toEqual(["text_delta"]);
    });

    it("does not move on after a model it does not know streamed a tool result", async () => {
      const failed = retryableError("overloaded");
      const next = vi.fn(answering);
      async function* toolThenFail(): AsyncGenerator<any> {
        yield { type: "tool_result" as const, toolResult: { toolCallId: "c1", toolName: "search", result: {} } };
        yield { type: "text_delta" as const, textDelta: "half" };
        throw failed;
      }
      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { streamStep: toolThenFail }),
          mockEntry("openai/gpt-6-luna", { streamStep: next }),
        ],
        retryPolicy: ONE_TRY,
      });
      const { chunks, error } = await drain(model.streamStep!({ messages: [] }));
      expect(error).toBe(failed);
      expect(next).not.toHaveBeenCalled();
      expect(chunks.some((c) => c.type === "step_reset")).toBe(false);
    });

    it("on the multi-step stream path, fails instead of starting the next model after the half answer", async () => {
      const failed = retryableError("overloaded");
      const next = vi.fn(answering);
      const model = createFallbackModel({
        groupName: "fast",
        models: [
          mockEntry("anthropic/claude-haiku", { stream: midAnswerFailure(failed) }),
          mockEntry("openai/gpt-6-luna", { stream: next }),
        ],
        retryPolicy: ONE_TRY,
      });
      const { chunks, error } = await drain(model.stream!({ messages: [] }));
      expect(error).toBe(failed);
      expect(next).not.toHaveBeenCalled();
      expect(chunks.map((c) => c.textDelta)).toEqual(["half"]);
    });
  });

  describe("defaults merging", () => {
    it("applies group maxTokens when not set by caller", async () => {
      const generate = vi.fn().mockResolvedValue({ text: "ok" });
      const model = createFallbackModel({
        groupName: "fast",
        models: [mockEntry("anthropic/claude-haiku", { generate })],
        defaults: { maxTokens: 1024 },
        retryPolicy: FAST_RETRY,
      });

      await model.generate({ messages: [] });
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({ maxTokens: 1024 })
      );
    });

    it("caller maxTokens overrides group default", async () => {
      const generate = vi.fn().mockResolvedValue({ text: "ok" });
      const model = createFallbackModel({
        groupName: "fast",
        models: [mockEntry("anthropic/claude-haiku", { generate })],
        defaults: { maxTokens: 1024 },
        retryPolicy: FAST_RETRY,
      });

      await model.generate({ messages: [], maxTokens: 2048 });
      expect(generate).toHaveBeenCalledWith(
        expect.objectContaining({ maxTokens: 2048 })
      );
    });

    it("filters providerOptions to resolved provider only", async () => {
      const generate = vi.fn().mockResolvedValue({ text: "ok" });
      const model = createFallbackModel({
        groupName: "thinking",
        models: [mockEntry("anthropic/claude-sonnet-4", { generate })],
        defaults: {
          providerOptions: {
            anthropic: { thinking: { budgetTokens: 10000 } },
          },
        },
        retryPolicy: FAST_RETRY,
      });

      await model.generate({ messages: [] });
      const call = generate.mock.calls[0]![0];
      expect(call.providerOptions).toEqual({
        anthropic: { thinking: { budgetTokens: 10000 } },
      });
    });

    it("does not apply providerOptions for mismatched provider", async () => {
      const generate = vi.fn().mockResolvedValue({ text: "ok" });
      const model = createFallbackModel({
        groupName: "thinking",
        models: [
          // Simulating fallback to openai - anthropic-specific options should not apply
          mockEntry("openai/o3", { generate }),
        ],
        defaults: {
          providerOptions: {
            anthropic: { thinking: { budgetTokens: 10000 } },
          },
        },
        retryPolicy: FAST_RETRY,
      });

      await model.generate({ messages: [] });
      const call = generate.mock.calls[0]![0];
      expect(call.providerOptions).toBeUndefined();
    });
  });
});
