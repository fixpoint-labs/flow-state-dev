import { describe, expect, it } from "vitest";
import {
  ProviderUnavailableError,
  RateLimitError,
  TimeoutError
} from "../src/errors/flow-error";
import { ContextLengthError, DEFAULT_ORG_ID, defineFlow, FlowError, generator } from "@flow-state-dev/core";
import { cutOffAnswerError } from "@flow-state-dev/core/internal";
import { wrapAiSdkModel } from "@flow-state-dev/core/models";
import { APICallError } from "ai";
import { MockLanguageModelV3 } from "ai/test";
import { z } from "zod";
import { runAction } from "../src";
import { normalizeError } from "../src/errors/normalize-error";
import { createInMemoryStores } from "../src/host";

/**
 * AI SDK errors are tagged with a shared marker symbol (`vercel.ai.error`)
 * and a `name` like `AI_APICallError`. `APICallError` additionally carries a
 * numeric `statusCode`. These fakes mimic that shape so the classifier is
 * exercised without a hard dependency on the AI SDK's concrete classes (which
 * may arrive from a different module realm at runtime).
 */
const AI_SDK_ERROR_MARKER = Symbol.for("vercel.ai.error");

function makeApiCallError(statusCode: number | undefined, message: string): Error {
  const error = new Error(message) as Error & {
    statusCode?: number;
    isRetryable?: boolean;
  };
  error.name = "AI_APICallError";
  (error as unknown as Record<symbol, unknown>)[AI_SDK_ERROR_MARKER] = true;
  if (statusCode !== undefined) error.statusCode = statusCode;
  return error;
}

describe("classifyProviderError via normalizeError", () => {
  it("maps a 429 AI SDK error to RateLimitError", () => {
    const normalized = normalizeError(makeApiCallError(429, "Too Many Requests"), {
      blockName: "writer",
      scope: "block"
    });

    expect(normalized).toBeInstanceOf(RateLimitError);
    expect(normalized.code).toBe("rate_limit_error");
    expect(normalized.retryable).toBe(true);
    expect(normalized.blockName).toBe("writer");
    expect(normalized.scope).toBe("block");
    // Original AI SDK error preserved on the cause chain.
    expect((normalized.cause as Error)?.name).toBe("AI_APICallError");
  });

  it("maps a 408 / timeout AI SDK error to TimeoutError", () => {
    const fromStatus = normalizeError(makeApiCallError(408, "Request Timeout"));
    const fromMessage = normalizeError(makeApiCallError(undefined, "The request timed out"));

    expect(fromStatus).toBeInstanceOf(TimeoutError);
    expect(fromStatus.code).toBe("timeout_error");
    expect(fromMessage).toBeInstanceOf(TimeoutError);
  });

  it("maps a context-length AI SDK error to ContextLengthError (non-retryable)", () => {
    const normalized = normalizeError(
      makeApiCallError(400, "This model's maximum context length is 8192 tokens")
    );

    expect(normalized).toBeInstanceOf(ContextLengthError);
    expect(normalized.code).toBe("context_length_error");
    expect(normalized.retryable).toBe(false);
  });

  it("maps a 503 AI SDK error to ProviderUnavailableError", () => {
    const normalized = normalizeError(makeApiCallError(503, "Service Unavailable"));

    expect(normalized).toBeInstanceOf(ProviderUnavailableError);
    expect(normalized.code).toBe("provider_unavailable_error");
    expect(normalized.retryable).toBe(true);
  });

  it("leaves non-AI-SDK errors as a generic FlowError", () => {
    const normalized = normalizeError(new Error("boom"));

    expect(normalized).toBeInstanceOf(FlowError);
    expect(normalized).not.toBeInstanceOf(RateLimitError);
    expect(normalized.code).toBe("execution_error");
  });

  it("does not classify when the caller forces an explicit code", () => {
    const normalized = normalizeError(makeApiCallError(429, "rate limited"), {
      code: "custom_code"
    });

    expect(normalized).not.toBeInstanceOf(RateLimitError);
    expect(normalized.code).toBe("custom_code");
  });
});

/**
 * The fakes above pin the structural contract; these pin that real AI SDK 7
 * error instances still satisfy it — marker symbol present, `AI_*` name tags
 * unchanged, `statusCode` surfaced. `ai` is a test-only devDependency here;
 * `src/` stays structural with no AI SDK import (module-realm safety).
 */
describe("classifyProviderError against real AI SDK 7 errors", () => {
  it("real v7 errors carry the marker symbol and AI_* name tags", async () => {
    const { APICallError, LoadAPIKeyError, NoObjectGeneratedError } = await import("ai");
    const apiErr = new APICallError({
      message: "Too Many Requests",
      url: "https://api.example.com",
      requestBodyValues: {},
      statusCode: 429
    });
    const keyErr = new LoadAPIKeyError({ message: "missing key" });
    // Only the error's marker is under test, so the generation details it carries are left out.
    const objErr = new NoObjectGeneratedError({ message: "no object" } as ConstructorParameters<typeof NoObjectGeneratedError>[0]);

    for (const err of [apiErr, keyErr, objErr]) {
      expect((err as unknown as Record<symbol, unknown>)[AI_SDK_ERROR_MARKER]).toBe(true);
    }
    expect(apiErr.name).toBe("AI_APICallError");
    expect(keyErr.name).toBe("AI_LoadAPIKeyError");
    expect(objErr.name).toBe("AI_NoObjectGeneratedError");
    expect(apiErr.statusCode).toBe(429);
  });

  it("maps a real v7 429 APICallError to RateLimitError", async () => {
    const { APICallError } = await import("ai");
    const normalized = normalizeError(
      new APICallError({
        message: "Too Many Requests",
        url: "https://api.example.com",
        requestBodyValues: {},
        statusCode: 429
      })
    );

    expect(normalized).toBeInstanceOf(RateLimitError);
    expect(normalized.retryable).toBe(true);
  });

  it("maps a real v7 503 APICallError to ProviderUnavailableError", async () => {
    const { APICallError } = await import("ai");
    const normalized = normalizeError(
      new APICallError({
        message: "Service Unavailable",
        url: "https://api.example.com",
        requestBodyValues: {},
        statusCode: 503
      })
    );

    expect(normalized).toBeInstanceOf(ProviderUnavailableError);
  });

  it("maps a real v7 context-length APICallError to ContextLengthError", async () => {
    const { APICallError } = await import("ai");
    const normalized = normalizeError(
      new APICallError({
        message: "This model's maximum context length is 8192 tokens",
        url: "https://api.example.com",
        requestBodyValues: {},
        statusCode: 400
      })
    );

    expect(normalized).toBeInstanceOf(ContextLengthError);
    expect(normalized.retryable).toBe(false);
  });

  it("leaves a real v7 LoadAPIKeyError on the generic FlowError path (no misclassification)", async () => {
    const { LoadAPIKeyError } = await import("ai");
    const normalized = normalizeError(new LoadAPIKeyError({ message: "OPENAI_API_KEY missing" }));

    expect(normalized).toBeInstanceOf(FlowError);
    expect(normalized).not.toBeInstanceOf(RateLimitError);
    expect(normalized).not.toBeInstanceOf(TimeoutError);
    expect(normalized).not.toBeInstanceOf(ProviderUnavailableError);
    expect(normalized.code).toBe("execution_error");
    expect((normalized.cause as Error)?.name).toBe("AI_LoadAPIKeyError");
  });
});

describe("a model call that stalled past a limit (FIX-861)", () => {
  // The AI SDK aborts a call past `timeout` with a plain `TimeoutError`
  // DOMException; the adapter wraps it with a message naming the limit.
  function stalled(message: string, sdkMessage: string): Error {
    const wrapped = new Error(message, { cause: new DOMException(sdkMessage, "TimeoutError") });
    wrapped.name = "ModelStreamError";
    return wrapped;
  }

  it("gives the turn timeout_error with the adapter's message, not execution_error", () => {
    const error = stalled("The model sent nothing for 4 minutes (timeout.firstChunkMs).", "First chunk timeout of 240000ms exceeded");
    const normalized = normalizeError(error);

    expect(normalized).toBeInstanceOf(TimeoutError);
    expect(normalized.code).toBe("timeout_error");
    expect(normalized.message).toBe("The model sent nothing for 4 minutes (timeout.firstChunkMs).");
    expect(normalized.cause).toBe(error);
  });

  it("reads a fallback list where every model stalled as a stall", () => {
    const error = new AggregateError(
      [
        stalled("The model sent nothing for 2s (timeout.firstChunkMs).", "First chunk timeout of 2000ms exceeded"),
        stalled("The model sent no answer within 3s (timeout.stepMs).", "Step timeout of 3000ms exceeded"),
      ],
      'All models in group "g" failed'
    );
    expect(normalizeError(error).code).toBe("timeout_error");
  });

  it("leaves another TimeoutError on the generic path", () => {
    // `AbortSignal.timeout` raises a TimeoutError of the same name: it is not a model-call limit.
    const error = new Error("fetch failed", { cause: new DOMException("The operation timed out.", "TimeoutError") });
    expect(normalizeError(error).code).toBe("execution_error");
  });
});

describe("a provider error reported while a reply streams", () => {
  // The AI SDK adapter wraps an error part as a `ModelStreamError` whose
  // cause is the provider's error, so it is classified by that cause.
  function midAnswer(cause: Error): Error {
    const wrapped = new Error(`Model provider error: ${cause.message}`, { cause });
    wrapped.name = "ModelStreamError";
    return wrapped;
  }

  it("classifies a 529 by its cause: provider_unavailable_error, retryable", () => {
    const error = midAnswer(makeApiCallError(529, "Overloaded"));
    const normalized = normalizeError(error);

    expect(normalized).toBeInstanceOf(ProviderUnavailableError);
    expect(normalized.code).toBe("provider_unavailable_error");
    expect(normalized.retryable).toBe(true);
    expect(normalized.message).toBe("Model provider error: Overloaded");
    expect(normalized.cause).toBe(error);
  });

  it("classifies a 429 by its cause as rate_limit_error", () => {
    expect(normalizeError(midAnswer(makeApiCallError(429, "Slow down"))).code).toBe("rate_limit_error");
  });

  it("leaves a wrapped error that is not the provider's on the generic path", () => {
    expect(normalizeError(midAnswer(new Error("boom"))).code).toBe("execution_error");
  });

  it("reads a fallback list whose every model failed this way", () => {
    const error = new AggregateError(
      [midAnswer(makeApiCallError(503, "Unavailable")), makeApiCallError(502, "Bad gateway")],
      'All models in group "g" failed'
    );
    const normalized = normalizeError(error);
    expect(normalized.code).toBe("provider_unavailable_error");
    expect(normalized.cause).toBe(error);
  });

  it("leaves a fallback list whose models failed in different ways on the generic path, in either order", () => {
    const overflow = makeApiCallError(400, "This model's maximum context length is 8192 tokens");
    const unavailable = makeApiCallError(503, "Unavailable");
    for (const errors of [[overflow, unavailable], [unavailable, overflow]]) {
      expect(normalizeError(new AggregateError(errors, 'All models in group "g" failed')).code).toBe("execution_error");
    }
  });

  it("leaves a fallback list with an unclassified failure on the generic path", () => {
    const error = new AggregateError(
      [midAnswer(makeApiCallError(503, "Unavailable")), new Error("boom")],
      'All models in group "g" failed'
    );
    expect(normalizeError(error).code).toBe("execution_error");
  });
});

describe("a cut-off answer", () => {
  it("gives the turn provider_unavailable_error with the cut-off named, retryable", () => {
    const cutOff = cutOffAnswerError();
    const error = new Error(cutOff.message, { cause: cutOff });
    error.name = "ModelStreamError";
    const normalized = normalizeError(error);

    expect(normalized).toBeInstanceOf(ProviderUnavailableError);
    expect(normalized.retryable).toBe(true);
    expect(normalized.message).toBe("The provider stopped the answer before it finished (finish reason: interrupted).");
  });
});

/**
 * The SDK asks a busy provider three times, then throws a `RetryError` that
 * holds the last refusal. That is how a rate limit or an outage ends a turn
 * most often, so the turn must say which it was. Real turns, over the real
 * adapter and the SDK's own retry.
 */
describe("a provider that refused every try the SDK made", () => {
  // A text reply is streamed; an answer in a declared shape is not.
  async function turnError(refusal: () => Error, streamed: boolean) {
    const calls = { doStream: 0, doGenerate: 0 };
    const refuse = (call: keyof typeof calls) => async (): Promise<never> => {
      calls[call]++;
      throw refusal();
    };
    const model = wrapAiSdkModel(new MockLanguageModelV3({ doGenerate: refuse("doGenerate"), doStream: refuse("doStream") }));
    const answer = streamed
      ? generator({ name: "answer", inputSchema: z.string(), model, prompt: "Answer.", itemVisibility: { client: true, history: true } })
      : generator({ name: "answer", inputSchema: z.string(), outputSchema: z.object({ answer: z.string() }), model, prompt: "Answer.", itemVisibility: { client: true, history: true } });
    const flow = defineFlow({ kind: "chat", actions: { reply: { inputSchema: z.string(), block: answer } } })();
    const { error } = await runAction({ orgId: DEFAULT_ORG_ID, userId: "u1", sessionId: "s1", flow, actionName: "reply", input: "hi", stores: createInMemoryStores(), runtimeConfig: {} });
    return { calls, code: error?.code, retryable: error?.retryable };
  }

  /** What a provider answers with. `retry-after-ms` keeps the SDK's two waits short. */
  const refused = (statusCode: number | undefined, message: string, responseBody?: string) => () =>
    new APICallError({ message, url: "https://provider.example", requestBodyValues: {}, statusCode, responseHeaders: { "retry-after-ms": "1" }, responseBody, isRetryable: true });

  it.each([
    ["a rate limit", refused(429, "Slow down"), "rate_limit_error"],
    ["an outage", refused(529, "Overloaded"), "provider_unavailable_error"],
    ["a gateway timeout", refused(504, "Gateway"), "timeout_error"],
    ["no connection", refused(undefined, "Cannot connect to API: connect ECONNREFUSED"), "provider_unavailable_error"]
  ])("names %s on the failed turn, streamed or not", async (_name, refusal, code) => {
    expect(await turnError(refusal, true)).toEqual({ calls: { doStream: 3, doGenerate: 0 }, code, retryable: true });
    expect(await turnError(refusal, false)).toEqual({ calls: { doStream: 0, doGenerate: 3 }, code, retryable: true });
  });

  // OpenAI answers an account with no budget left with a 429 too. Another turn
  // can't be paid for either, so it must not be offered or queued again.
  it("doesn't call an account out of budget a rate limit, though its status is one", async () => {
    const spent = refused(429, "You exceeded your current quota", JSON.stringify({ error: { code: "insufficient_quota", type: "insufficient_quota" } }));
    for (const streamed of [true, false]) {
      expect(await turnError(spent, streamed)).toMatchObject({ code: "execution_error", retryable: false });
    }
  });
});
