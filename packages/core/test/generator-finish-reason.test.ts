/**
 * A reply the model stopped short says so: the generator stamps a `length`
 * or `content-filter` finish of its last step on the reply's `message` item
 * as `finishReason`, on the streamed and the unstreamed loop. A normal reply,
 * and a step that wrote no text, carry no `finishReason`.
 */
import { describe, expect, it } from "vitest";
import { generator } from "../src";
import type { GeneratorModel, GeneratorModelStreamChunk } from "../src/types/model";
import { createMockContext, runForTest } from "./helpers";

type Event = { type: string; item?: Record<string, unknown> };

function streamedModel(text: string, finishReason: string): GeneratorModel {
  return {
    modelId: "stream-model",
    async generate() {
      throw new Error("generate must not be called");
    },
    async *streamStep(): AsyncGenerator<GeneratorModelStreamChunk> {
      if (text.length > 0) yield { type: "text_delta", textDelta: text };
      yield { type: "finish", finishReason, fullResult: { text, finishReason } };
    },
  };
}

function unstreamedModel(text: string, finishReason: string): GeneratorModel {
  return {
    modelId: "generate-model",
    async generate() {
      return { text, finishReason };
    },
  };
}

async function doneMessage(model: GeneratorModel, stream: boolean) {
  const events: Event[] = [];
  const ctx = createMockContext({
    response: {
      emit: (event: unknown) => {
        events.push(event as Event);
      },
      getItems: () => events.filter((e) => e.item).map((e) => e.item),
    } as never,
  } as never);
  await runForTest(
    generator({ name: "gen", model, prompt: "p", stream, itemVisibility: { client: true, history: true } } as never),
    {},
    ctx
  );
  return events.find((e) => e.type === "item.done" && e.item?.type === "message")?.item;
}

describe("generator — finishReason on the reply", () => {
  for (const [label, modelOf, stream] of [
    ["streamed", streamedModel, true],
    ["unstreamed", unstreamedModel, false],
  ] as const) {
    it.each(["length", "content-filter"])(`stamps a ${label} reply that finished on %s`, async (reason) => {
      const message = await doneMessage(modelOf("Stopped here", reason), stream);
      expect(message).toMatchObject({ finishReason: reason });
      expect((message!.content as Array<{ text: string }>)[0]!.text).toBe("Stopped here");
    });

    it(`leaves a normal ${label} reply unmarked`, async () => {
      const message = await doneMessage(modelOf("Whole answer.", "stop"), stream);
      expect(message).toBeDefined();
      expect(message).not.toHaveProperty("finishReason");
    });
  }

  it("does not stamp a streamed reply with no text", async () => {
    const message = await doneMessage(streamedModel("", "length"), true);
    expect(message).toBeDefined();
    expect(message).not.toHaveProperty("finishReason");
  });
});
