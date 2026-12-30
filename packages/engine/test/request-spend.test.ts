/**
 * A request's spend ledger (FIX-2145): one count of what a request spent, fed
 * by every model result and by each harness when it settles a run, read by
 * `ctx.request.tokenUsage` and handed to request-end hooks as `spend`.
 *
 * Why it matters: the count used to be summed from trace items, which carry no
 * usage with trace observability off (the default under NODE_ENV=production),
 * so a request counted 0 tokens there and an action's token budget never
 * acted. Per-worker usage is built on this count, so it must hold in
 * production as in development, count every model call once, and keep a
 * harness's spend out of the model budget.
 */
import { DEFAULT_ORG_ID, boolean, defineFlow, evaluator, generator, handler, sequencer } from "@flow-state-dev/core";
import { mockEvaluationModel } from "@flow-state-dev/testing";
import {
  type FlowInstance,
  type GeneratorModel,
  type GeneratorModelCallOptions,
  type GeneratorModelResult,
  type GeneratorModelResultPayload,
  type SuspensionRecord
} from "@flow-state-dev/core/types";
import {
  SESSION_REQUEST_END_HOOK,
  onRequestEnded,
  readRequestSpend,
  readRequestTotalSpend,
  requestSpendByAccount,
  requestSpendSources,
  type RequestEnding
} from "@flow-state-dev/core/internal";
import { reportHarnessSpend } from "@flow-state-dev/core/harness";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { continueRequest, createFlowRegistry, runAction } from "../src";
import { createInMemoryStores } from "../src/host";
import { createCheckpointDurabilityProvider } from "../src/durability/checkpoint-durability-provider";
import { detectInterruptedRequests } from "../src/execution/request-recovery";
import { createRequestSpendLedger } from "../src/execution/request-spend-ledger";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";

const previousObservability = process.env.FSDEV_TRACE_OBSERVABILITY;
afterEach(() => {
  if (previousObservability === undefined) delete process.env.FSDEV_TRACE_OBSERVABILITY;
  else process.env.FSDEV_TRACE_OBSERVABILITY = previousObservability;
});

/** A resolver whose one model answers every call with `usage`. */
function resolverReporting(usage: { promptTokens: number; completionTokens: number; totalTokens: number }) {
  return Object.assign(
    () => ({
      modelId: "openai/gpt-6-luna",
      async generate() {
        return { text: "ok", usage };
      }
    }),
    { resolveId: (id: string) => id }
  );
}

/** A step-capable model that answers `generateStep` from `script`, one entry per call. */
function stepModel(script: Array<(options: GeneratorModelCallOptions) => GeneratorModelResult>, modelId = "step-model") {
  let calls = 0;
  const model: GeneratorModel = {
    modelId,
    async generate() {
      throw new Error("the owned loop calls generateStep");
    },
    async generateStep(options) {
      const entry = script[calls++];
      if (entry === undefined) throw new Error(`no script entry for step ${calls - 1}`);
      return entry(options);
    }
  };
  return model;
}

const usage4x4 = { promptTokens: 4, completionTokens: 4, totalTokens: 8 };

/** A tap that registers a request-end hook recording the ending. */
function recordingEnd(endings: RequestEnding[]) {
  return handler({
    name: "record-end",
    inputSchema: z.any(),
    execute: (_input, ctx) => {
      onRequestEnded(ctx, (ending) => {
        endings.push(ending);
      });
    }
  });
}

function run(flow: FlowInstance, runtimeConfig: Record<string, unknown>, id: string) {
  return runAction({
    orgId: DEFAULT_ORG_ID,
    flow,
    actionName: "run",
    input: {},
    userId: "u1",
    sessionId: `s-${id}`,
    requestId: `r-${id}`,
    stores: createInMemoryStores(),
    runtimeConfig
  });
}

describe("request spend ledger", () => {
  it("counts a model call with trace observability off, so an action's token budget acts in production", async () => {
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const block = generator({ name: "spend", model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
    const flow = defineFlow({
      kind: "spend-budget-off",
      actions: { run: { inputSchema: z.object({}), block, tokenBudget: { maxTotalTokens: 5, onExceeded: "error" } } }
    })();

    const result = await run(flow, { modelResolver: resolverReporting({ promptTokens: 4, completionTokens: 4, totalTokens: 8 }) }, "budget-off");

    expect(result.error?.message).toBe("Token budget exceeded: consumed 8 > 5");
  });

  it("hands a request-end hook what the request spent: model calls by model, and harness runs apart from the token count", async () => {
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    const seen: number[] = [];
    const harness = handler({
      name: "harness",
      inputSchema: z.any(),
      execute: (_input, ctx) => {
        reportHarnessSpend(ctx, { harness: "claude-code", inputTokens: 1000, outputTokens: 200, costUsd: 0.42, billing: "api-key" });
        seen.push(ctx.request.tokenUsage.totalConsumed);
        return {};
      }
    });
    const ask = () => generator({ name: "ask", model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
    const flow = defineFlow({
      kind: "spend-ending",
      actions: {
        run: { inputSchema: z.object({}), block: sequencer({ name: "seq" }).tap(recordingEnd(endings)).step(ask()).step(ask()).step(harness) }
      }
    })();

    const result = await run(flow, { modelResolver: resolverReporting(usage4x4) }, "ending");

    expect(result.error).toBeUndefined();
    // Two calls of 4 + 4, and the harness run is not a model call.
    expect(seen).toEqual([16]);
    expect(endings).toHaveLength(1);
    expect(endings[0]!.spend).toEqual({
      byModel: { "openai/gpt-6-luna": { prompt: 8, completion: 8, total: 16, cacheReadTokens: 0, cacheCreationTokens: 0 } },
      // A report with no run id is named here, so whoever records it can tell it from another run.
      harnessRuns: [{ runId: expect.stringMatching(/^settled_/), harness: "claude-code", inputTokens: 1000, outputTokens: 200, costUsd: 0.42, billing: "api-key" }]
    });
  });

  it("counts an evaluator a generator calls as a tool", async () => {
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    const judge = evaluator({
      name: "judge",
      model: mockEvaluationModel({ answers: { ok: { type: "boolean", probability: 0.9 } }, usage: { inputTokens: 3, outputTokens: 2 }, modelId: "judge-model" }),
      inputSchema: z.object({}),
      state: () => "s",
      questions: { ok: boolean("ok?") }
    });
    const model = stepModel([
      () => ({ toolCalls: [{ toolCallId: "c1", toolName: "judge", args: {} }], finishReason: "tool-calls", usage: usage4x4 }),
      () => ({ text: "done", finishReason: "stop", usage: usage4x4 })
    ]);
    const flow = defineFlow({
      kind: "spend-evaluator-tool",
      actions: {
        run: {
          inputSchema: z.object({}),
          block: sequencer({ name: "seq" }).tap(recordingEnd(endings)).step(generator({ name: "agent", model, prompt: "p", tools: [judge] }))
        }
      }
    })();

    const result = await run(flow, {}, "evaluator-tool");

    expect(result.error).toBeUndefined();
    const { "step-model": agent, ...others } = endings[0]!.spend.byModel;
    expect(agent?.total).toBe(16);
    expect(Object.values(others).map((entry) => entry.total)).toEqual([5]);
  });

  it("adds the hook a session config's slot returns to every request of the flow, with the request's context", async () => {
    const endings: Array<{ ending: RequestEnding; sessionId: string }> = [];
    const flow = defineFlow({
      kind: "spend-session-slot",
      session: {
        [SESSION_REQUEST_END_HOOK]: (ctx) => (ending) => {
          endings.push({ ending, sessionId: ctx.session.identity.id });
        }
      },
      actions: { run: { inputSchema: z.object({}), block: generator({ name: "ask", model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" }) } }
    })();

    await run(flow, { modelResolver: resolverReporting(usage4x4) }, "slot-1");
    await run(flow, { modelResolver: resolverReporting(usage4x4) }, "slot-2");

    expect(endings.map(({ ending, sessionId }) => [sessionId, ending.status, ending.spend.byModel["openai/gpt-6-luna"]?.total])).toEqual([
      ["s-slot-1", "completed", 8],
      ["s-slot-2", "completed", 8]
    ]);
  });

  it("counts the steps a generator finished before its tool suspended, once, across the suspension and the resume", async () => {
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    const gate = handler({
      name: "approve",
      inputSchema: z.object({}),
      outputSchema: z.object({ ok: z.boolean() }),
      execute: async (_input, ctx) => {
        await ctx.suspend!({ reason: "approval", message: "Go?" });
        return { ok: true };
      }
    });
    const model = stepModel([
      () => ({ toolCalls: [{ toolCallId: "c1", toolName: "approve", args: {} }], finishReason: "tool-calls", usage: usage4x4 }),
      () => ({ text: "done", finishReason: "stop", usage: { promptTokens: 2, completionTokens: 1, totalTokens: 3 } })
    ]);
    const flow = defineFlow({
      kind: "spend-suspend",
      session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
      actions: {
        run: { inputSchema: z.object({}), block: sequencer({ name: "seq", durable: true }).step(generator({ name: "agent", model, prompt: "p", tools: [gate] })) }
      }
    })({ id: "spend-suspend" });
    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });

    const initial = await runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", stores, runtimeConfig: { durabilityProvider: provider } });
    const [suspension] = (await provider.listSuspended({ status: "pending" })) as SuspensionRecord[];
    await provider.suspend({ ...suspension!, status: "approved", resolvedAt: Date.now(), resumeData: {} });
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({
      requestId: initial.requestId!,
      stores,
      flowRegistry: registry,
      resumeContext: { suspensionId: suspension!.suspensionId, action: "approve", data: {}, resumedBy: "reviewer" },
      runtimeConfig: { durabilityProvider: provider }
    });

    expect((await finished).error).toBeUndefined();
    expect(endings.map((ending) => [ending.status, ending.spend.byModel["step-model"]?.total])).toEqual([
      ["suspended", 8],
      ["completed", 3]
    ]);
  });

  it("hands on what an onStarted observer spent before it threw", async () => {
    // A request whose startup observer fails never reaches its main path, but
    // the model call the observer made was still spent.
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    const boom = handler({ name: "boom", inputSchema: z.any(), execute: async () => { throw new Error("startup failed"); } });
    const flow = defineFlow({
      kind: "spend-startup",
      session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
      request: { hooks: { requestStarted: [sequencer({ name: "start" }).step(generator({ name: "warm", model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" })).step(boom)] } },
      actions: { run: { inputSchema: z.object({}), block: handler({ name: "noop", inputSchema: z.any(), execute: async () => ({}) }) } }
    })({ id: "spend-startup" });

    await expect(runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", stores: createInMemoryStores(), runtimeConfig: { modelResolver: resolverReporting(usage4x4) } })).rejects.toThrow("startup failed");
    expect(endings.map((ending) => [ending.status, ending.spend.byModel["openai/gpt-6-luna"]?.total])).toEqual([["failed", 8]]);
  });

  it("waits for an onStarted side-chain's spend before a failed startup ends", async () => {
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    const slow = Object.assign(
      () => ({
        modelId: "openai/gpt-6-luna",
        async generate() {
          await new Promise((resolve) => setTimeout(resolve, 30));
          return { text: "ok", usage: usage4x4 };
        }
      }),
      { resolveId: (id: string) => id }
    );
    const boom = handler({ name: "boom", inputSchema: z.any(), execute: async () => { throw new Error("startup failed"); } });
    const warm = generator({ name: "warm", model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
    const flow = defineFlow({
      kind: "spend-startup-side",
      session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
      request: { hooks: { requestStarted: [sequencer({ name: "start" }).sideChain(warm).step(boom)] } },
      actions: { run: { inputSchema: z.object({}), block: handler({ name: "noop", inputSchema: z.any(), execute: async () => ({}) }) } }
    })({ id: "spend-startup-side" });

    await expect(runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", stores: createInMemoryStores(), runtimeConfig: { modelResolver: slow } })).rejects.toThrow("startup failed");
    expect(endings.map((ending) => [ending.status, ending.spend.byModel["openai/gpt-6-luna"]?.total])).toEqual([["failed", 8]]);
  });

  it("keeps counting a resumed request's token budget from what it spent before it suspended", async () => {
    // The ledger is built per run, and a resume does not call the model again
    // for the steps before the gate: without the carried count, a request
    // that spent 8 + 3 under a budget of 10 would read 3 and pass.
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    const gate = handler({
      name: "approve",
      inputSchema: z.object({}),
      outputSchema: z.object({ ok: z.boolean() }),
      execute: async (_input, ctx) => {
        await ctx.suspend!({ reason: "approval", message: "Go?" });
        return { ok: true };
      }
    });
    const model = stepModel([
      () => ({ toolCalls: [{ toolCallId: "c1", toolName: "approve", args: {} }], finishReason: "tool-calls", usage: usage4x4 }),
      () => ({ text: "done", finishReason: "stop", usage: { promptTokens: 2, completionTokens: 1, totalTokens: 3 } })
    ]);
    const flow = defineFlow({
      kind: "spend-suspend-budget",
      session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
      actions: {
        run: {
          inputSchema: z.object({}),
          block: sequencer({ name: "seq", durable: true }).step(generator({ name: "agent", model, prompt: "p", tools: [gate] })),
          tokenBudget: { maxTotalTokens: 10, onExceeded: "error" }
        }
      }
    })({ id: "spend-suspend-budget" });
    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });

    const initial = await runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", stores, runtimeConfig: { durabilityProvider: provider } });
    const [suspension] = (await provider.listSuspended({ status: "pending" })) as SuspensionRecord[];
    await provider.suspend({ ...suspension!, status: "approved", resolvedAt: Date.now(), resumeData: {} });
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({
      requestId: initial.requestId!,
      stores,
      flowRegistry: registry,
      resumeContext: { suspensionId: suspension!.suspensionId, action: "approve", data: {}, resumedBy: "reviewer" },
      runtimeConfig: { durabilityProvider: provider }
    });

    expect((await finished).error?.message).toBe("Token budget exceeded: consumed 11 > 10");
    // Each ending is still handed only what its own run spent.
    expect(endings.map((ending) => [ending.status, ending.spend.byModel["step-model"]?.total])).toEqual([
      ["suspended", 8],
      ["failed", 3]
    ]);
  });

  it("keeps counting a request's token budget across a continuation after the client went away", async () => {
    // A disconnect leaves the request `interrupted`, and a continuation
    // replays the steps it finished rather than calling the model again: the
    // count it carries is the only record of what they spent.
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const usages = [usage4x4, { promptTokens: 2, completionTokens: 1, totalTokens: 3 }];
    let calls = 0;
    const modelResolver = Object.assign(
      () => ({
        modelId: "openai/gpt-6-luna",
        async generate() {
          return { text: "ok", usage: usages[Math.min(calls++, usages.length - 1)] };
        }
      }),
      { resolveId: (id: string) => id }
    );
    let waited = false;
    const waitOnce = handler({
      name: "wait-once",
      inputSchema: z.any(),
      execute: async (value, ctx) => {
        if (waited) return value;
        waited = true;
        await new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
        return value;
      }
    });
    const ask = (name: string) => generator({ name, model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
    const flow = defineFlow({
      kind: "spend-interrupt-budget",
      actions: {
        run: {
          inputSchema: z.object({}),
          block: sequencer({ name: "seq", durable: true }).step(ask("first")).step(waitOnce).step(ask("second")),
          tokenBudget: { maxTotalTokens: 10, onExceeded: "error" }
        }
      }
    })({ id: "spend-interrupt-budget" });
    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
    const runtimeConfig = { durabilityProvider: provider, modelResolver };
    const disconnect = new AbortController();

    const running = runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", requestId: "r-interrupt", signal: disconnect.signal, stores, runtimeConfig });
    while (!waited) await new Promise((resolve) => setTimeout(resolve, 5));
    disconnect.abort();
    await running;
    expect((await stores.request.get("r-interrupt"))?.status).toBe("interrupted");
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({ requestId: "r-interrupt", stores, flowRegistry: registry, runtimeConfig });

    const outcome = await finished;
    // The first answer was replayed, not asked again.
    expect(calls).toBe(2);
    expect(outcome.error?.message).toBe("Token budget exceeded: consumed 11 > 10");
  });

  it("hands on what an interrupted request's observer spent once, not again at the continuation", async () => {
    // The interrupted ending hands on what `onFinished` spent after the
    // record settled. The continuation must not read that call's trace as a
    // dead run's spend and hand it on a second time.
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    let calls = 0;
    const modelResolver = Object.assign(
      () => ({
        modelId: "openai/gpt-6-luna",
        async generate() {
          calls += 1;
          return { text: "ok", usage: calls === 1 ? usage4x4 : { promptTokens: 2, completionTokens: 1, totalTokens: 3 } };
        }
      }),
      { resolveId: (id: string) => id }
    );
    let waited = false;
    const waitOnce = handler({
      name: "wait-once",
      inputSchema: z.any(),
      execute: async (value, ctx) => {
        if (waited) return value;
        waited = true;
        await new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
        return value;
      }
    });
    const ask = (name: string) => generator({ name, model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
    const flow = defineFlow({
      kind: "spend-interrupt-observer",
      session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
      request: { hooks: { requestFinished: [ask("notify")] } },
      actions: {
        run: {
          inputSchema: z.object({}),
          block: sequencer({ name: "seq", durable: true }).step(ask("first")).step(waitOnce).step(ask("second"))
        }
      }
    })({ id: "spend-interrupt-observer" });
    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
    const runtimeConfig = { durabilityProvider: provider, modelResolver };
    const disconnect = new AbortController();

    const running = runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", requestId: "r-observer", signal: disconnect.signal, stores, runtimeConfig });
    while (!waited) await new Promise((resolve) => setTimeout(resolve, 5));
    disconnect.abort();
    await running;
    expect((await stores.request.get("r-observer"))?.status).toBe("interrupted");
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({ requestId: "r-observer", stores, flowRegistry: registry, runtimeConfig });
    await finished;

    // first (8) + notify (3), then second (3) + notify (3).
    expect(calls).toBe(4);
    expect(endings.map((ending) => [ending.status, ending.spend.byModel["openai/gpt-6-luna"]?.total])).toEqual([
      ["interrupted", 11],
      ["completed", 6]
    ]);
  });

  it("keeps a continuation's newer count when the interrupted run's ending finishes after it", async () => {
    // The interrupted run's observer is still going when a continuation takes
    // the request, spends more and suspends. The older ending's write must not
    // put back the smaller count.
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const usage3 = { promptTokens: 2, completionTokens: 1, totalTokens: 3 };
    const modelResolver = Object.assign(
      () => ({ modelId: "openai/gpt-6-luna", async generate() { return { text: "ok", usage: usage3 }; } }),
      { resolveId: (id: string) => id }
    );
    let waited = false;
    const waitOnce = handler({
      name: "wait-once",
      inputSchema: z.any(),
      execute: async (value, ctx) => {
        if (waited) return value;
        waited = true;
        await new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
        return value;
      }
    });
    let releaseObserver: () => void = () => {};
    let observerHeld = false;
    const holdFirstObserver = handler({
      name: "hold-first",
      inputSchema: z.any(),
      execute: async () => {
        if (observerHeld) return;
        observerHeld = true;
        await new Promise<void>((resolve) => (releaseObserver = resolve));
      }
    });
    const gate = handler({
      name: "approve",
      inputSchema: z.any(),
      execute: async (value, ctx) => {
        await ctx.suspend!({ reason: "approval", message: "Go?" });
        return value;
      }
    });
    const ask = (name: string) => generator({ name, model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
    const flow = defineFlow({
      kind: "spend-late-ending",
      request: { hooks: { requestFinished: [holdFirstObserver] } },
      actions: {
        run: {
          inputSchema: z.object({}),
          block: sequencer({ name: "seq", durable: true }).step(ask("first")).step(waitOnce).step(ask("second")).step(gate)
        }
      }
    })({ id: "spend-late-ending" });
    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
    const runtimeConfig = { durabilityProvider: provider, modelResolver };
    const disconnect = new AbortController();

    const older = runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", requestId: "r-late", signal: disconnect.signal, stores, runtimeConfig });
    while (!waited) await new Promise((resolve) => setTimeout(resolve, 5));
    disconnect.abort();
    while (!observerHeld) await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await stores.request.get("r-late"))?.status).toBe("interrupted");
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({ requestId: "r-late", stores, flowRegistry: registry, runtimeConfig });
    await finished;
    expect((await stores.request.get("r-late"))?.status).toBe("suspended");
    const settled = await stores.request.get("r-late");

    releaseObserver();
    await older;

    const after = await stores.request.get("r-late");
    expect(after?.spentByModel?.["openai/gpt-6-luna"]?.total).toBe(6);
    expect(after?.spentThroughItemIndex).toBe(settled?.spentThroughItemIndex);
  });

  it("counts an interrupted run's observer once, and in the budget, when a continuation starts while the observer is still going", async () => {
    // The continuation reads the log while the older run is alive: the
    // observer's call is that run's to hand on, not unreported crash spend.
    process.env.FSDEV_TRACE_OBSERVABILITY = "true";
    const endings: RequestEnding[] = [];
    let calls = 0;
    const usage3 = { promptTokens: 2, completionTokens: 1, totalTokens: 3 };
    const modelResolver = Object.assign(
      () => ({ modelId: "openai/gpt-6-luna", async generate() { calls++; return { text: "ok", usage: usage3 }; } }),
      { resolveId: (id: string) => id }
    );
    let waited = false;
    const waitOnce = handler({
      name: "wait-once",
      inputSchema: z.any(),
      execute: async (value, ctx) => {
        if (waited) return value;
        waited = true;
        await new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
        return value;
      }
    });
    let releaseObserver: () => void = () => {};
    let observerHeld = false;
    const holdFirst = handler({
      name: "hold-first",
      inputSchema: z.any(),
      execute: async () => {
        if (observerHeld) return;
        observerHeld = true;
        await new Promise<void>((resolve) => (releaseObserver = resolve));
      }
    });
    const ask = (name: string) => generator({ name, model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
    const flow = defineFlow({
      kind: "spend-live-observer",
      session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
      request: { hooks: { requestFinished: [sequencer({ name: "notify-seq" }).sideChain(holdFirst).step(ask("notify"))] } },
      actions: {
        run: {
          inputSchema: z.object({}),
          block: sequencer({ name: "seq", durable: true }).step(ask("first")).step(waitOnce).step(ask("second")),
          tokenBudget: { maxTotalTokens: 8, onExceeded: "error" }
        }
      }
    })({ id: "spend-live-observer" });
    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
    const runtimeConfig = { durabilityProvider: provider, modelResolver };
    const disconnect = new AbortController();

    const older = runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", requestId: "r-live", signal: disconnect.signal, stores, runtimeConfig });
    while (!waited) await new Promise((resolve) => setTimeout(resolve, 5));
    disconnect.abort();
    while (!observerHeld) await new Promise((resolve) => setTimeout(resolve, 5));
    await stores.request.flushItems("r-live");
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({ requestId: "r-live", stores, flowRegistry: registry, runtimeConfig });
    // The older run's observer spent 3 the continuation did not repeat: its
    // budget still counts them, so 3 + 3 + 3 is over 8.
    expect((await finished).error?.message).toBe("Token budget exceeded: consumed 9 > 8");
    releaseObserver();
    await older;

    // Every call is 3 tokens, and the endings together hand on each call once.
    const total = endings.reduce((sum, ending) => sum + (ending.spend.byModel["openai/gpt-6-luna"]?.total ?? 0), 0);
    expect(total).toBe(calls * 3);
  });

  it("keeps a harness run in a continuation's total when the interrupted run is still ending, and hands it on once", async () => {
    // The continuation replays the finished harness step without running it,
    // and the interrupted run's record holds no runs until its ending is done:
    // the log is where the continuation's total reads the run from.
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    let totalAtEnd: unknown;
    let waited = false;
    const harnessStep = handler({
      name: "harness-step",
      inputSchema: z.any(),
      execute: (value, ctx) => {
        reportHarnessSpend(ctx, { runId: "run-1", harness: "codex", inputTokens: 10, outputTokens: 2, costUsd: 0.1, billing: "api-key" });
        return value;
      }
    });
    const waitOnce = handler({
      name: "wait-once",
      inputSchema: z.any(),
      execute: async (value, ctx) => {
        if (waited) return value;
        waited = true;
        await new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
        return value;
      }
    });
    const readTotal = handler({
      name: "read-total",
      inputSchema: z.any(),
      execute: (value, ctx) => {
        totalAtEnd = readRequestTotalSpend(ctx)?.harnessRuns.map((run) => [run.runId, run.inputTokens, run.costUsd]);
        return value;
      }
    });
    let releaseObserver: () => void = () => {};
    let observerHeld = false;
    const holdFirst = handler({
      name: "hold-first",
      inputSchema: z.any(),
      execute: async () => {
        if (observerHeld) return;
        observerHeld = true;
        await new Promise<void>((resolve) => (releaseObserver = resolve));
      }
    });
    const flow = defineFlow({
      kind: "spend-live-harness",
      session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
      request: { hooks: { requestFinished: [holdFirst] } },
      actions: {
        run: { inputSchema: z.object({}), block: sequencer({ name: "seq", durable: true }).step(harnessStep).step(waitOnce).step(readTotal) }
      }
    })({ id: "spend-live-harness" });
    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
    const runtimeConfig = { durabilityProvider: provider };
    const disconnect = new AbortController();

    const older = runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", requestId: "r-live-h", signal: disconnect.signal, stores, runtimeConfig });
    while (!waited) await new Promise((resolve) => setTimeout(resolve, 5));
    disconnect.abort();
    while (!observerHeld) await new Promise((resolve) => setTimeout(resolve, 5));
    await stores.request.flushItems("r-live-h");
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({ requestId: "r-live-h", stores, flowRegistry: registry, runtimeConfig });
    await finished;
    releaseObserver();
    await older;

    expect(totalAtEnd).toEqual([["run-1", 10, 0.1]]);
    // The interrupted run hands the run on; the continuation does not again.
    expect(endings.flatMap((ending) => ending.spend.harnessRuns.map((run) => run.inputTokens))).toEqual([10]);
  });

  it("hands on an interrupted run's spend at the continuation when that run's process died before it ended", async () => {
    // The interrupted run settled its record, spent 3 in its observer, then its
    // process died before its ending ran: nothing it spent was handed on. A
    // continuation in a new process must hand on both runs, not take the
    // settled count as already handed on.
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    let calls = 0;
    const usage3 = { promptTokens: 2, completionTokens: 1, totalTokens: 3 };
    const modelResolver = Object.assign(
      () => ({ modelId: "openai/gpt-6-luna", async generate() { calls++; return { text: "ok", usage: usage3 }; } }),
      { resolveId: (id: string) => id }
    );
    let waited = false;
    const waitOnce = handler({
      name: "wait-once",
      inputSchema: z.any(),
      execute: async (value, ctx) => {
        if (waited) return value;
        waited = true;
        await new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
        return value;
      }
    });
    let endDeadRun: () => void = () => {};
    let died = false;
    // The dead run's ending doesn't return, standing in for a process that
    // died before its ending handed anything on. The test ends that run once
    // it is done.
    const endOrDie = (ending: RequestEnding) => {
      if (died) return void endings.push(ending);
      died = true;
      return new Promise<void>((resolve) => (endDeadRun = resolve));
    };
    const ask = (name: string) => generator({ name, model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
    const flow = defineFlow({
      kind: "spend-dead-ending",
      session: { [SESSION_REQUEST_END_HOOK]: () => endOrDie },
      request: { hooks: { requestFinished: [ask("notify")] } },
      actions: {
        run: {
          inputSchema: z.object({}),
          block: sequencer({ name: "seq", durable: true }).step(ask("first")).step(waitOnce).step(ask("second"))
        }
      }
    })({ id: "spend-dead-ending" });
    const stores = createInMemoryStores();
    const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
    const runtimeConfig = { durabilityProvider: provider, modelResolver };
    const disconnect = new AbortController();

    const deadRun = runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", requestId: "r-dead", signal: disconnect.signal, stores, runtimeConfig });
    while (!waited) await new Promise((resolve) => setTimeout(resolve, 5));
    disconnect.abort();
    while (!died) await new Promise((resolve) => setTimeout(resolve, 5));
    await stores.request.flushItems("r-dead");
    // A new process: the same stored records, read through a store this
    // process opened, with no run of its own still going.
    const restarted = { ...stores, request: Object.create(stores.request) as typeof stores.request };
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({ requestId: "r-dead", stores: restarted, flowRegistry: registry, runtimeConfig });
    await finished;
    const endingsBeforeTeardown = endings.map((ending) => [ending.status, ending.spend.byModel["openai/gpt-6-luna"]?.total]);
    endDeadRun();
    await deadRun;

    // first and notify (3 + 3) in the dead run, then second and notify (3 + 3).
    expect(calls).toBe(4);
    expect(endingsBeforeTeardown).toEqual([["completed", 12]]);
  });

  it.each(["false", "true"])(
    "hands on a harness run a step finished before its process died, once, at the continuation (observability %s)",
    async (observability) => {
      // The continuation replays the finished harness step without running it
      // again, so the log is the only record of what that run spent.
      process.env.FSDEV_TRACE_OBSERVABILITY = observability;
      const endings: RequestEnding[] = [];
      let harnessRuns = 0;
      let liveRunId: string | undefined;
      const harnessStep = handler({
        name: "harness-step",
        inputSchema: z.any(),
        execute: (value, ctx) => {
          harnessRuns += 1;
          reportHarnessSpend(ctx, { harness: "codex", inputTokens: 100, outputTokens: 20, costUsd: 0.5, billing: "api-key" });
          liveRunId = readRequestSpend(ctx)?.harnessRuns[0]?.runId;
          return value;
        }
      });
      let crashed = true;
      let stalledOnce = false;
      let endDeadRun: () => void = () => {};
      const stall = handler({
        name: "stall",
        inputSchema: z.any(),
        execute: async (value) => {
          if (!crashed) return value;
          stalledOnce = true;
          return new Promise<never>((_resolve, reject) => {
            endDeadRun = () => reject(new Error("the process died"));
          });
        }
      });
      const flow = defineFlow({
        kind: "spend-crash-harness",
        session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
        actions: {
          run: { inputSchema: z.object({}), block: sequencer({ name: "seq", durable: true }).step(harnessStep).step(stall) }
        }
      })({ id: "spend-crash-harness" });
      const stores = createInMemoryStores();
      const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
      const runtimeConfig = { durabilityProvider: provider, modelResolver: resolverReporting(usage4x4) };

      const deadRun = runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", requestId: "r-crash-harness", stores, runtimeConfig });
      while (!stalledOnce) await new Promise((resolve) => setTimeout(resolve, 5));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect((await detectInterruptedRequests({ stores, staleThresholdMs: -1 })).map((swept) => swept.entry.requestId)).toEqual(["r-crash-harness"]);
      crashed = false;
      const registry = createFlowRegistry();
      registry.register(flow as never);
      const { finished } = await continueRequest({ requestId: "r-crash-harness", stores, flowRegistry: registry, runtimeConfig });
      await finished;
      const endingsBeforeTeardown = endings.map((ending) => [ending.status, ending.spend.harnessRuns]);
      endDeadRun();
      await deadRun.catch(() => undefined);

      expect(harnessRuns).toBe(1);
      // The run the continuation recovers is the one the dead run read, by
      // name: whoever wrote it down then can tell it is not a second run.
      expect(liveRunId).toMatch(/^settled_/);
      expect(endingsBeforeTeardown).toEqual([
        ["completed", [{ runId: liveRunId, harness: "codex", inputTokens: 100, outputTokens: 20, costUsd: 0.5, billing: "api-key" }]]
      ]);
    }
  );

  it.each(["false", "true"])(
    "hands on a run that reported as it went, at its latest report, once, at the continuation after its process died (observability %s)",
    async (observability) => {
      // A harness that reports as it goes (FIX-2288) reports one run three
      // times: the log keeps its latest report, not all three.
      process.env.FSDEV_TRACE_OBSERVABILITY = observability;
      const endings: RequestEnding[] = [];
      let harnessRuns = 0;
      const harnessStep = handler({
        name: "harness-step",
        inputSchema: z.any(),
        execute: (value, ctx) => {
          harnessRuns += 1;
          for (const [inputTokens, outputTokens] of [[30, 5], [60, 10], [100, 20]] as const) {
            reportHarnessSpend(ctx, { runId: "run-1", harness: "codex", inputTokens, outputTokens, costUsd: 0.5, billing: "api-key" });
          }
          return value;
        }
      });
      let crashed = true;
      let stalledOnce = false;
      let endDeadRun: () => void = () => {};
      const stall = handler({
        name: "stall",
        inputSchema: z.any(),
        execute: async (value) => {
          if (!crashed) return value;
          stalledOnce = true;
          return new Promise<never>((_resolve, reject) => {
            endDeadRun = () => reject(new Error("the process died"));
          });
        }
      });
      const flow = defineFlow({
        kind: "spend-crash-harness-runs",
        session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
        actions: {
          run: { inputSchema: z.object({}), block: sequencer({ name: "seq", durable: true }).step(harnessStep).step(stall) }
        }
      })({ id: "spend-crash-harness-runs" });
      const stores = createInMemoryStores();
      const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
      const runtimeConfig = { durabilityProvider: provider, modelResolver: resolverReporting(usage4x4) };

      const deadRun = runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", requestId: "r-crash-harness-runs", stores, runtimeConfig });
      while (!stalledOnce) await new Promise((resolve) => setTimeout(resolve, 5));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect((await detectInterruptedRequests({ stores, staleThresholdMs: -1 })).map((swept) => swept.entry.requestId)).toEqual(["r-crash-harness-runs"]);
      crashed = false;
      const registry = createFlowRegistry();
      registry.register(flow as never);
      const { finished } = await continueRequest({ requestId: "r-crash-harness-runs", stores, flowRegistry: registry, runtimeConfig });
      await finished;
      const endingsBeforeTeardown = endings.map((ending) => [ending.status, ending.spend.harnessRuns]);
      endDeadRun();
      await deadRun.catch(() => undefined);

      expect(harnessRuns).toBe(1);
      expect(endingsBeforeTeardown).toEqual([
        ["completed", [{ runId: "run-1", harness: "codex", inputTokens: 100, outputTokens: 20, costUsd: 0.5, billing: "api-key" }]]
      ]);
    }
  );

  it.each(["false", "true"])(
    "keeps counting a request's token budget across a continuation after its process died (observability %s)",
    async (observability) => {
      // A run whose process died settles nothing: what its finished steps
      // spent is only in the log their traces left. The continuation replays
      // them without calling the model, so without that count a request that
      // spent 8 + 3 under a budget of 10 would read 3 and pass, and a worker's
      // usage would never see the 8.
      process.env.FSDEV_TRACE_OBSERVABILITY = observability;
      const endings: RequestEnding[] = [];
      const usages = [usage4x4, { promptTokens: 2, completionTokens: 1, totalTokens: 3 }];
      let calls = 0;
      const modelResolver = Object.assign(
        () => ({
          modelId: "openai/gpt-6-luna",
          async generate() {
            return { text: "ok", usage: usages[Math.min(calls++, usages.length - 1)] };
          }
        }),
        { resolveId: (id: string) => id }
      );
      let crashed = true;
      let stalledOnce = false;
      let endDeadRun: () => void = () => {};
      // On the first run this step doesn't return, standing in for a process
      // that died mid-step. The test ends that run once it is done, so its
      // timers don't outlive the test.
      const stall = handler({
        name: "stall",
        inputSchema: z.any(),
        execute: async (value) => {
          if (!crashed) return value;
          stalledOnce = true;
          return new Promise<never>((_resolve, reject) => {
            endDeadRun = () => reject(new Error("the process died"));
          });
        }
      });
      const ask = (name: string) => generator({ name, model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
      const flow = defineFlow({
        kind: "spend-crash-budget",
        session: { [SESSION_REQUEST_END_HOOK]: () => (ending) => void endings.push(ending) },
        actions: {
          run: {
            inputSchema: z.object({}),
            block: sequencer({ name: "seq", durable: true }).step(ask("first")).step(stall).step(ask("second")),
            tokenBudget: { maxTotalTokens: 10, onExceeded: "error" }
          }
        }
      })({ id: "spend-crash-budget" });
      const stores = createInMemoryStores();
      const provider = createCheckpointDurabilityProvider({ checkpoints: stores.checkpoints, suspensions: stores.suspensions, leases: stores.leases });
      const runtimeConfig = { durabilityProvider: provider, modelResolver };

      const deadRun = runAction({ sessionId: oneOffSessionId(), orgId: DEFAULT_ORG_ID, flow, actionName: "run", input: {}, userId: "u1", requestId: "r-crash", stores, runtimeConfig });
      while (!stalledOnce) await new Promise((resolve) => setTimeout(resolve, 5));
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect((await detectInterruptedRequests({ stores, staleThresholdMs: -1 })).map((swept) => swept.entry.requestId)).toEqual(["r-crash"]);
      crashed = false;
      const registry = createFlowRegistry();
      registry.register(flow as never);
      const { finished } = await continueRequest({ requestId: "r-crash", stores, flowRegistry: registry, runtimeConfig });

      const outcome = await finished;
      // The dead run never ended, so the continuation's one ending hands on both runs.
      const endingsBeforeTeardown = endings.map((ending) => [ending.status, ending.spend.byModel["openai/gpt-6-luna"]?.total]);
      endDeadRun();
      await deadRun.catch(() => undefined);
      // The first answer was replayed, not asked again.
      expect(calls).toBe(2);
      expect(outcome.error?.message).toBe("Token budget exceeded: consumed 11 > 10");
      expect(endingsBeforeTeardown).toEqual([["failed", 11]]);
    }
  );
});

/**
 * FIX-2288: a harness reports as its run goes, keyed by run, and a framework
 * package reads what the request has spent so far. Why it matters: a task card
 * shows a count that rises while a run works, so the read must see each
 * report as it lands, a run reported many times must count once (its latest
 * report, never the sum of its reports), and the ending must still hand on
 * exactly what the reads showed.
 */
describe("request spend read mid-run", () => {
  it("reads each report as it lands, replaces a run's earlier report, and hands on the run once at the ending", async () => {
    process.env.FSDEV_TRACE_OBSERVABILITY = "false";
    const endings: RequestEnding[] = [];
    const reads: unknown[] = [];
    const harness = handler({
      name: "harness",
      inputSchema: z.any(),
      execute: (_input, ctx) => {
        const report = (inputTokens: number | null, outputTokens: number | null) =>
          reportHarnessSpend(ctx, { runId: "run-1", harness: "claude-code", model: "claude-sonnet-4-5", inputTokens, outputTokens, costUsd: null, billing: "subscription" });
        report(null, null);
        reads.push(readRequestSpend(ctx)?.harnessRuns);
        report(100, 20);
        reads.push(readRequestSpend(ctx)?.harnessRuns.map((run) => [run.inputTokens, run.outputTokens]));
        report(1000, 200);
        reads.push(readRequestSpend(ctx)?.harnessRuns.map((run) => [run.inputTokens, run.outputTokens]));
        return {};
      }
    });
    const ask = generator({ name: "ask", model: "openai/gpt-6-luna", prompt: () => "p", user: () => "u" });
    const readModels = handler({
      name: "read-models",
      inputSchema: z.any(),
      execute: (_input, ctx) => {
        reads.push(readRequestSpend(ctx)?.byModel);
        return {};
      }
    });
    const flow = defineFlow({
      kind: "spend-read",
      actions: { run: { inputSchema: z.object({}), block: sequencer({ name: "seq" }).tap(recordingEnd(endings)).step(ask).step(readModels).step(harness) } }
    })();

    const result = await run(flow, { modelResolver: resolverReporting(usage4x4) }, "read");

    expect(result.error).toBeUndefined();
    expect(reads[0]).toEqual({ "openai/gpt-6-luna": { prompt: 4, completion: 4, total: 8, cacheReadTokens: 0, cacheCreationTokens: 0 } });
    // Before any tokens: the run is there, with its model, and null tokens (never 0).
    expect(reads[1]).toEqual([{ runId: "run-1", harness: "claude-code", model: "claude-sonnet-4-5", inputTokens: null, outputTokens: null, costUsd: null, billing: "subscription" }]);
    expect(reads[2]).toEqual([[100, 20]]);
    // The latest report replaces the earlier ones: 1 000 + 200, never 1 100 + 220.
    expect(reads[3]).toEqual([[1000, 200]]);
    expect(endings[0]!.spend.harnessRuns).toEqual([
      { runId: "run-1", harness: "claude-code", model: "claude-sonnet-4-5", inputTokens: 1000, outputTokens: 200, costUsd: null, billing: "subscription" }
    ]);
  });

  it("keeps two runs apart, and a report with no run id as a settled run of its own", async () => {
    const endings: RequestEnding[] = [];
    const harness = handler({
      name: "harness",
      inputSchema: z.any(),
      execute: (_input, ctx) => {
        reportHarnessSpend(ctx, { runId: "a", harness: "codex", model: "gpt-5", inputTokens: 1, outputTokens: 1, costUsd: null, billing: null });
        reportHarnessSpend(ctx, { runId: "b", harness: "codex", model: "gpt-5", inputTokens: 2, outputTokens: 2, costUsd: null, billing: null });
        reportHarnessSpend(ctx, { harness: "cursor", inputTokens: 5, outputTokens: 5, costUsd: null, billing: null });
        reportHarnessSpend(ctx, { harness: "cursor", inputTokens: 5, outputTokens: 5, costUsd: null, billing: null });
        reportHarnessSpend(ctx, { runId: "a", harness: "codex", model: "gpt-5", inputTokens: 3, outputTokens: 3, costUsd: null, billing: null });
        return {};
      }
    });
    const flow = defineFlow({ kind: "spend-runs", actions: { run: { inputSchema: z.object({}), block: sequencer({ name: "seq" }).tap(recordingEnd(endings)).step(harness) } } })();

    await run(flow, {}, "runs");

    // Run "a" was reported last, so it is last; the two id-less reports are
    // two runs, each named apart.
    const runs = endings[0]!.spend.harnessRuns;
    expect(runs.map((r) => [r.runId?.startsWith("settled_") ? "settled" : r.runId, r.harness, r.inputTokens])).toEqual([
      ["b", "codex", 2],
      ["settled", "cursor", 5],
      ["settled", "cursor", 5],
      ["a", "codex", 3]
    ]);
    expect(runs[1]!.runId).not.toBe(runs[2]!.runId);
  });

  it("keys model calls in the order each model was last called, so a task names the model it called last", () => {
    // A task card reads the last key as the request's model: A, then B, then A again must read A.
    const ledger = createRequestSpendLedger();
    const call = (model: string) =>
      ledger.addModelResult({ model, usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 } } as GeneratorModelResultPayload);
    call("model-a");
    call("model-b");
    call("model-a");
    expect(Object.keys(ledger.pending().byModel)).toEqual(["model-b", "model-a"]);
    expect(Object.keys(ledger.total().byModel)).toEqual(["model-b", "model-a"]);
    expect(ledger.total().byModel["model-a"]!.total).toBe(4);
  });

  // FIX-3430: usage per provider and key. Two keys on one provider are two accounts, and nothing counts twice.
  it("splits one model's calls by the account that paid, and keeps those that name none, without changing the sum", () => {
    const ledger = createRequestSpendLedger({}, { m: { prompt: 7, completion: 1, total: 8, cacheReadTokens: 0, cacheCreationTokens: 0 } });
    const call = (promptTokens: number, account?: { provider: string; key: string | null }) =>
      ledger.addModelResult({ model: "m", usage: { promptTokens, completionTokens: 1, totalTokens: promptTokens + 1 }, account });
    call(10, { provider: "anthropic", key: "aaaa" });
    call(20, { provider: "anthropic", key: "bbbb" });
    call(30, { provider: "anthropic", key: "aaaa" });
    call(40);
    ledger.addModelResult({ model: "m", usage: { promptTokens: 99, completionTokens: 9, totalTokens: 108 }, account: { provider: "anthropic", key: "aaaa" }, countsIn: "trace" });

    const spend = ledger.takeSinceLastEnding();
    expect(requestSpendByAccount(spend).map((s) => [s.provider, s.key, s.inputTokens, s.outputTokens, s.runs])).toEqual([
      ["anthropic", "aaaa", 40, 2, 1],
      ["anthropic", "bbbb", 20, 1, 0],
      // The call that named no account, and what a dead run's log recovered.
      [null, null, 47, 2, 0]
    ]);
    expect(requestSpendSources(spend).map((s) => [s.inputTokens, s.outputTokens, s.runs])).toEqual([[107, 5, 1]]);

    // Handed on once: the next ending gets only what came after.
    call(5, { provider: "vercel", key: null });
    expect(ledger.takeSinceLastEnding().byAccount).toEqual([{ model: "m", provider: "vercel", key: null, prompt: 5, completion: 1 }]);
    expect(ledger.takeSinceLastEnding().byAccount).toBeUndefined();
  });

  // A resumed request's record carries the runs an earlier ending handed on:
  // the whole request's spend still counts them, and no ending hands them on again.
  it("counts a carried harness run in the total, never hands it on again, and hands on only a later report's change", () => {
    const carried = { runId: "a", harness: "codex", inputTokens: 10, outputTokens: 2, costUsd: 0.1, billing: "api-key" as const };
    const ledger = createRequestSpendLedger({}, {}, [], [carried]);
    expect(ledger.total().harnessRuns).toEqual([carried]);
    expect(ledger.pending().harnessRuns).toEqual([]);
    ledger.reportHarnessRun({ ...carried, inputTokens: 15, outputTokens: 3, costUsd: 0.15 });
    expect(ledger.pending().harnessRuns.map((run) => [run.runId, run.inputTokens, run.outputTokens])).toEqual([["a", 5, 1]]);
    expect(ledger.total().harnessRuns.map((run) => [run.runId, run.inputTokens])).toEqual([["a", 15]]);
  });

  // A suspended request resumes a run, the run reports again, and the process
  // dies: the log's newer report is that run's, not a second run.
  it("takes a recovered report of a carried run as that run's latest, and hands on only its change", () => {
    const carried = { runId: "a", harness: "codex", inputTokens: 10, outputTokens: 2, costUsd: 0.1, billing: "api-key" as const };
    const ledger = createRequestSpendLedger({}, {}, [{ ...carried, inputTokens: 20, outputTokens: 4, costUsd: 0.2 }], [carried]);
    expect(ledger.total().harnessRuns.map((run) => [run.runId, run.inputTokens, run.costUsd])).toEqual([["a", 20, 0.2]]);
    expect(ledger.takeSinceLastEnding().harnessRuns.map((run) => [run.runId, run.inputTokens, run.costUsd])).toEqual([["a", 10, 0.1]]);
  });

  it("reads undefined outside a request", () => {
    expect(readRequestSpend({})).toBeUndefined();
    expect(readRequestTotalSpend({})).toBeUndefined();
  });
});
