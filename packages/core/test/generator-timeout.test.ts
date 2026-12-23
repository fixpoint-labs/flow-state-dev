/**
 * A generator's `timeout` (FIX-861): it reaches every model call the generator
 * makes, whichever path runs it, and a limit that can't be one is refused when
 * the generator is defined. The defaults themselves live in the AI SDK adapter
 * (`test/models/model-call-limits.test.ts`).
 */
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { generator } from "../src";
import type { GeneratorModel, GeneratorModelCallOptions } from "../src/types";
import { createMockContext, runForTest } from "./helpers";

const finish = {
  type: "finish" as const,
  finishReason: "stop",
  fullResult: { text: "ok", finishReason: "stop" },
};

/** A model with only the methods `methods` names, recording each call's options. */
function recordingModel(methods: Array<"generate" | "generateStep" | "stream" | "streamStep">) {
  const seen: GeneratorModelCallOptions[] = [];
  const model: GeneratorModel = {
    modelId: "rec",
    async generate(options) {
      if (!methods.includes("generate")) throw new Error("generate not expected");
      seen.push(options);
      return { text: "ok", structuredOutput: { ok: true } };
    },
  };
  if (methods.includes("generateStep")) {
    model.generateStep = async (options) => {
      seen.push(options);
      return { text: "ok", structuredOutput: { ok: true }, finishReason: "stop" };
    };
  }
  if (methods.includes("stream")) {
    model.stream = async function* (options) {
      seen.push(options);
      yield { type: "text_delta" as const, textDelta: "ok" };
      yield finish;
    };
  }
  if (methods.includes("streamStep")) {
    model.streamStep = async function* (options) {
      seen.push(options);
      yield { type: "text_delta" as const, textDelta: "ok" };
      yield finish;
    };
  }
  return { model, seen };
}

const timeout = { stepMs: 20_000 };

describe("generator timeout", () => {
  it.each([
    ["an unstreamed SDK-owned call (generate)", ["generate"]],
    ["an unstreamed framework-owned step (generateStep)", ["generate", "generateStep"]],
  ] as const)("reaches %s", async (_label, methods) => {
    const { model, seen } = recordingModel([...methods]);
    const block = generator({ name: "judge", model, prompt: "p", outputSchema: z.object({ ok: z.boolean() }), timeout });
    await runForTest(block, {}, createMockContext());
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((o) => o.timeout === timeout)).toBe(true);
  });

  it.each([
    ["a streamed SDK-owned call (stream)", ["generate", "stream"]],
    ["a streamed framework-owned step (streamStep)", ["generate", "streamStep"]],
  ] as const)("reaches %s", async (_label, methods) => {
    const { model, seen } = recordingModel([...methods]);
    const block = generator({
      name: "chat",
      model,
      prompt: "p",
      itemVisibility: { client: true, history: true },
      timeout: false,
    });
    const ctx = createMockContext({ response: { emit: () => {}, getItems: () => [] } as never } as never);
    await runForTest(block, {}, ctx);
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((o) => o.timeout === false)).toBe(true);
  });

  it("leaves timeout unset when the generator sets none, so the adapter's defaults apply", async () => {
    const { model, seen } = recordingModel(["generate"]);
    const block = generator({ name: "plain", model, prompt: "p", outputSchema: z.object({ ok: z.boolean() }) });
    await runForTest(block, {}, createMockContext());
    expect(seen[0]!.timeout).toBeUndefined();
  });

  it.each([
    [{ totalMs: 1000 }, "`timeout.totalMs` is not a model-call limit"],
    [{ toolMs: 1000 }, "`timeout.toolMs` is not a model-call limit"],
    [{ chunkMs: 0 }, "`timeout.chunkMs` must be a positive number of milliseconds"],
    [{ stepMs: -5 }, "`timeout.stepMs` must be a positive number of milliseconds"],
    [{ firstChunkMs: Number.POSITIVE_INFINITY }, "`timeout.firstChunkMs` must be a positive number"],
    [{ firstChunkMs: Number.NaN }, "`timeout.firstChunkMs` must be a positive number"],
    [{ firstChunkMs: "1000" }, "`timeout.firstChunkMs` must be a positive number"],
    [true, "`timeout` must be an object of limits or `false`"],
  ])("refuses %j when the generator is defined", (bad, message) => {
    expect(() => generator({ name: "bad", model: "m", prompt: "p", timeout: bad as never })).toThrow(message);
  });
});
