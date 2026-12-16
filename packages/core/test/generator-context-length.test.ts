/**
 * The generator raises `ContextLengthError` where the model call fails, so a
 * flow can rescue it by class and compact before answering again. The error
 * says whether it came on the generator's first model call: only then has no
 * tool run and nothing streamed, so only then is answering again safe.
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ContextLengthError, generator, handler } from "../src";
import { createFallbackModel } from "../src/models/fallbackModel";
import type { GeneratorModel, GeneratorModelResult } from "../src/types/model";
import { createMockContext, runForTest } from "./helpers";

const OVERFLOW = "This model's maximum context length is 8192 tokens. However, your messages resulted in 9100 tokens.";

/** A provider's overflow error, the shape the AI SDK throws (a 400 that will not change on retry). */
function overflowError(message = OVERFLOW): Error {
  return Object.assign(new Error(message), { statusCode: 400, isRetryable: false });
}

const lookup = handler({
  name: "lookup",
  inputSchema: z.object({ q: z.string() }),
  outputSchema: z.object({ found: z.string() }),
  execute: () => ({ found: "x" }),
});

describe("the generator at an overflowing model call", () => {
  it("raises ContextLengthError on its first model call, marked as first", async () => {
    const model: GeneratorModel = {
      modelId: "small",
      async generate() {
        throw overflowError();
      },
    };
    const block = generator({ name: "answer", model, prompt: "p" });

    const error = await runForTest(block, "hi", createMockContext()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ContextLengthError);
    expect((error as ContextLengthError).firstModelCall).toBe(true);
    expect((error as ContextLengthError).cause).toBeInstanceOf(Error);
  });

  it("marks an overflow after a tool ran as not first, so nobody answers again and runs the tool twice", async () => {
    let steps = 0;
    const model: GeneratorModel = {
      modelId: "step-model",
      async generate() {
        throw new Error("step model only");
      },
      async generateStep(): Promise<GeneratorModelResult> {
        steps += 1;
        if (steps === 1) {
          return { toolCalls: [{ toolCallId: "c1", toolName: "lookup", args: { q: "a" } }], finishReason: "tool-calls" };
        }
        throw overflowError();
      },
    };
    const block = generator({ name: "answer", model, prompt: "p", tools: [lookup] });

    const error = await runForTest(block, "hi", createMockContext()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ContextLengthError);
    expect((error as ContextLengthError).firstModelCall).toBe(false);
  });

  it("marks an overflow after a tool ran on a model that runs its own tool loop as not first", async () => {
    const model: GeneratorModel = {
      modelId: "legacy",
      async generate(options) {
        // The SDK-owned loop: the model runs the tool, then the next step overflows.
        await options.tools![0]!.execute!({ q: "a" }, { toolCallId: "c1" } as never);
        throw overflowError();
      },
    };
    const block = generator({ name: "answer", model, prompt: "p", tools: [lookup] });

    const error = await runForTest(block, "hi", createMockContext()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ContextLengthError);
    expect((error as ContextLengthError).firstModelCall).toBe(false);
  });

  it("raises ContextLengthError when every model of a fallback list overflowed", async () => {
    const overflowing = (modelId: string): GeneratorModel => ({
      modelId,
      async generate() {
        throw overflowError(`${modelId}: ${OVERFLOW}`);
      },
    });
    const model = createFallbackModel({
      groupName: "group",
      models: [
        { model: overflowing("a"), modelId: "a", providerName: "openai" },
        { model: overflowing("b"), modelId: "b", providerName: "openai" },
      ],
      retryPolicy: { maxAttemptsPerModel: 1, baseDelayMs: 0, maxDelayMs: 0 },
    });
    const block = generator({ name: "answer", model, prompt: "p" });

    const error = await runForTest(block, "hi", createMockContext()).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ContextLengthError);
    expect((error as ContextLengthError).firstModelCall).toBe(true);
  });

  it("leaves any other model failure as it was", async () => {
    const failure = new Error("Service Unavailable");
    const model: GeneratorModel = {
      modelId: "down",
      async generate() {
        throw failure;
      },
    };
    const block = generator({ name: "answer", model, prompt: "p" });

    await expect(runForTest(block, "hi", createMockContext())).rejects.toBe(failure);
  });
});
