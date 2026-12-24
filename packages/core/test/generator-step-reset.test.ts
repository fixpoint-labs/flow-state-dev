/**
 * The generator's side of a restarted model step (FIX-3375): a `step_reset`
 * chunk rewinds what the step streamed so far, so the person sees one
 * answer. The message text goes back to its length at the step's start and
 * is re-placed with `content.added` on the same part; the paragraph break
 * between steps is armed again; an open reasoning item rewinds and a
 * finished one stays; a step's citations are held to its `finish` and
 * dropped on the reset; and what a withdrawn or failed attempt spent is
 * counted.
 *
 * Every assertion on what a person sees reads the emitted events the way a
 * client does (`content.added` replaces the part, `content.delta` appends),
 * never the generator's internals.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { generator, handler } from "../src";
import { setAttemptUsage } from "../src/models/step-attempt";
import type { GeneratorModel, GeneratorModelStreamChunk } from "../src/types/model";
import { createMockContext, runForTest } from "./helpers";

type Event = { type: string; item?: Record<string, unknown>; itemId?: string; contentIndex?: number; delta?: string; content?: { text?: string } };
type Step = Array<GeneratorModelStreamChunk | Error>;

function streamStepModel(script: Step[]): GeneratorModel {
  let call = 0;
  return {
    modelId: "stream-step-model",
    async generate() {
      throw new Error("generate must not be called");
    },
    async *streamStep() {
      const chunks = script[call++];
      if (chunks === undefined) throw new Error(`no script for step ${call - 1}`);
      for (const chunk of chunks) {
        if (chunk instanceof Error) throw chunk;
        yield chunk;
      }
    },
  };
}

const finish = (text: string, extra: Record<string, unknown> = {}): GeneratorModelStreamChunk => ({
  type: "finish",
  finishReason: "stop",
  fullResult: { text, finishReason: "stop", ...extra },
});

function harness() {
  const events: Event[] = [];
  const onGeneratorModelResult = vi.fn();
  const ctx = createMockContext({
    response: {
      emit: (event: unknown) => {
        events.push(event as Event);
      },
      getItems: () => events.filter((e) => e.item).map((e) => e.item),
    } as never,
    _runtimeHooks: { onGeneratorModelResult },
  } as never);
  return { events, ctx, onGeneratorModelResult };
}

/** Each item's text as a client reads the events: added replaces, delta appends. */
function readerText(events: Event[]): Map<string, string> {
  const parts = new Map<string, string>();
  for (const e of events) {
    if (e.itemId === undefined) continue;
    const key = e.itemId;
    if (e.type === "content.added") parts.set(key, e.content?.text ?? "");
    else if (e.type === "content.delta") parts.set(key, (parts.get(key) ?? "") + (e.delta ?? ""));
    else if (e.type === "content.done") parts.set(key, e.content?.text ?? "");
  }
  return parts;
}

function messageId(events: Event[]): string {
  const added = events.find((e) => e.type === "item.added" && e.item?.type === "message");
  return added!.item!.id as string;
}

function run(model: GeneratorModel, ctx: ReturnType<typeof harness>["ctx"], tools: unknown[] = []) {
  return runForTest(
    generator({
      name: "reset-gen",
      model,
      prompt: "p",
      tools: tools as never,
      itemVisibility: { client: true, history: true },
    }),
    {},
    ctx
  );
}

describe("generator — step_reset", () => {
  it("replaces the half answer with the new one, live and in the stored message", async () => {
    const { events, ctx } = harness();
    const model = streamStepModel([
      [
        { type: "text_delta", textDelta: "half an" },
        { type: "step_reset" },
        { type: "text_delta", textDelta: "Final answer." },
        finish("Final answer."),
      ],
    ]);

    await expect(run(model, ctx)).resolves.toBe("Final answer.");
    const id = messageId(events);
    // Right after the reset, a reader holds the step's start: nothing.
    const resetAt = events.findIndex((e, i) => i > 0 && e.type === "content.added" && e.itemId === id && events.slice(0, i).some((p) => p.type === "content.delta"));
    expect(resetAt).toBeGreaterThan(0);
    expect(readerText(events.slice(0, resetAt + 1)).get(id)).toBe("");
    expect(readerText(events).get(id)).toBe("Final answer.");
    const done = events.find((e) => e.type === "item.done" && e.item?.type === "message");
    expect((done!.item!.content as Array<{ text: string }>)[0]!.text).toBe("Final answer.");
  });

  it("keeps an earlier step's text and re-arms the paragraph break", async () => {
    const { events, ctx } = harness();
    const lookup = handler({
      name: "lookup",
      inputSchema: z.object({ q: z.string() }),
      outputSchema: z.object({ a: z.string() }),
      execute: () => ({ a: "x" }),
    });
    const model = streamStepModel([
      [
        { type: "text_delta", textDelta: "One." },
        {
          type: "finish",
          finishReason: "tool-calls",
          fullResult: { text: "One.", finishReason: "tool-calls", toolCalls: [{ toolCallId: "c1", toolName: "lookup", args: { q: "x" } }] },
        },
      ],
      [
        { type: "text_delta", textDelta: "half" },
        { type: "step_reset" },
        { type: "text_delta", textDelta: "Two." },
        finish("Two."),
      ],
    ]);

    await expect(run(model, ctx, [lookup])).resolves.toBe("One.\n\nTwo.");
    expect(readerText(events).get(messageId(events))).toBe("One.\n\nTwo.");
    // At the reset, the reader holds the first step's text and only that.
    const deltas = events.filter((e) => e.type === "content.added" && e.itemId === messageId(events));
    expect(deltas.at(-1)?.content?.text).toBe("One.");
  });

  it("emits no content.added for a reset before the step showed text", async () => {
    const { events, ctx } = harness();
    const model = streamStepModel([
      [{ type: "step_reset" }, { type: "text_delta", textDelta: "ok" }, finish("ok")],
    ]);
    await expect(run(model, ctx)).resolves.toBe("ok");
    expect(events.filter((e) => e.type === "content.added" && e.itemId === messageId(events))).toHaveLength(1);
  });

  it("rewinds open reasoning, so one item never holds both attempts' reasoning", async () => {
    const { events, ctx } = harness();
    const model = streamStepModel([
      [
        { type: "reasoning_delta", reasoningDelta: "first try" },
        { type: "step_reset" },
        { type: "reasoning_delta", reasoningDelta: "second try" },
        { type: "text_delta", textDelta: "A" },
        finish("A"),
      ],
    ]);
    await run(model, ctx);
    const reasoningItems = events.filter((e) => e.type === "item.added" && e.item?.type === "reasoning");
    expect(reasoningItems).toHaveLength(1);
    expect(readerText(events).get(reasoningItems[0]!.item!.id as string)).toBe("second try");
  });

  it("keeps finished reasoning and opens a new item for the new attempt's", async () => {
    const { events, ctx } = harness();
    const model = streamStepModel([
      [
        { type: "reasoning_delta", reasoningDelta: "first try" },
        { type: "text_delta", textDelta: "half" },
        { type: "step_reset" },
        { type: "reasoning_delta", reasoningDelta: "second try" },
        { type: "text_delta", textDelta: "A" },
        finish("A"),
      ],
    ]);
    await expect(run(model, ctx)).resolves.toBe("A");
    const reasoningIds = events
      .filter((e) => e.type === "item.added" && e.item?.type === "reasoning")
      .map((e) => e.item!.id as string);
    expect(reasoningIds).toHaveLength(2);
    const text = readerText(events);
    expect(text.get(reasoningIds[0]!)).toBe("first try");
    expect(text.get(reasoningIds[1]!)).toBe("second try");
    const doneReasoning = events.filter((e) => e.type === "item.done" && e.item?.type === "reasoning");
    expect(doneReasoning.map((e) => e.item!.id)).toEqual(reasoningIds);
    expect(text.get(messageId(events))).toBe("A");
  });

  it("withdraws a later step's reasoning without touching an earlier step's finished reasoning", async () => {
    const { events, ctx } = harness();
    const lookup = handler({
      name: "lookup",
      inputSchema: z.object({ q: z.string() }),
      outputSchema: z.object({ a: z.string() }),
      execute: () => ({ a: "x" }),
    });
    const model = streamStepModel([
      [
        { type: "reasoning_delta", reasoningDelta: "r1" },
        { type: "text_delta", textDelta: "One." },
        {
          type: "finish",
          finishReason: "tool-calls",
          fullResult: { text: "One.", finishReason: "tool-calls", toolCalls: [{ toolCallId: "c1", toolName: "lookup", args: { q: "x" } }] },
        },
      ],
      [
        { type: "reasoning_delta", reasoningDelta: "BAD" },
        { type: "step_reset" },
        { type: "text_delta", textDelta: "good" },
        finish("good"),
      ],
    ]);
    await run(model, ctx, [lookup]);
    const text = readerText(events);
    const reasoningIds = events
      .filter((e) => e.type === "item.added" && e.item?.type === "reasoning")
      .map((e) => e.item!.id as string);
    expect(text.get(reasoningIds[0]!)).toBe("r1");
    for (const id of reasoningIds) expect(text.get(id)).not.toContain("BAD");
    // Every reasoning delta lands on an item that was added and not yet done.
    const open = new Set<string>();
    for (const e of events) {
      if (e.type === "item.added" && e.item?.type === "reasoning") open.add(e.item.id as string);
      if (e.type === "item.done" && e.item?.type === "reasoning") open.delete(e.item.id as string);
      if (e.type === "content.delta" && reasoningIds.includes(e.itemId!)) expect(open.has(e.itemId!)).toBe(true);
    }
  });

  it("holds a step's citations to its finish and drops the withdrawn attempt's", async () => {
    const { events, ctx } = harness();
    const source = (url: string): GeneratorModelStreamChunk => ({
      type: "source_url",
      source: { type: "source", sourceType: "url", id: url, url },
    });
    const model = streamStepModel([
      [
        source("https://first.example"),
        { type: "text_delta", textDelta: "half" },
        { type: "step_reset" },
        source("https://second.example"),
        { type: "text_delta", textDelta: "A" },
        finish("A"),
      ],
    ]);
    await run(model, ctx);
    const sources = events.filter((e) => e.type === "item.added" && e.item?.type === "source");
    expect(sources.map((e) => e.item!.url)).toEqual(["https://second.example"]);
  });

  it("counts what the withdrawn attempt spent, and what a failed final attempt spent before it ends the turn", async () => {
    const { ctx, onGeneratorModelResult } = harness();
    const failed = new Error("Model provider error: server overloaded");
    failed.name = "ModelStreamError";
    setAttemptUsage(failed, { promptTokens: 30, completionTokens: 3, totalTokens: 33 });
    const model = streamStepModel([
      [
        { type: "text_delta", textDelta: "half" },
        { type: "step_reset", usage: { promptTokens: 20, completionTokens: 2, totalTokens: 22 } },
        { type: "text_delta", textDelta: "half again" },
        failed,
      ],
    ]);

    await expect(run(model, ctx)).rejects.toThrow(/server overloaded/);
    const ledger = onGeneratorModelResult.mock.calls
      .map(([payload]) => payload)
      .filter((p) => p.countsIn === "ledger")
      .map((p) => p.usage.totalTokens);
    expect(ledger).toEqual([22, 33]);
  });
});
