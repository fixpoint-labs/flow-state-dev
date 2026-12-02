// FIX-2145; FIX-2624.
/**
 * Per-worker token usage: every request a worker's session runs
 * adds what it spent, model calls and harness runs alike, to the user's
 * `worker-usage/**` record for that worker and UTC day, and the roster flow's
 * `workerUsage` view reads it back over a period, with no session.
 *
 * Why it matters: a user sees which worker used how much of their
 * subscriptions and keys. A total that misses model calls, shows someone
 * else's spend, shows a dollar figure nobody was billed, or ignores the
 * period would mislead them.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ORG_ID, defineFlow, generator, handler, sequencer } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { reportHarnessSpend, type HarnessRunSpend } from "@flow-state-dev/core/harness";
import { abortRequest } from "@flow-state-dev/engine/host";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import { createClient } from "@flow-state-dev/client";
import { z } from "zod";
import { workerConfigSchema } from "../src/worker-config";
import { createWorkerInstallation } from "../src/workers/installation";
import { defineWorkerRosterFlow } from "../src/workers/roster-flow";
import { workerUsageView } from "../src/workers/worker-usage-ref";

const input = z.object({ message: z.string(), harness: z.any().optional(), waitForAbort: z.boolean().optional() });
const DAY = 24 * 60 * 60 * 1000;

/** Who signs in, and in which org: two users in one org and one in another. */
const ORGS: Record<string, string> = { alice: "org-a", bob: "org-a", carol: "org-b" };

afterEach(() => {
  vi.useRealTimers();
});

/** A model that answers every call with 4 + 4 tokens. */
const modelResolver = Object.assign(
  () => ({
    modelId: "openai/gpt-6-luna",
    async generate() {
      return { text: "ok", usage: { promptTokens: 4, completionTokens: 4, totalTokens: 8 } };
    }
  }),
  { resolveId: (id: string) => id }
);

/** A host over `stores`, with `workers` as its standard workers. */
function host(workers: readonly string[] = ["coder", "em"], stores = inMemoryStores()) {
  const started = Promise.withResolvers<void>();
  let flows: Record<string, unknown> = {};
  const installation = createWorkerInstallation({
    standardWorkers: workers.map((id) => ({ id, declared: { flow: "work" }, body: "Work." })),
    workerFlows: () => flows as never
  });
  const resolve = handler({
    name: "work-resolve",
    inputSchema: input,
    resources: { ...installation.resources },
    execute: async (value, ctx) => {
      await installation.resolveWorker(ctx, "work");
      return value;
    }
  });
  const harness = handler({
    name: "work-harness",
    inputSchema: input,
    execute: async (value, ctx) => {
      if (value.harness !== undefined) reportHarnessSpend(ctx, value.harness as HarnessRunSpend);
      if (value.waitForAbort === true) {
        started.resolve();
        await new Promise((_resolve, reject) => ctx.signal.addEventListener("abort", () => reject(new DOMException("Aborted", "AbortError"))));
      }
      return value;
    }
  });
  const ask = generator({ name: "work-ask", model: "openai/gpt-6-luna", inputSchema: input, prompt: () => "p", user: (i: { message: string }) => i.message });
  const work = defineFlow({
    kind: "work",
    configSchema: workerConfigSchema(),
    session: installation.session(),
    resources: { ...installation.resources },
    actions: {
      respond: {
        block: sequencer({ name: "work-turn", inputSchema: input }).step(resolve).step(harness).tap(ask),
        userMessage: (i: { message: string }) => i.message
      }
    }
  });
  flows = { work };
  const copy = work() as unknown as FlowInstance;
  // The roster flow serves the view; the caller is the signed-in user, never the body.
  const roster = defineWorkerRosterFlow(installation)() as unknown as FlowInstance;
  const resolvePrincipal = (context: { request?: Request }) => {
    const user = context.request?.headers.get("x-user");
    return user == null ? null : { userId: user, orgId: ORGS[user] ?? DEFAULT_ORG_ID };
  };
  return {
    copy,
    started: started.promise,
    state: createFlowState({ flows: [copy, roster], stores: { default: { primary: stores } }, resolvePrincipal, runtimeConfig: { modelResolver } as never } as never)
  };
}

async function harnessOf(h: ReturnType<typeof host>) {
  const runtime = await h.state.getRuntime();
  const router = await h.state.getRouter();
  const open = async (userId: string, worker: string, conversation: string) => {
    const sessionId = `${userId}-${worker}${conversation}`;
    if ((await runtime.stores.session.get(sessionId)) == null) {
      const created = await router.POST(
        new Request("http://localhost/api/flows/work/sessions", {
          method: "POST",
          headers: { "content-type": "application/json", "x-user": userId },
          body: JSON.stringify({ userId, sessionId, state: { workerId: worker } })
        }),
        { params: { path: ["work", "sessions"] } }
      );
      expect(created.status).toBe(201);
    }
    return sessionId;
  };
  const act = async (userId: string, worker: string, actionName: string, value: unknown, conversation = "") => {
    const result = await runAction({
      orgId: ORGS[userId] ?? DEFAULT_ORG_ID,
      flow: h.copy,
      actionName,
      input: value,
      userId,
      sessionId: await open(userId, worker, conversation),
      stores: runtime.stores,
      runtimeConfig: { ...runtime.runtimeConfig, modelResolver }
    });
    expect(result.error).toBeUndefined();
    return result.output;
  };
  /** One turn in one of the user's conversations with `worker`. */
  const turn = (userId: string, worker: string, harness?: HarnessRunSpend, conversation = "") =>
    act(userId, worker, "respond", { message: "go", ...(harness === undefined ? {} : { harness }) }, conversation);
  /** A turn the user stops after its harness reported `harness`. */
  const stoppedTurn = async (userId: string, worker: string, harness: HarnessRunSpend) => {
    const requestId = `stopped-${userId}-${worker}`;
    const running = runAction({
      orgId: ORGS[userId] ?? DEFAULT_ORG_ID,
      flow: h.copy,
      actionName: "respond",
      input: { message: "go", harness, waitForAbort: true },
      userId,
      requestId,
      sessionId: await open(userId, worker, ""),
      stores: runtime.stores,
      runtimeConfig: { ...runtime.runtimeConfig, modelResolver }
    });
    await h.started;
    await runtime.stores.request.setFieldsIfStatus(requestId, { abortRequested: true }, ["in_progress"], Date.now());
    abortRequest(requestId);
    await running;
    expect((await runtime.stores.request.get(requestId))?.status).toBe("aborted");
  };
  /** The view, read as `userId` signs in: no session named. */
  const clientOf = (userId: string) =>
    createClient({
      userId,
      fetcher: async (input: RequestInfo | URL, init?: RequestInit) => {
        const request = new Request(new URL(String(input instanceof Request ? input.url : input), "http://localhost"), init);
        request.headers.set("x-user", userId);
        const path = new URL(request.url).pathname.replace(/^\/api\/flows\//, "").split("/").map(decodeURIComponent);
        return request.method === "GET" ? router.GET(request, { params: { path } }) : router.POST(request, { params: { path } });
      }
    });
  const usage = async (userId: string, days?: number) =>
    (await clientOf(userId).view(workerUsageView, days === undefined ? {} : { days })).value.workers;
  const sessionIds = async () => (await runtime.stores.session.list({ parentage: "all" } as never)).map((session) => session.id).sort();
  return { turn, stoppedTurn, usage, sessionIds };
}

const CLAUDE_KEY: HarnessRunSpend = { harness: "claude-code", inputTokens: 1000, outputTokens: 200, costUsd: 0.42, billing: "api-key" };
const CLAUDE_PLAN: HarnessRunSpend = { harness: "claude-code", inputTokens: 1000, outputTokens: 200, costUsd: 0.42, billing: "subscription" };

describe("per-worker token usage", () => {
  it("adds every turn's model calls and harness runs to the worker's record, with a cost only where an API key was billed", async () => {
    const h = host();
    try {
      const { turn, usage } = await harnessOf(h);
      await turn("alice", "coder", CLAUDE_KEY);
      await turn("alice", "coder", CLAUDE_PLAN);
      await turn("alice", "coder", { harness: "claude-code", inputTokens: null, outputTokens: null, costUsd: null, billing: "subscription" });

      const coder = (await usage("alice")).find((row) => row.worker === "coder");
      expect(coder).toEqual({
        worker: "coder",
        gone: false,
        tokens: { input: 2012, output: 412 },
        costUsd: 0.42,
        bySource: [
          { source: "claude-code", kind: "harness", billing: "api-key", inputTokens: 1000, outputTokens: 200, costUsd: 0.42, runs: 1, unreported: 0 },
          { source: "claude-code", kind: "harness", billing: "subscription", inputTokens: 1000, outputTokens: 200, costUsd: null, runs: 2, unreported: 1 },
          { source: "openai/gpt-6-luna", kind: "model", billing: null, inputTokens: 12, outputTokens: 12, costUsd: null, runs: 3, unreported: 0 }
        ]
      });
    } finally {
      await h.state.dispose();
    }
  });

  it("answers a second user and a second org their own spend only, and the read makes no session", async () => {
    const h = host();
    try {
      const { turn, usage, sessionIds } = await harnessOf(h);
      await turn("alice", "coder", CLAUDE_KEY);
      await turn("bob", "coder");
      await turn("carol", "em", CLAUDE_PLAN);
      const before = await sessionIds();
      expect((await usage("alice")).map((spent) => [spent.worker, spent.tokens.input])).toEqual([["coder", 1004]]);
      expect((await usage("bob")).map((spent) => [spent.worker, spent.tokens.input])).toEqual([["coder", 4]]);
      expect((await usage("carol")).map((spent) => [spent.worker, spent.tokens.input])).toEqual([["em", 1004]]);
      expect(await sessionIds()).toEqual(before);
    } finally {
      await h.state.dispose();
    }
  });

  it("keeps each user's spend their own", async () => {
    const h = host();
    try {
      const { turn, usage } = await harnessOf(h);
      await turn("alice", "coder", CLAUDE_KEY);
      await turn("bob", "coder");

      expect((await usage("alice")).find((row) => row.worker === "coder")?.tokens).toEqual({ input: 1004, output: 204 });
      expect((await usage("bob")).find((row) => row.worker === "coder")?.tokens).toEqual({ input: 4, output: 4 });
    } finally {
      await h.state.dispose();
    }
  });

  it("counts a turn the user stopped after its harness ran", async () => {
    // A stop cancels the request's own writes; recording what it spent is
    // how it ended, and must still land.
    const h = host();
    try {
      const { stoppedTurn, usage } = await harnessOf(h);
      await stoppedTurn("alice", "coder", CLAUDE_KEY);

      expect((await usage("alice")).find((row) => row.worker === "coder")?.bySource).toEqual([
        { source: "claude-code", kind: "harness", billing: "api-key", inputTokens: 1000, outputTokens: 200, costUsd: 0.42, runs: 1, unreported: 0 }
      ]);
    } finally {
      await h.state.dispose();
    }
  });

  it("lands two turns that end at once for one worker and day, from two conversations", async () => {
    const h = host();
    try {
      const { turn, usage } = await harnessOf(h);
      await Promise.all([turn("alice", "coder", CLAUDE_KEY, "-a"), turn("alice", "coder", CLAUDE_KEY, "-b")]);

      expect((await usage("alice")).find((row) => row.worker === "coder")?.tokens).toEqual({ input: 2008, output: 408 });
    } finally {
      await h.state.dispose();
    }
  });

  it("keeps a worker that left the roster, marked gone", async () => {
    const stores = inMemoryStores();
    const before = host(["coder", "em"], stores);
    try {
      await (await harnessOf(before)).turn("alice", "coder", CLAUDE_KEY);
    } finally {
      await before.state.dispose();
    }
    const after = host(["em"], stores);
    try {
      const rows = await (await harnessOf(after)).usage("alice");
      expect(rows.map((row) => [row.worker, row.gone, row.tokens.input])).toEqual([["coder", true, 1004]]);
    } finally {
      await after.state.dispose();
    }
  });

  it("reads only the days asked for, counted in UTC days back from today", async () => {
    const h = host();
    try {
      const { turn, usage } = await harnessOf(h);
      vi.useFakeTimers({ toFake: ["Date"] });
      vi.setSystemTime(Date.parse("2026-10-19T12:00:00Z"));
      await turn("alice", "coder");
      vi.setSystemTime(Date.parse("2026-10-27T12:00:00Z"));
      await turn("alice", "em");

      expect((await usage("alice")).map((entry) => entry.worker)).toEqual(["em"]);
      expect((await usage("alice", 7)).map((row) => row.worker)).toEqual(["em"]);
      expect((await usage("alice", 30)).map((row) => row.worker)).toEqual(["coder", "em"]);
      expect((await usage("alice", 1)).map((row) => row.worker)).toEqual(["em"]);
      expect(Date.now() - Date.parse("2026-10-19T12:00:00Z")).toBe(8 * DAY);
    } finally {
      await h.state.dispose();
    }
  });
});
