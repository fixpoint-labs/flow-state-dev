/**
 * `ContextLengthError`: a model call whose prompt passed the model's context
 * window. It lives in core so a flow can rescue it by class
 * (`.rescue([{ when: [ContextLengthError], ... }])`) and compact before
 * answering again. One class and one pattern: the engine reports the same
 * class after a request fails.
 */
import { describe, expect, it } from "vitest";
import { ContextLengthError, FlowError } from "../src";
import { contextLengthErrorFrom } from "../src/internal";

describe("ContextLengthError", () => {
  it("is a FlowError with the context_length_error code that a retry of the same prompt can't fix", () => {
    const error = new ContextLengthError("This model's maximum context length is 8192 tokens");
    expect(error).toBeInstanceOf(FlowError);
    expect(error.name).toBe("ContextLengthError");
    expect(error.code).toBe("context_length_error");
    expect(error.retryable).toBe(false);
  });

  it.each([
    "This model's maximum context length is 128000 tokens. However, your messages resulted in 130000 tokens.",
    "prompt is too long: 205000 tokens > 200000 maximum",
    "The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).",
    "This model's maximum prompt length is 131072 but the request contains 200000 tokens.",
    "context_length_exceeded",
    "Input is too long for requested model.",
    "Prompt contains 40000 tokens and 0 draft tokens, too large for model with 32768 maximum context length",
    "Please reduce the length of the messages or completion.",
  ])("reads a provider's overflow message as a context-length error: %s", (message) => {
    const error = contextLengthErrorFrom(new Error(message));
    expect(error).toBeInstanceOf(ContextLengthError);
    expect(error?.cause).toBeInstanceOf(Error);
  });

  it("does not read a max-output-tokens setting error as an overflow, which folding can't fix", () => {
    const outputLimit = new Error(
      "max_tokens: 100000 > 64000, which is the maximum allowed number of output tokens for claude-opus"
    );
    expect(contextLengthErrorFrom(outputLimit)).toBeUndefined();
    expect(contextLengthErrorFrom(new Error("boom"))).toBeUndefined();
  });

  it.each([
    // Bedrock's throttling text, as a retry wrapper that dropped the 429 reports it.
    "Failed after 3 attempts. Last error: Too many tokens, please wait before trying again.",
    "max_tokens: requested 200000 exceeds the maximum tokens allowed for this model",
  ])("does not read a rate limit or an output-token setting as an overflow: %s", (message) => {
    expect(contextLengthErrorFrom(new Error(message))).toBeUndefined();
  });

  it("reads an overflow only off a request the provider refused as too large (400 or 413), never a rate limit", () => {
    const withStatus = (message: string, statusCode: number) => Object.assign(new Error(message), { statusCode });
    expect(contextLengthErrorFrom(withStatus("Too many tokens, please wait before trying again.", 429))).toBeUndefined();
    expect(contextLengthErrorFrom(withStatus("prompt is too long: 205000 tokens > 200000 maximum", 400))).toBeInstanceOf(ContextLengthError);
    expect(contextLengthErrorFrom(withStatus("Input is too long for requested model.", 413))).toBeInstanceOf(ContextLengthError);
  });

  it("reads a fallback list whose every model overflowed as an overflow, and one where another failed as not", () => {
    const overflow = (model: string) => new Error(`${model}: This model's maximum context length is 8192 tokens`);
    const all = new AggregateError([overflow("a"), overflow("b")], "group failed");
    expect(contextLengthErrorFrom(all)).toBeInstanceOf(ContextLengthError);

    const mixed = new AggregateError([overflow("a"), new Error("Service Unavailable")], "group failed");
    expect(contextLengthErrorFrom(mixed)).toBeUndefined();
  });

  it("passes an existing ContextLengthError through as is", () => {
    const error = new ContextLengthError("over");
    expect(contextLengthErrorFrom(error)).toBe(error);
  });
});
