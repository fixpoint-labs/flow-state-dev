/**
 * A worker's conversation keeps going past the model's context limit: the
 * built-in worker flow's history summary folds by size as well as by turn
 * count, folds beside the answer instead of before it, compacts and answers
 * once more when the answer's first model call overflows, and compacts on
 * request through the flow's `compact` action, with instructions the
 * summarizer is handed. A worker that turned the summary off gets none of it.
 *
 * Why it matters: ten big turns, or one huge paste, used to fail the turn and
 * every turn after it; a folding turn's answer waited on a summary call; and
 * nobody could ask to slim a conversation down.
 *
 * Asserted on the summary's fold counts by reason, on what each model call was
 * sent and when it started, and on how each turn ended; never on the
 * summary's words.
 */
import { afterEach, describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID, handler } from "@flow-state-dev/core";
import type { FlowInstance, GeneratorModel, LLMMessage, ModelResolver } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import { createMockModelResolver, mockGenerator } from "@flow-state-dev/testing";
import { z } from "zod";
import { AGENT_FLOW, defineAgentWorkerFlow } from "../src/agent-worker-flow";
import { mintWorkers } from "../src/hire";

const WORKER = "support.desk";
const SESSION = "long-talk";

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((c: { text?: string }) => c.text ?? "").join("");
  return JSON.stringify(content);
}

/** The first word of each user message a model call was sent: "u3" for turn 3, whatever padding follows. */
const usersOf = (messages: LLMMessage[]) => messages.filter((m) => m.role === "user").map((m) => textOf(m.content).split(" ")[0]!);
const systemOf = (messages: LLMMessage[]) => messages.filter((m) => m.role === "system").map((m) => textOf(m.content)).join("\n");

/** The error a provider raises for a prompt past the model's window. */
const overflowError = () => Object.assign(new Error("This model's maximum context length is 8192 tokens."), { statusCode: 400 });

type Hook = { before?: (messages: LLMMessage[]) => Promise<void> | void; after?: () => void };

/**
 * `resolver`, with each model call of a block named in `hooks` run between
 * its hook's `before` and `after`, and every model call's messages recorded
 * by block name.
 */
function recording(resolver: ModelResolver, hooks: Record<string, Hook>, calls: Record<string, LLMMessage[][]>): ModelResolver {
  const wrapped = ((modelId: string, blockName?: string, options?: never) => {
    const model = resolver(modelId, blockName, options);
    const hook = (blockName !== undefined ? hooks[blockName] : undefined) ?? {};
    const record = async (messages: LLMMessage[]) => {
      (calls[blockName ?? modelId] ??= []).push(messages);
      await hook.before?.(messages);
    };
    return {
      ...model,
      async generate(call: { messages: LLMMessage[] }) {
        await record(call.messages);
        try {
          return await model.generate(call as never);
        } finally {
          hook.after?.();
        }
      },
      async *stream(call: { messages: LLMMessage[] }) {
        await record(call.messages);
        try {
          yield* model.stream!(call as never);
        } finally {
          hook.after?.();
        }
      }
    } as unknown as GeneratorModel;
  }) as ModelResolver;
  return Object.assign(wrapped, resolver);
}

const disposers: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const dispose of disposers.splice(0)) await dispose();
});

/**
 * One worker in one conversation, its answer scripted "noted" and its
 * summary scripted, with `hooks` around their model calls. Unmocked
 * generators refuse to run.
 */
function conversation(options: {
  declared?: Record<string, unknown>;
  window?: number;
  hooks?: Record<string, Hook>;
  flow?: ReturnType<typeof defineAgentWorkerFlow>;
}) {
  const [minted] = mintWorkers([{ id: WORKER, declared: options.declared ?? {}, body: "You help." }], {
    workerFlows: options.flow === undefined ? {} : { [AGENT_FLOW]: options.flow }
  });
  const worker = (
    options.window === undefined
      ? minted!
      : { ...minted!, session: { ...(minted!.session ?? {}), historyWindow: { turns: options.window } } }
  ) as FlowInstance;
  const calls: Record<string, LLMMessage[][]> = {};
  const stores = inMemoryStores();
  const state = createFlowState({
    flows: [worker],
    stores: { default: { primary: stores } },
    modelResolver: recording(
      createMockModelResolver({
        generators: {
          "agent-answer": mockGenerator({ name: "agent-answer", script: [{ when: () => true, then: { text: "noted" } }] }),
          "earlier-turns": mockGenerator({
            name: "earlier-turns",
            script: [{ when: () => true, then: { structuredOutput: { summary: "SUMMARY-MARKER" } } }]
          })
        },
        policy: "error"
      }),
      options.hooks ?? {},
      calls
    )
  });
  disposers.push(() => state.dispose());
  let n = 0;
  const run = async (actionName: string, input: unknown) => {
    n += 1;
    const runtime = await state.getRuntime();
    const result = await runAction({
      orgId: DEFAULT_ORG_ID,
      flow: worker,
      actionName,
      input,
      requestId: `req_${String(n).padStart(3, "0")}`,
      userId: "u_caller",
      sessionId: SESSION,
      stores: runtime.stores,
      runtimeConfig: { ...runtime.runtimeConfig }
    });
    // Distinct start times, so the window's order is the order spoken.
    await new Promise((resolve) => setTimeout(resolve, 2));
    return result as { output?: any; error?: { code?: string; message?: string } };
  };
  return {
    calls,
    /** Turn `turn`: its message opens with `u<turn>`, then `pad` characters. */
    say: (turn: number, pad = 0) => run("respond", { message: `u${turn} ${"x".repeat(pad)}` }),
    run,
    summaryState: async () =>
      ((await (await state.getRuntime()).stores.resourceState.get("session", SESSION, "historySummary"))?.state ?? {}) as Record<string, any>
  };
}

/** The answer overflows the model's window once it is sent more than three user messages. */
const smallWindow: Hook = {
  before: (messages) => {
    if (usersOf(messages).length > 3) throw overflowError();
  }
};

describe("a worker's conversation past the model's context limit", () => {
  it("folds big turns by size, with reason `tokens`, long before the turn count would", async () => {
    const talk = conversation({});
    // About 30,000 tokens a turn by the estimate (4 characters a token); the
    // 50-turn window folds by turn count only past 37 turns.
    for (let turn = 1; turn <= 6; turn++) {
      const result = await talk.say(turn, 120_000);
      expect(result.error).toBeUndefined();
    }

    const state = await talk.summaryState();
    expect(state.foldsBy?.tokens ?? 0).toBeGreaterThan(0);
    expect(state.foldsBy?.turns ?? 0).toBe(0);
    // The last answer read the summary in place of turn 1.
    const last = talk.calls["agent-answer"]!.at(-1)!;
    expect(usersOf(last)).not.toContain("u1");
    expect(systemOf(last)).toContain("SUMMARY-MARKER");
  });

  it("starts a folding turn's answer before the fold's summary call ends", async () => {
    const events: string[] = [];
    let answerStarted: () => void = () => {};
    let answerStartedOnce = Promise.resolve();
    const talk = conversation({
      window: 4,
      hooks: {
        "earlier-turns": {
          before: async () => {
            events.push("fold started");
            // A fold that ran before the answer would wait here until it gave up.
            await Promise.race([answerStartedOnce, new Promise((resolve) => setTimeout(resolve, 300))]);
          },
          after: () => events.push("fold ended")
        },
        "agent-answer": {
          before: () => {
            events.push("answer started");
            answerStarted();
          }
        }
      }
    });
    // A 4-turn window folds once it holds four past turns.
    for (let turn = 1; turn <= 4; turn++) await talk.say(turn);
    events.length = 0;
    answerStartedOnce = new Promise<void>((resolve) => (answerStarted = resolve));

    const result = await talk.say(5);

    expect(result.error).toBeUndefined();
    expect(events).toContain("fold ended");
    expect(events.indexOf("answer started")).toBeLessThan(events.indexOf("fold ended"));
    expect((await talk.summaryState()).foldsBy.turns).toBe(1);
  });

  it("compacts and answers once more when the answer's first model call overflows, and the steps after the answer run once", async () => {
    let completed = 0;
    const counted = handler({
      name: "count-answer-completed",
      inputSchema: z.unknown(),
      execute: () => {
        completed += 1;
      }
    });
    const talk = conversation({ hooks: { "agent-answer": smallWindow }, flow: defineAgentWorkerFlow({ hooks: { answerCompleted: [counted] } }) });
    for (let turn = 1; turn <= 3; turn++) await talk.say(turn);
    completed = 0;

    const result = await talk.say(4);

    expect(result.error).toBeUndefined();
    // The overflowing call, then exactly one more, which read the summary in place of the earlier turns.
    const answers = talk.calls["agent-answer"]!.slice(3);
    expect(answers.map(usersOf)).toEqual([["u1", "u2", "u3", "u4"], ["u4"]]);
    expect(systemOf(answers[1]!)).toContain("SUMMARY-MARKER");
    expect((await talk.summaryState()).foldsBy).toMatchObject({ overflow: 1, manual: 0 });
    expect(completed).toBe(1);
  });

  it("compacts on request through the `compact` action, handing the summarizer the instructions", async () => {
    const talk = conversation({});
    for (let turn = 1; turn <= 3; turn++) await talk.say(turn);

    const compacted = await talk.run("compact", { instructions: "Keep the repo name." });

    expect(compacted.error).toBeUndefined();
    expect(compacted.output).toMatchObject({ complete: true, folds: 1, foldsBy: { manual: 1 } });
    const summarized = talk.calls["earlier-turns"]!;
    expect(summarized).toHaveLength(1);
    expect(JSON.stringify(summarized[0])).toContain("Keep the repo name.");
    // The summarizer is told to follow them.
    expect(systemOf(summarized[0]!)).toContain("`instructions`");

    // The next answer reads the summary in place of every earlier turn.
    await talk.say(5);
    expect(usersOf(talk.calls["agent-answer"]!.at(-1)!)).toEqual(["u5"]);
  });

  describe("with `defaults: { historySummary: false }`", () => {
    it("neither compacts nor answers again on an overflow: the turn fails with the context-length error", async () => {
      const talk = conversation({ declared: { defaults: { historySummary: false } }, hooks: { "agent-answer": smallWindow } });
      for (let turn = 1; turn <= 3; turn++) await talk.say(turn);

      const result = await talk.say(4);

      expect(result.error?.code).toBe("context_length_error");
      expect(talk.calls["agent-answer"]!.slice(3)).toHaveLength(1);
      expect(talk.calls["earlier-turns"]).toBeUndefined();
    });

    it("refuses the `compact` action, saying the summary is off", async () => {
      const talk = conversation({ declared: { defaults: { historySummary: false } } });
      await talk.say(1);

      const compacted = await talk.run("compact", {});

      expect(compacted.error?.message).toMatch(/history summary is off/);
      expect(talk.calls["earlier-turns"]).toBeUndefined();
    });
  });
});
