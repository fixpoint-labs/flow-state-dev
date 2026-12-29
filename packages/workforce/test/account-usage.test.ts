// FIX-3430.
/**
 * Token usage by the account that paid: the `workerUsage` view's `accounts`,
 * one entry per provider and key and per coding harness.
 *
 * Why it matters: a user whose accounts run out needs to see which key was
 * used, by everything the app ran for them. A total that misses a plugin's
 * calls, runs two keys together, or shows another user's use would send
 * them to the wrong account.
 */
import { afterEach, describe, expect, it } from "vitest";
import { defineFlow, defineKit, generator, handler, sequencer } from "@flow-state-dev/core";
import { reportHarnessSpend, type HarnessRunSpend } from "@flow-state-dev/core/harness";
import { createClient } from "@flow-state-dev/client";
import { createFlowState, createInProcessFetch, inMemoryStores, type FlowState } from "@flow-state-dev/engine";
import { z } from "zod";
import { workforce } from "../src/kit";
import { workerUsageCollection, workerUsageView } from "../src/workers";

const states: FlowState[] = [];
afterEach(async () => {
  for (const state of states.splice(0)) await state.dispose().catch(() => undefined);
});

type Paid = { provider: string; key: string | null } | undefined;

/** An app with the workforce kit and a plugin's kit whose flow calls a model, or runs a harness, outside any teammate's session. */
async function app() {
  let account: Paid;
  const input = z.object({ harness: z.any().optional() });
  const plugin = defineKit({
    name: "plugin",
    install: () => ({
      flows: [
        defineFlow({
          kind: "plugin",
          actions: {
            run: {
              block: sequencer({ name: "plugin-run", inputSchema: input })
                .tap(handler({ name: "plugin-harness", inputSchema: input, execute: (value, ctx) => { if (value.harness !== undefined) reportHarnessSpend(ctx, value.harness as HarnessRunSpend); } }))
                .tap(generator({ name: "plugin-ask", model: "openai/gpt-6-luna", inputSchema: input, prompt: () => "p", user: () => "u" })),
            },
          },
        } as never)() as never,
      ],
    }),
  });
  const state = createFlowState({
    // Listed before the kit that counts: the order an app lists its kits in changes nothing.
    kits: [plugin(), workforce()],
    stores: { default: { primary: inMemoryStores() } },
    resolvePrincipal: (context: { request?: Request }) => ({ userId: context.request?.headers.get("x-user") ?? "alice", orgId: context.request?.headers.get("x-org") ?? "org-a" }),
    modelResolver: Object.assign(
      () => ({ modelId: "openai/gpt-6-luna", generate: async () => ({ text: "ok", usage: { promptTokens: 4, completionTokens: 1, totalTokens: 5 }, account }) }),
      { resolveId: (id: string) => id },
    ),
  } as never);
  states.push(state);
  const loopback = createInProcessFetch(state) as unknown as typeof fetch;
  const as = (userId: string, orgId = "org-a") => {
    const fetcher = ((url, init) => loopback(url, { ...init, headers: { ...Object.fromEntries(new Headers(init?.headers)), "x-user": userId, "x-org": orgId } })) as typeof fetch;
    const client = createClient({ userId, baseUrl: "", fetcher });
    return {
      run: async (paid: Paid, harness?: HarnessRunSpend) => {
        account = paid;
        const sent = await client.flow("plugin").send("run", harness === undefined ? {} : { harness }, { sessionId: `s-${userId}` });
        await sent.wait({ timeoutMs: 10_000 });
      },
      usage: async () => (await client.view(workerUsageView, {})).value,
    };
  };
  return { as, state };
}

describe("token usage by account", () => {
  it("counts a plugin's calls to the key that paid, two keys on one provider apart, and to no worker", async () => {
    const { as } = await app();
    const alice = as("alice");
    await alice.run({ provider: "anthropic", key: "aaaa" });
    await alice.run({ provider: "anthropic", key: "bbbb" });
    await alice.run({ provider: "anthropic", key: "aaaa" });
    await alice.run(undefined);
    await as("bob").run({ provider: "vercel", key: "cccc" });

    const { workers, accounts } = await alice.usage();
    expect(workers).toEqual([]);
    expect(accounts.map((a) => [a.provider, a.key, a.tokens.input, a.tokens.output])).toEqual([
      [null, null, 4, 1],
      ["anthropic", "aaaa", 8, 2],
      ["anthropic", "bbbb", 4, 1],
    ]);
    expect((await as("bob").usage()).accounts.map((a) => a.provider)).toEqual(["vercel"]);
    // Another org reads none of it, whether someone else asks there or a user of the same name.
    expect((await as("carol", "org-b").usage()).accounts).toEqual([]);
    expect((await as("alice", "org-b").usage()).accounts).toEqual([]);
  });

  it("keeps a coding harness's runs apart from model calls, by its own key or its sign-in", async () => {
    const { as } = await app();
    const alice = as("alice");
    const run = { harness: "codex", inputTokens: 100, outputTokens: 10, costUsd: null };
    await alice.run({ provider: "openai", key: "aaaa" }, { ...run, billing: "api-key", key: "c3d8" });
    await alice.run({ provider: "openai", key: "aaaa" }, { ...run, billing: "subscription" });
    const { accounts } = await alice.usage();
    expect(accounts.map((a) => [a.harness, a.provider, a.key, a.billing, a.tokens.input])).toEqual([
      [null, "openai", "aaaa", null, 8],
      ["codex", null, null, "subscription", 100],
      ["codex", null, "c3d8", "api-key", 100],
    ]);
  });

  it("reads a record made before accounts were kept as an account not known", () => {
    const old = { worker: "em", day: "2026-12-01", sources: [{ source: "openai/gpt-6-luna", kind: "model", billing: null, inputTokens: 5, outputTokens: 1, costUsd: null, runs: 1, unreported: 0 }] };
    expect(workerUsageCollection.stateSchema!.parse(old)).toMatchObject({ sources: [{ provider: null, key: null, inputTokens: 5 }] });
  });
});
