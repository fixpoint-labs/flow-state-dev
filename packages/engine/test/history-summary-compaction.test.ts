/**
 * Compaction on core's `historySummary` (FIX-2174), run on the engine: the
 * three ways into the one fold, which moves the mark the model reads from
 * and never deletes a stored item.
 *
 * - a token budget (`foldAt: { tokens }`), measured with the flow's token
 *   counter, folds big turns before the turn trigger would;
 * - `answering(answer)` runs the fold beside the answer, and on a
 *   `ContextLengthError` at the answer's first model call compacts and
 *   answers once more;
 * - `compact` folds every settled turn on request, in batches, with
 *   instructions for the summarize block.
 *
 * The summarize block is a handler that folds deterministically (each turn's
 * first word), so each assertion names exactly which turns the summary holds
 * and which the model reads word for word. The real-provider proof is the
 * goal check.
 */
import { DEFAULT_ORG_ID, estimateTokenCounter, defineFlow, generator, handler, sequencer, utility } from "@flow-state-dev/core";
import type { GeneratorModel, LLMMessage } from "@flow-state-dev/core/types";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { runAction } from "../src";
import { createInMemoryStores } from "../src/host";
import type { StoreRegistry } from "../src/stores/types";

type ModelCall = { messages: LLMMessage[] };

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c: { text?: string }) => c.text ?? "").join("");
  return JSON.stringify(content);
}

/** The words a turn's user message opens with: "u3" for turn 3, whatever padding follows. */
const firstWord = (m: LLMMessage) => textOf(m.content).split(" ")[0]!;

/** Folds each turn's first user word into the summary: "u1 u2 …". Records each call's input. */
function foldingSummarize(seen: Array<{ summary: string | null; turns: LLMMessage[]; instructions?: string }> = []) {
  return handler({
    name: "earlier-turns",
    inputSchema: z.object({ summary: z.string().nullable(), turns: z.array(z.any()), instructions: z.string().optional() }),
    outputSchema: z.object({ summary: z.string() }),
    execute: (input) => {
      seen.push(input as never);
      const said = (input.turns as LLMMessage[]).filter((m) => m.role === "user").map(firstWord);
      return { summary: [input.summary, ...said].filter((part) => part !== null && part !== "").join(" ") };
    }
  });
}

function recordingModel(calls: ModelCall[], options: { overflowWhen?: (messages: LLMMessage[]) => boolean } = {}): GeneratorModel {
  return {
    modelId: "mock",
    async generate(call: { messages: LLMMessage[] }) {
      calls.push({ messages: call.messages });
      if (options.overflowWhen?.(call.messages)) {
        throw Object.assign(new Error("This model's maximum context length is 8192 tokens."), { statusCode: 400 });
      }
      return { text: `answer ${calls.length}` };
    }
  } as unknown as GeneratorModel;
}

async function say(
  stores: StoreRegistry,
  flow: { kind: string },
  n: number,
  options: { pad?: number; actionName?: string; input?: unknown } = {}
) {
  const result = await runAction({
    orgId: DEFAULT_ORG_ID,
    flow: flow as never,
    actionName: options.actionName ?? "run",
    input: options.input ?? `u${n} ${"x".repeat(options.pad ?? 0)}`,
    requestId: `req_${String(n).padStart(3, "0")}`,
    userId: "u",
    sessionId: "s",
    stores,
    runtimeConfig: {}
  });
  // Distinct start times, so the window's order is the order spoken.
  await new Promise((resolve) => setTimeout(resolve, 2));
  return result;
}

function systemOf(call: ModelCall | undefined): string {
  return (call?.messages ?? []).filter((m) => m.role === "system").map((m) => textOf(m.content)).join("\n");
}

function usersOf(call: ModelCall | undefined): string[] {
  return (call?.messages ?? []).filter((m) => m.role === "user").map(firstWord);
}

async function summaryState(stores: StoreRegistry) {
  return (await stores.resourceState.get("session", "s", "historySummary"))?.state as Record<string, any>;
}

describe("historySummary compaction on the engine", () => {
  it("folds big turns once the turns the model reads pass the token budget, long before the turn trigger", async () => {
    const stores = createInMemoryStores();
    const calls: ModelCall[] = [];
    const earlier = utility.historySummary({ summarize: foldingSummarize(), foldAt: { tokens: 1_000 } });
    const answer = generator({ name: "answer", model: recordingModel(calls), prompt: "You answer.", history: true, uses: [earlier.mixin] });
    const flow = defineFlow({
      kind: "budget-chat",
      // A 50-turn window folds by turns only past 37 turns.
      session: { historyWindow: { turns: 50 } },
      actions: { run: { block: sequencer({ name: "chat", inputSchema: z.string() }).tap(earlier.fold).step(answer), userMessage: (input: string) => input } }
    })();

    // Each turn's user message is about 300 tokens by the estimate (4 characters a token).
    for (let n = 1; n <= 6; n++) await say(stores, flow, n, { pad: 1_200 });

    const state = await summaryState(stores);
    expect(state.foldsBy).toMatchObject({ tokens: state.folds, turns: 0, overflow: 0, manual: 0 });
    expect(state.folds).toBeGreaterThan(0);
    // What the last answer read: the summary, and only the turns after its mark, within the budget.
    const last = calls.at(-1)!;
    expect(usersOf(last)).not.toContain("u1");
    expect(systemOf(last)).toContain("<earlier-conversation>\nu1");
  });

  /** A chat whose answer is wrapped in `answering`, with a `compact` action beside it. */
  function wrappedChat(options: {
    window?: number;
    foldAt?: { tokens: number };
    model: GeneratorModel;
    summarize?: ReturnType<typeof foldingSummarize>;
    tools?: never[];
  }) {
    const earlier = utility.historySummary({
      summarize: options.summarize ?? foldingSummarize(),
      ...(options.foldAt !== undefined ? { foldAt: options.foldAt } : {})
    });
    const answer = generator({
      name: "answer",
      model: options.model,
      prompt: "You answer.",
      history: true,
      uses: [earlier.mixin],
      ...(options.tools !== undefined ? { tools: options.tools } : {})
    });
    return defineFlow({
      kind: "wrapped-chat",
      session: { historyWindow: { turns: options.window ?? 50 } },
      actions: {
        run: { block: sequencer({ name: "chat", inputSchema: z.string() }).step(earlier.answering(answer)), userMessage: (input: string) => input },
        compact: { block: earlier.compact }
      }
    })();
  }

  it("answers once more after compacting when the answer's first model call overflows the model's window", async () => {
    const stores = createInMemoryStores();
    const calls: ModelCall[] = [];
    // The model's window holds four turns; a fifth makes the prompt overflow.
    const model = recordingModel(calls, { overflowWhen: (messages) => usersOf({ messages }).length > 4 });
    const flow = wrappedChat({ model });
    for (let n = 1; n <= 4; n++) await say(stores, flow, n);

    const result = await say(stores, flow, 5);

    expect(result.error).toBeUndefined();
    // The overflowing call, then exactly one more, which read the summary and this turn's input.
    expect(calls).toHaveLength(6);
    expect(usersOf(calls[4])).toEqual(["u1", "u2", "u3", "u4", "u5"]);
    expect(usersOf(calls[5])).toEqual(["u5"]);
    expect(systemOf(calls[5])).toContain("<earlier-conversation>\nu1 u2 u3 u4\n</earlier-conversation>");
    expect((await summaryState(stores)).foldsBy).toMatchObject({ overflow: 1, manual: 0, turns: 0, tokens: 0 });
  });

  it("does not answer a second time when the answer overflows again, and fails the turn with the context-length error", async () => {
    const stores = createInMemoryStores();
    const calls: ModelCall[] = [];
    // This turn's own content is past the window: no fold of earlier turns saves it.
    const model = recordingModel(calls, { overflowWhen: (messages) => usersOf({ messages }).includes("u3") });
    const flow = wrappedChat({ model });
    for (let n = 1; n <= 2; n++) await say(stores, flow, n);

    const result = await say(stores, flow, 3);

    expect(result.error?.code).toBe("context_length_error");
    expect(calls.slice(2)).toHaveLength(2);
  });

  it("does not answer again when the overflow came after a tool ran, so the tool never runs twice", async () => {
    const stores = createInMemoryStores();
    let toolRuns = 0;
    const lookup = handler({
      name: "lookup",
      inputSchema: z.object({ q: z.string() }),
      outputSchema: z.object({ found: z.string() }),
      execute: () => {
        toolRuns += 1;
        return { found: "a long document" };
      }
    });
    let steps = 0;
    const model = {
      modelId: "step-model",
      async generate() {
        throw new Error("step model only");
      },
      async generateStep() {
        steps += 1;
        if (steps === 1) return { toolCalls: [{ toolCallId: "c1", toolName: "lookup", args: { q: "doc" } }], finishReason: "tool-calls" };
        throw Object.assign(new Error("This model's maximum context length is 8192 tokens."), { statusCode: 400 });
      }
    } as unknown as GeneratorModel;
    const flow = wrappedChat({ model, tools: [lookup as never] });

    const result = await say(stores, flow, 1);

    expect(result.error?.code).toBe("context_length_error");
    expect(toolRuns).toBe(1);
    expect(steps).toBe(2);
    expect((await summaryState(stores))?.foldsBy?.overflow ?? 0).toBe(0);
  });

  it("starts the answer before the fold beside it ends", async () => {
    const stores = createInMemoryStores();
    const events: string[] = [];
    let answerStarted: () => void = () => {};
    let answerStartedOnce = Promise.resolve();
    const summarize = handler({
      name: "earlier-turns",
      inputSchema: z.object({ summary: z.string().nullable(), turns: z.array(z.any()) }),
      outputSchema: z.object({ summary: z.string() }),
      execute: async (input) => {
        events.push("fold started");
        // A fold that ran before the answer would wait here until it gave up.
        await Promise.race([answerStartedOnce, new Promise((resolve) => setTimeout(resolve, 300))]);
        events.push("fold ended");
        return { summary: (input.turns as LLMMessage[]).filter((m) => m.role === "user").map(firstWord).join(" ") };
      }
    });
    const model = {
      modelId: "mock",
      async generate() {
        events.push("answer started");
        answerStarted();
        return { text: "ok" };
      }
    } as unknown as GeneratorModel;
    // A 4-turn window folds once it holds four past turns.
    const flow = wrappedChat({ window: 4, model, summarize: summarize as never });
    for (let n = 1; n <= 4; n++) await say(stores, flow, n);
    events.length = 0;
    answerStartedOnce = new Promise<void>((resolve) => (answerStarted = resolve));

    const result = await say(stores, flow, 5);

    expect(result.error).toBeUndefined();
    expect(events).toEqual(["fold started", "answer started", "fold ended"]);
    expect((await summaryState(stores)).foldsBy.turns).toBe(1);
  });

  async function storedItems(stores: StoreRegistry, turns: number) {
    const all = [];
    for (let n = 1; n <= turns; n++) all.push((await stores.request.get(`req_${String(n).padStart(3, "0")}`))?.items);
    return JSON.parse(JSON.stringify(all));
  }

  it("compacts every settled turn on request, with the instructions handed to the summarize block, and deletes no stored item", async () => {
    const stores = createInMemoryStores();
    const calls: ModelCall[] = [];
    const seen: Array<{ instructions?: string }> = [];
    const flow = wrappedChat({ model: recordingModel(calls), summarize: foldingSummarize(seen as never) });
    for (let n = 1; n <= 6; n++) await say(stores, flow, n);
    const before = await storedItems(stores, 6);

    const compacted = await say(stores, flow, 7, { actionName: "compact", input: { instructions: "Keep the repo name." } });

    expect(compacted.error).toBeUndefined();
    expect(compacted.output).toMatchObject({ throughRequestId: "req_006", complete: true, folds: 1, foldsBy: { manual: 1 } });
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.every((input) => input.instructions === "Keep the repo name.")).toBe(true);
    expect(await storedItems(stores, 6)).toEqual(before);

    // The next answer reads the summary in place of every earlier turn.
    await say(stores, flow, 8);
    expect(usersOf(calls.at(-1))).toEqual(["u8"]);
    expect(systemOf(calls.at(-1))).toContain("<earlier-conversation>\nu1 u2 u3 u4 u5 u6\n</earlier-conversation>");
  });

  it("hands each summarize call of a compact at most a quarter of the budget in turns, and folds each turn once", async () => {
    const stores = createInMemoryStores();
    const calls: ModelCall[] = [];
    const seen: Array<{ turns: LLMMessage[] }> = [];
    const flow = wrappedChat({ model: recordingModel(calls), summarize: foldingSummarize(seen as never), foldAt: { tokens: 2_000 } });
    // About 150 tokens a turn by the estimate: the budget holds them all, so no fold runs on its own.
    for (let n = 1; n <= 8; n++) await say(stores, flow, n, { pad: 600 });
    expect(seen).toHaveLength(0);

    await say(stores, flow, 9, { actionName: "compact", input: {} });

    expect(seen.length).toBeGreaterThan(1);
    for (const input of seen) {
      expect(await estimateTokenCounter.countMessages(input.turns, "intent/utility")).toBeLessThanOrEqual(500);
    }
    const folded = seen.flatMap((input) => input.turns.filter((m) => m.role === "user").map(firstWord));
    expect(folded).toEqual(["u1", "u2", "u3", "u4", "u5", "u6", "u7", "u8"]);
  });

  it("counts turns that settled after waiting toward a compact's batch, so no summarize call passes a quarter of the budget", async () => {
    const stores = createInMemoryStores();
    const calls: ModelCall[] = [];
    const seen: Array<{ turns: LLMMessage[] }> = [];
    // About 150 tokens a turn by the estimate; a quarter of the budget holds one.
    const flow = wrappedChat({ model: recordingModel(calls), summarize: foldingSummarize(seen as never), foldAt: { tokens: 800 } });
    for (let n = 1; n <= 4; n++) await say(stores, flow, n, { pad: 600 });
    expect(seen).toHaveLength(0);
    // An earlier fold moved the mark past turns 1-3 while they were still running: held pending, settled since.
    const stored = (await stores.resourceState.get("session", "s", "historySummary"))!;
    await stores.resourceState.set(
      "session",
      "s",
      "historySummary",
      { ...stored.state, summary: "earlier", throughRequestId: "req_003", pending: ["req_001", "req_002", "req_003"], folds: 1, attempts: 1 },
      "any"
    );

    await say(stores, flow, 5, { actionName: "compact", input: {} });

    for (const input of seen) {
      expect(await estimateTokenCounter.countMessages(input.turns, "intent/utility")).toBeLessThanOrEqual(200);
    }
    const folded = seen.flatMap((input) => input.turns.filter((m) => m.role === "user").map(firstWord));
    expect(folded).toEqual(["u1", "u2", "u3", "u4"]);
  });

  it("plans again from the summary another fold left when its write lost the race, and ends compacted", async () => {
    const stores = createInMemoryStores();
    const calls: ModelCall[] = [];
    let raced = false;
    // On the compact's first summarize call, another fold of the conversation lands first.
    const racing = handler({
      name: "earlier-turns",
      inputSchema: z.object({ summary: z.string().nullable(), turns: z.array(z.any()), instructions: z.string().optional() }),
      outputSchema: z.object({ summary: z.string() }),
      execute: async (input, ctx) => {
        if (!raced) {
          raced = true;
          await (ctx.resources as any).historySummary.updateState((state: any) => ({ ...state, summary: "the other fold", folds: state.folds + 1 }));
        }
        const said = (input.turns as LLMMessage[]).filter((m) => m.role === "user").map(firstWord);
        return { summary: [input.summary, ...said].filter((part) => part !== null).join(" ") };
      }
    });
    const flow = wrappedChat({ model: recordingModel(calls), summarize: racing as never });
    for (let n = 1; n <= 3; n++) await say(stores, flow, n);

    const compacted = await say(stores, flow, 4, { actionName: "compact", input: {} });

    expect(compacted.output).toMatchObject({ throughRequestId: "req_003", complete: true, foldsBy: { manual: 1 } });
    expect((await summaryState(stores)).summary).toBe("the other fold u1 u2 u3");
  });

  it("waits for the fold beside the answer before it compacts an overflow, so no turn is summarized twice", async () => {
    const stores = createInMemoryStores();
    const calls: ModelCall[] = [];
    const seen: Array<{ turns: LLMMessage[] }> = [];
    const slow = handler({
      name: "earlier-turns",
      inputSchema: z.object({ summary: z.string().nullable(), turns: z.array(z.any()), instructions: z.string().optional() }),
      outputSchema: z.object({ summary: z.string() }),
      execute: async (input) => {
        seen.push(input as never);
        await new Promise((resolve) => setTimeout(resolve, 30));
        const said = (input.turns as LLMMessage[]).filter((m) => m.role === "user").map(firstWord);
        return { summary: [input.summary, ...said].filter((part) => part !== null).join(" ") };
      }
    });
    // A 4-turn window: the fifth turn's fold is due, and its answer overflows while that fold runs.
    const model = recordingModel(calls, { overflowWhen: (messages) => usersOf({ messages }).length > 4 });
    const flow = wrappedChat({ window: 4, model, summarize: slow as never });
    for (let n = 1; n <= 4; n++) await say(stores, flow, n);

    const result = await say(stores, flow, 5);

    expect(result.error).toBeUndefined();
    const folded = seen.flatMap((input) => input.turns.filter((m) => m.role === "user").map(firstWord));
    expect(folded).toEqual(["u1", "u2", "u3", "u4"]);
    // The fold beside the answer took turn 1; the compact took the rest, a quarter of the window a call.
    expect((await summaryState(stores)).foldsBy).toMatchObject({ turns: 1, overflow: 3 });
  });

  it("answers in a conversation that adopts the summary after turns left its window, though the fold runs beside the answer", async () => {
    const stores = createInMemoryStores();
    const calls: ModelCall[] = [];
    const plain = defineFlow({
      kind: "wrapped-chat",
      session: { historyWindow: { turns: 4 } },
      actions: {
        run: {
          block: sequencer({ name: "chat", inputSchema: z.string() }).step(
            generator({ name: "answer", model: recordingModel(calls), prompt: "You answer.", history: true })
          ),
          userMessage: (input: string) => input
        }
      }
    })();
    for (let n = 1; n <= 6; n++) await say(stores, plain, n);
    // A slow store: the fold's first write lands well after the answer starts beside it.
    const set = stores.resourceState.set.bind(stores.resourceState);
    stores.resourceState.set = (async (...args: Parameters<typeof set>) => {
      if (args[2] === "historySummary") await new Promise((resolve) => setTimeout(resolve, 50));
      return set(...args);
    }) as typeof set;

    const result = await say(stores, wrappedChat({ window: 4, model: recordingModel(calls) }), 7);

    expect(result.error).toBeUndefined();
  });
});
