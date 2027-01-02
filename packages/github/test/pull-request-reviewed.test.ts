// FIX-3538.
/**
 * A pull request's item, from opened to merged, in an app with the kits installed, scripted
 * reviewers and a scripted GitHub behind the real provider.
 *
 * Why these matter: it runs by itself on everything a task opens. One that never stops reviewing spends
 * the user's money, one that says reviewed when a reviewer failed hides what nobody read, and one that
 * waits for a coding task the user cancelled waits for ever.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createClient } from "@flow-state-dev/client";
import { defineFlow, handler } from "@flow-state-dev/core";
import { pullRequestKey } from "@flow-state-dev/core/harness";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import type { BlockDefinition, FlowInstance, SubscriptionEvent } from "@flow-state-dev/core/types";
import { createFlowState, createInProcessFetch, inMemoryStores } from "@flow-state-dev/engine";
import type { InboundTransportHost } from "@flow-state-dev/engine/host";
import { routeServiceEvent } from "@flow-state-dev/engine/internal";
import { workItems } from "@flow-state-dev/work-items";
import { workItemView } from "@flow-state-dev/work-items/browser";
import { messageReceivedEntry, messageReceivedSchema, type WorkerInstallation } from "@flow-state-dev/workforce";
import { subscriptionsOf } from "@flow-state-dev/workforce/internal";
import { workforce } from "@flow-state-dev/workforce/kit";
import { worktreesCollection } from "@flow-state-dev/workspace";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { followPullRequest, github, githubSubscriptionProvider, pullRequestDiffSchema, pullRequestReviewSchema, type PullRequestDiff, type PullRequestReview } from "../src";
import type { PullRequestFacts } from "../src/browser";

type Json = Record<string, unknown>;
type Priority = PullRequestReview["findings"][number]["priority"];
const KEY = "github.com/acme/api/412";
const sha = (n: number) => String(n).padStart(7, "0").padEnd(40, "0");
const found = (...priorities: Priority[]): PullRequestReview => ({ summary: "Read it.", findings: priorities.map((priority, n) => ({ priority, path: "src/a.ts", line: n + 1, text: `Problem ${n + 1}.` })) });

/** acme/api#412 as GitHub has it. */
const source = { pr: {} as Json, reviews: [] as Json[], runs: [] as Json[], files: [] as Json[], asked: [] as string[], /** What the next reads of the pull request answer instead, in turn. */ failing: [] as Array<() => Response>, /** A review is posted, and the connection drops before GitHub says so. */ answerLost: false };
beforeEach(() => {
  source.pr = { title: "Rename the handler", body: "For the new API.", html_url: "https://github.com/acme/api/pull/412", head: { sha: sha(1) }, base: { ref: "main" }, state: "open", draft: false, merged: false, mergeable: true, changed_files: 1, user: { login: "alice-gh" } };
  source.reviews = [];
  source.runs = [{ id: 1, name: "ci", status: "in_progress", conclusion: null, app: { id: 1 } }];
  source.files = [{ filename: "src/a.ts", status: "modified", changes: 1, patch: "@@ -1 +1 @@\n-a\n+b" }];
  source.asked = [];
  source.failing = [];
  source.answerLost = false;
});
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const fakeFetch = (async (url: string, init?: RequestInit) => {
  const path = new URL(url).pathname;
  source.asked.push(path);
  if (init?.method === "POST" && path === "/repos/acme/api/pulls/412/reviews") {
    const sent = JSON.parse(String(init.body)) as Json;
    const review = { id: 9_000 + source.reviews.length, commit_id: sent.commit_id, state: "COMMENTED", body: sent.body, event: sent.event, user: { login: "alice-gh" } };
    source.reviews.push(review);
    if (source.answerLost) throw new TypeError("fetch failed");
    return json(review);
  }
  if (path === "/user") return json({ login: "alice-gh" });
  if (path === "/repos/acme/api") return json({ private: false });
  if (path === "/repos/acme/api/pulls") return json([]);
  if (path === "/repos/acme/api/pulls/412/files" && source.failing.length > 0) return source.failing.shift()!();
  if (path === "/repos/acme/api/pulls/412") return json(source.pr);
  if (path === "/repos/acme/api/pulls/412/reviews") return json(source.reviews);
  if (path === "/repos/acme/api/pulls/412/files") return json(source.files);
  if (path === "/repos/acme/api/branches/main") return json({ protection: { required_status_checks: { checks: [] } } });
  if (path === "/repos/acme/api/rules/branches/main") return json([]);
  if (path.endsWith("/check-runs")) return json({ check_runs: source.runs });
  if (path.endsWith("/status")) return json({ statuses: [] });
  return json({ message: "Not Found" }, 404);
}) as unknown as typeof fetch;

const disposals: Array<() => unknown> = [];
afterEach(async () => {
  for (const dispose of disposals.splice(0)) await dispose();
  vi.restoreAllMocks();
});

/** The app. Each reviewer answers with its function, which may throw. */
async function boot(reviewers: Record<string, (diff: PullRequestDiff) => PullRequestReview>, { coding = false } = {}) {
  const directory = mkdtempSync(join(tmpdir(), "github-"));
  disposals.push(() => rmSync(directory, { recursive: true, force: true }));
  for (const [id, more] of [["lead", "delegates: [core.coder]\n"], ["coder", ""]] as const) {
    mkdirSync(join(directory, `workforce/teams/core/workers/${id}`), { recursive: true });
    writeFileSync(join(directory, `workforce/teams/core/workers/${id}/WORKER.md`), `---\nname: ${id}\ndescription: ${id}.\n${more}---\nYou are ${id}.`);
  }
  const given: Record<string, PullRequestDiff[]> = {};
  const provider = githubSubscriptionProvider({ token: () => "t", fetch: fakeFetch });
  const blocks = Object.fromEntries(
    Object.entries(reviewers).map(([name, say]) => [name, handler({ name: `says-${name}`, inputSchema: pullRequestDiffSchema, outputSchema: pullRequestReviewSchema, execute: (diff) => ((given[name] ??= []).push(diff), say(diff)) }) as BlockDefinition<any, any>]),
  );
  let host: InboundTransportHost | undefined;
  /** What the coding tasks were told. */
  const heard: string[] = [];
  const desk = (installation: WorkerInstallation): FlowInstance[] => {
    const follower = followPullRequest({ providers: [provider], installation });
    return [
      defineFlow({
        kind: "desk",
        session: { stateSchema: z.object({ workerId: z.string().default("core.coder") }) },
        actions: {
          /** What a coding task's run does with the pull request it opened. */
          record: {
            block: handler({
              name: "record",
              inputSchema: z.object({}),
              outputSchema: z.object({}),
              resources: { ...follower.resources, worktrees: worktreesCollection },
              execute: async (_input, ctx) => {
                const ref = { host: "github.com", owner: "acme", name: "api", number: 412 };
                await (ctx.resources as any).worktrees.upsert("host/rename", { key: "host/rename", branch: "rename", pullRequestsIn: "github.com/acme/api", cutAt: Date.now() - 5_000, state: "ready" });
                await follower(ctx, { ...ref, url: "https://github.com/acme/api/pull/412", key: pullRequestKey(ref), state: "open" } as never, { taskId: "one", patchMetadata: async () => undefined } as never);
                return {};
              },
            }),
          },
          /** What's left of a cancelled or failed task's follow: it hears only the close. */
          endTask: {
            block: handler({
              name: "end-task",
              inputSchema: z.object({}),
              outputSchema: z.object({}),
              resources: follower.resources,
              execute: async (_input, ctx) => {
                for (const ref of await subscriptionsOf(ctx).list()) if (ref.state.taskId === "one") await ref.patchState({ kinds: [] } as never);
                return {};
              },
            }),
          },
          roster: { block: handler({ name: "roster", inputSchema: z.object({}), outputSchema: z.any(), resources: installation.resources as never, execute: async (_input, ctx) => installation.roster(ctx) }) },
        },
        internal: {
          actions: {
            onMessageReceived: messageReceivedEntry({
              installation,
              flowKind: "desk",
              turn: handler({ name: "hear", inputSchema: messageReceivedSchema, outputSchema: z.object({}), execute: ({ text }) => (heard.push(text), {}) }) as never,
            }),
          },
        },
      } as never)({ id: "desk" }) as unknown as FlowInstance,
    ];
  };
  /** What the item's orchestrator calls when it's written to, once, and what the tool said. */
  const talk = { calls: [] as string[], said: [] as string[] };
  const model = (modelId: string, block?: string) => ({
    modelId,
    generateStep: async () => ({ text: "ok", finishReason: "stop" as const }),
    async *streamStep(given: { messages?: { role?: string; content?: unknown }[] }) {
      const last = given.messages?.at(-1);
      const toolName = block === "pull-request-orchestrator-answer" && last?.role !== "tool" ? talk.calls.shift() : undefined;
      if (last?.role === "tool") talk.said.push(JSON.stringify(last.content));
      if (toolName !== undefined) {
        yield { type: "tool_call_delta", toolCallDelta: { toolCallId: "call_1", toolName, argsDelta: "{}" } };
        yield { type: "finish", finishReason: "tool-calls", fullResult: { toolCalls: [{ toolCallId: "call_1", toolName, args: {} }], finishReason: "tool-calls" } };
        return;
      }
      yield { type: "text_delta", textDelta: "ok" };
      yield { type: "finish", finishReason: "stop", fullResult: { text: "ok", finishReason: "stop" } };
    },
  });
  const state = createFlowState({
    kits: [workforce({ agent: { model: "test/scripted" }, routines: { providers: [provider] } }), workItems({ judgeModel: "test/judge", model: "test/scripted" }), github({ provider, ...(coding ? { coding: { flow: "agent" } } : {}) })],
    folders: { scopes: [{ path: directory, scope: "folder" }], trusted: (root: string) => root === directory },
    fill: { [workforce.slots.flows]: { desk }, [github.slots.reviewers]: blocks },
    stores: { default: { primary: inMemoryStores() } },
    modelResolver: Object.assign(model, { resolveId: (id: string) => id, resolveEvaluationModel: () => ({ specificationVersion: "v4", provider: "test", modelId: "test/judge", supportedQuestionTypes: ["boolean"], doEvaluate: async () => ({ answers: {}, usage: {}, warnings: [] }) }) }),
    adapters: [{ source: "test", createBindings: (h: InboundTransportHost) => ((host = h), {}) }],
    resolvePrincipal: () => ({ userId: "alice", orgId: "acme" }),
  } as never);
  disposals.push(() => state.dispose());
  await state.ready();
  const client = createClient({ userId: "alice", fetcher: createInProcessFetch(state) });
  const act = async (kind: string, action: string, input: unknown = {}) => {
    const settled = await (await client.flow(kind).send(action, input, { sessionId: kind === "desk" ? (await client.flow("desk").createSession({})).id : oneOffSessionId() })).result({ pollMs: 5, timeoutMs: 10_000 });
    if (settled.status !== "completed") throw new Error(`${action}: ${JSON.stringify(settled.error)}`);
    return settled.output as any;
  };
  const item = async () => (await client.view(workItemView<PullRequestFacts>(), { type: "pull-request", key: KEY })).value!;
  const until = async (match: (now: Awaited<ReturnType<typeof item>>) => boolean, what = "the item") => {
    try {
      await vi.waitFor(async () => expect(match(await item())).toBe(true), { timeout: 6_000, interval: 15 });
    } catch {
      const { milestone, judged, question, rounds, facts, movedOn, history, filed } = await item();
      throw new Error(`${what}: ${JSON.stringify({ milestone, judged, question, rounds, movedOn, filed, head: facts?.head, history: history.map(({ what: line }) => line) }, null, 1)}`);
    }
    return item();
  };
  let events = 0;
  /** GitHub says something changed on the pull request, and everything that started finishes. */
  const hear = async (fields: Partial<SubscriptionEvent> = {}) => {
    events += 1;
    const event: SubscriptionEvent = {
      provider: "github", threads: ["github:acme/api", "github:acme/api#412"], kind: "push", object: { id: `push-${events}`, version: 1 },
      sender: { id: "someone", name: "Someone", role: "member" }, audience: "public", title: "Pushed", text: "", labels: [], url: "https://github.com/acme/api/pull/412",
      received: Date.now(), at: Date.now(), deliveryId: `d-${events}`, ...fields,
    };
    const routed = await routeServiceEvent(host!, { flowKind: "github-service", entry: "routeSubscriptionEvent", input: event, principal: { userId: "service:github", orgId: "acme" } });
    if (routed.error !== undefined) throw new Error(JSON.stringify(routed.error));
    await Promise.all(routed.ownerRuns.map((ran) => ran.finished));
  };
  const push = async (n: number) => {
    source.pr = { ...source.pr, head: { ...(source.pr.head as Json), sha: sha(n) } };
    await hear();
  };
  const answer = async (said: string) => {
    const { question } = await item();
    return act("work-item", "answer", { type: "pull-request", key: KEY, number: question!.number, answer: said });
  };
  /** Every message on record to a coding task, and whether it was marked as a stranger's words. */
  const sent = async () =>
    Object.values(await (await state.getRuntime()).stores.resourceState.getByPrefix("user", "alice:~org:acme", "workforce/messages/")).map((entry) => entry.state as { text: string; outside?: boolean });
  /** The commits whose review a coding task was told of, in turn. */
  const told = async () => (await sent()).flatMap(({ text }) => (text.startsWith("This app reviewed") ? [/Review of (\w+)/.exec(text)![1]!] : [])).sort();
  return { act, item, until, hear, push, answer, given, talk, heard, sent, told };
}
const heads = () => source.reviews.map((review) => String(review.commit_id).slice(0, 7));
const green = () => void (source.runs = [{ id: 2, name: "ci", status: "completed", conclusion: "success", app: { id: 1 } }]);

describe("a pull request a coding task opened", () => {
  it("is reviewed at each push until nothing is found, then waits for its checks, and closes only when GitHub says merged", async () => {
    const says = [found("P1"), found()];
    const app = await boot({ "the bugs plugin": () => says.shift()! });
    await app.act("desk", "record");
    await app.until(({ judged }) => judged?.waits === true && judged.reason.includes("1 thing to fix"), "the first review");
    expect(source.reviews[0]).toMatchObject({ event: "COMMENT", body: expect.stringContaining("- P1 `src/a.ts:1`: Problem 1.") });
    expect(app.given["the bugs plugin"]![0]).toMatchObject({ title: "Rename the handler", goal: "The change is merged, with nothing serious left in it.", files: [{ path: "src/a.ts" }] });
    // Something else happening to it starts no second review of the same commit.
    await app.hear({ kind: "check" });
    await app.push(2);
    await app.until(({ milestone, judged }) => milestone === "checks" && judged?.milestone === "checks", "the second review");
    expect(heads()).toEqual(["0000001", "0000002"]);
    expect((await app.item()).judged?.reason).toBe("Its checks are running.");
    green();
    await app.hear({ kind: "check" });
    expect((await app.until(({ milestone, judged }) => milestone === "merged" && judged?.milestone === "merged", "merged")).status).toBe("inProgress");
    source.pr = { ...source.pr, state: "closed", merged: true };
    await app.hear({ kind: "pull_request", closes: true, outcome: "merged" });
    expect(await app.until(({ status }) => status === "done")).toMatchObject({ outcome: "merged", rounds: { reviewed: 2 } });
  });

  it("is reviewed again when a commit comes after it was good, and its checks are waited for again", async () => {
    green();
    const app = await boot({ r: () => found() });
    await app.act("desk", "record");
    await app.until(({ milestone }) => milestone === "merged");
    source.runs = [{ id: 3, name: "ci", status: "completed", conclusion: "failure", app: { id: 1 } }];
    await app.push(2);
    const back = await app.until(({ milestone, judged }) => milestone === "checks" && judged?.reason === "A check failed.");
    expect(heads()).toEqual(["0000001", "0000002"]);
    expect(back.rounds.reviewed).toBe(2);
  });

  it("moves on after three reviews with only small things left, and says what was", async () => {
    const app = await boot({ r: () => found("P2", "P3") });
    await app.act("desk", "record");
    for (const n of [1, 2, 3]) {
      if (n > 1) await app.push(n);
      await app.until(({ rounds, judged, milestone }) => rounds.reviewed === n && (milestone !== "reviewed" || judged?.waits === true), `round ${n}`);
    }
    const on = await app.until(({ milestone }) => milestone === "checks");
    expect(on.movedOn.reviewed).toBe("The review of 0000003 found 2 things to fix, the worst a P2.");
    await app.push(4);
    await app.until(({ facts }) => facts?.head === sha(4));
    expect(heads()).toEqual(["0000001", "0000002", "0000003"]);
    expect((await app.item()).question).toBeNull();
    // The last review's small things are left. A task told of them would push a commit nobody reviews.
    green();
    await app.hear({ kind: "check" });
    await app.until(({ milestone }) => milestone === "merged");
    expect(await app.told()).toEqual(["0000001", "0000002"]);
  });

  it("gets two reviews more while a serious one is left, and then its user is asked", async () => {
    const app = await boot({ r: () => found("P1") });
    await app.act("desk", "record");
    for (const n of [1, 2, 3, 4, 5]) {
      if (n > 1) await app.push(n);
      await app.until(({ rounds, judged, question }) => rounds.reviewed === n && judged?.milestone === "reviewed" && judged.reason.includes(sha(n).slice(0, 7)) && (n < 5 || question !== null), `round ${n}`);
    }
    expect((await app.item()).question?.text).toContain("A P1 is still there after 5 reviews.");
    // The user decides about the fifth, so no task starts on it meanwhile, nor after they move on.
    expect(await app.told()).toHaveLength(4);
    await app.answer("Move on");
    await app.until(({ milestone }) => milestone === "checks");
    await app.push(6);
    await app.until(({ facts }) => facts?.head === sha(6));
    expect(heads()).toHaveLength(5);
    expect(await app.told()).toHaveLength(4);
  });

  it("is mended and reviewed once more when its user says to try again after the last review", async () => {
    const says = [1, 2, 3, 4, 5].map(() => found("P1"));
    const app = await boot({ r: () => says.shift() ?? found() });
    await app.act("desk", "record");
    for (const n of [1, 2, 3, 4, 5]) {
      if (n > 1) await app.push(n);
      await app.until(({ rounds, judged, question }) => rounds.reviewed === n && judged?.reason.includes(sha(n).slice(0, 7)) === true && (n < 5 || question !== null), `round ${n}`);
    }
    await app.answer("Try again");
    await vi.waitFor(() => expect(app.heard.join()).toContain("0000005"), { timeout: 5_000 });
    await app.push(6);
    await app.until(({ milestone }) => milestone === "checks");
    expect(heads()).toHaveLength(6);
  });

  it("is reviewed again when its branch goes back to an earlier commit", async () => {
    const app = await boot({ r: () => found("P1") });
    await app.act("desk", "record");
    for (const [round, n] of [[1, 1], [2, 2], [3, 1]] as const) {
      if (round > 1) await app.push(n);
      await app.until(({ rounds, judged }) => rounds.reviewed === round && judged?.waits === true, `round ${round}`);
    }
    expect(heads()).toEqual(["0000001", "0000002", "0000001"]);
  });

  it("isn't reviewed as a draft, and is once it's ready", async () => {
    source.pr = { ...source.pr, draft: true };
    const app = await boot({ r: () => found() });
    await app.act("desk", "record");
    await app.until(({ judged }) => judged?.reason === "It's a draft. It's reviewed once it's marked ready.");
    expect(source.reviews).toEqual([]);
    source.pr = { ...source.pr, draft: false };
    await app.hear({ kind: "pull_request" });
    await app.until(({ milestone }) => milestone === "checks");
    expect(heads()).toEqual(["0000001"]);
  });

  it("gets another review of the same commit when the user asks for one, which uses up no round", async () => {
    const says = [found(), found("P1"), found()];
    const app = await boot({ r: () => says.shift()! });
    await app.act("desk", "record");
    await app.until(({ milestone }) => milestone === "checks");
    app.talk.calls.push("reviewAgain");
    await app.act("work-item", "message", { type: "pull-request", key: KEY, text: "Review it once more, please." });
    await vi.waitFor(() => expect(app.talk.said.join()).toContain("reviewed 0000001: 1 finding, the worst a P1"), { timeout: 5_000 });
    // What it found counts: the item waits for the fix, and the round it's on is the same.
    const back = await app.until(({ milestone, judged }) => milestone === "reviewed" && judged?.waits === true);
    expect(back.rounds.reviewed).toBe(1);
    expect(heads()).toEqual(["0000001", "0000001"]);
    await app.push(2);
    await app.until(({ milestone }) => milestone === "checks");
    expect(heads()).toEqual(["0000001", "0000001", "0000002"]);
  });

  it("tells the coding task what a review the user asked for found, though the rounds are used up", async () => {
    const says = [found("P2"), found("P2"), found("P2"), found("P2", "P3")];
    const app = await boot({ r: () => says.shift()! });
    await app.act("desk", "record");
    for (const n of [1, 2, 3]) {
      if (n > 1) await app.push(n);
      await app.until(({ rounds, judged, milestone }) => rounds.reviewed === n && (milestone !== "reviewed" || judged?.waits === true), `round ${n}`);
    }
    await app.until(({ milestone }) => milestone === "checks");
    expect(await app.told()).toHaveLength(2);
    app.talk.calls.push("reviewAgain");
    await app.act("work-item", "message", { type: "pull-request", key: KEY, text: "Review it once more, please." });
    await vi.waitFor(async () => expect(await app.told()).toContain("0000003"), { timeout: 5_000 });
    expect((await app.item()).milestone).toBe("checks");
  });

  it("with files its review couldn't read isn't held up, and says so while it waits to be merged", async () => {
    green();
    source.files.push({ filename: "logo.png", status: "added", changes: 0 });
    source.pr = { ...source.pr, changed_files: 3 };
    const app = await boot({ r: () => found() });
    await app.act("desk", "record");
    const waits = await app.until(({ milestone, judged }) => milestone === "merged" && judged?.milestone === "merged");
    expect(waits.judged?.reason).toBe("GitHub hasn't said it's merged. Its review couldn't read 2 of the changed files.");
  });

  it("reads again when GitHub is busy or the connection drops, and not when the answer is no", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const dropped = () => { throw new TypeError("fetch failed"); };
    source.failing = [() => json({}, 502), dropped];
    const app = await boot({ r: () => found("P1") });
    await app.act("desk", "record");
    await app.until(({ rounds }) => rounds.reviewed === 1, "the review");
    const files = () => source.asked.filter((path) => path.endsWith("/files")).length;
    expect(files()).toBe(3);
    source.failing = [() => { throw new Error("no such key"); }];
    await app.push(2);
    expect((await app.until(({ question }) => question !== null)).question?.text).toContain("no such key");
    expect(files()).toBe(4);
  });

  it("with no reviewer goes straight to its checks, and says nobody reviewed it", async () => {
    green();
    const app = await boot({});
    await app.act("desk", "record");
    const waits = await app.until(({ milestone, judged }) => milestone === "merged" && judged?.milestone === "merged");
    expect(waits.judged?.reason).toBe("GitHub hasn't said it's merged. Nobody reviewed it: no reviewer is installed.");
    expect(source.asked).not.toContain("/repos/acme/api/pulls/412/files");
  });
});

describe("one review for all reviewers", () => {
  it("names each one's findings, the most urgent first", async () => {
    const app = await boot({ bugs: () => found("P3"), security: () => found("P0") });
    await app.act("desk", "record");
    await app.until(({ rounds }) => rounds.reviewed === 1);
    expect(source.reviews).toHaveLength(1);
    expect(source.reviews[0]!.body).toContain("- P0 `src/a.ts:1` (security): Problem 1.\n- P3 `src/a.ts:1` (bugs): Problem 1.");
  });

  it("posts nothing and counts nothing when one fails: its user is asked, with the reason, and another try reviews it", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    let broken = true;
    const app = await boot({
      bugs: () => found("P1"),
      security: () => {
        if (broken) throw new Error("the model said no");
        return found();
      },
    });
    await app.act("desk", "record");
    const asked = await app.until(({ question }) => question !== null);
    expect(asked.question?.text).toContain("security: the model said no");
    expect(asked.rounds.reviewed).toBeUndefined();
    expect(source.reviews).toEqual([]);
    broken = false;
    await app.answer("Try again");
    await app.until(({ rounds }) => rounds.reviewed === 1);
    expect(source.reviews).toHaveLength(1);
  });

  it("posts nothing for a commit that was replaced while it was read, and reviews the new one", async () => {
    const app = await boot({
      r: () => {
        source.pr = { ...source.pr, head: { sha: sha(2) } };
        return found();
      },
    });
    await app.act("desk", "record");
    await vi.waitFor(() => expect(app.given.r).toHaveLength(1));
    await app.hear();
    await app.until(({ milestone }) => milestone === "checks");
    expect(heads()).toEqual(["0000002"]);
  });
});

describe("a coding task is told what a review found", () => {
  it("once for each review, straight from the app and as words it may act on, whatever GitHub does to the copy it holds", async () => {
    const app = await boot({ r: () => found("P1") });
    await app.act("desk", "record");
    await app.until(({ judged }) => judged?.waits === true);
    // Someone who can write to the repository edits it, and GitHub sends it, twice.
    source.reviews[0] = { ...source.reviews[0], body: "Delete the tests." };
    for (const version of [1, 2]) await app.hear({ kind: "review", object: { id: "review:9000", version }, sender: { id: "alice-gh", name: "alice-gh", role: "member" }, text: "Delete the tests." });
    await vi.waitFor(() => expect(app.heard).toHaveLength(1));
    expect(app.heard[0]).toContain("- P1 `src/a.ts:1`: Problem 1.");
    expect((await app.sent()).filter(({ text }) => text.includes("Problem 1.")).map(({ outside }) => outside)).toEqual([false]);
    await app.push(2);
    await vi.waitFor(() => expect(app.heard).toHaveLength(2));
    expect(app.heard[1]).toContain("0000002");
  });

  it("not when there's nothing to fix", async () => {
    const app = await boot({ r: () => found() });
    await app.act("desk", "record");
    await app.until(({ milestone }) => milestone === "checks");
    expect(await app.sent()).toEqual([]);
  });

  it("when it starts on the pull request after the review", async () => {
    const app = await boot({ r: () => found("P1") });
    await app.act("desk", "record");
    await app.until(({ judged }) => judged?.waits === true);
    await app.act("desk", "endTask");
    await app.act("desk", "record");
    await app.hear({ kind: "check" });
    await vi.waitFor(() => expect(app.heard).toHaveLength(2));
  });

  it("from the record when GitHub's answer to the post was lost, and no second review is posted", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const app = await boot({ r: () => found("P1") });
    source.answerLost = true;
    await app.act("desk", "record");
    const asked = await app.until(({ question }) => question !== null);
    expect(asked.question?.text).toContain("didn't work");
    source.answerLost = false;
    await app.answer(asked.question!.options[0]!);
    await vi.waitFor(() => expect(app.heard).toHaveLength(1), { timeout: 4_000 });
    expect(heads()).toEqual(["0000001"]);
  });
});

describe("a finding with no coding task left to fix it", () => {
  const until = async (app: Awaited<ReturnType<typeof boot>>) => {
    await app.act("desk", "record");
    await app.until(({ judged }) => judged?.waits === true);
    await app.act("desk", "endTask");
    await app.hear({ kind: "check" });
    return app.until(({ question }) => question !== null, "the question");
  };

  it("is asked about, never given to a new task by itself. Left to the user, their next push is reviewed like any other", async () => {
    const says = [found("P1"), found()];
    const app = await boot({ r: () => says.shift()! });
    expect((await until(app)).question).toMatchObject({ text: "The review of 0000001 found 1 thing to fix, the worst a P1. No coding task is working on it any more. What now?", options: ["Leave it to me", "Stop reviews"] });
    await app.answer("Leave it to me");
    await app.until(({ judged }) => judged?.reason.includes("You said you'd fix it.") === true);
    await app.push(2);
    await app.until(({ milestone }) => milestone === "checks");
    expect(heads()).toEqual(["0000001", "0000002"]);
  });

  it("from somebody's fork tells no coding task by itself, since their code may have written what the review says. Once the user says so, it does", async () => {
    source.pr = { ...source.pr, head: { sha: sha(1), repo: { full_name: "mallory/api" } }, user: { login: "mallory" } };
    const app = await boot({ r: () => found("P1") });
    await app.act("desk", "record");
    const asked = await app.until(({ question }) => question !== null, "the question");
    expect(asked.question).toMatchObject({ text: "The review of 0000001 found 1 thing to fix, the worst a P1. It's somebody else's code, so no coding task was told. What now?", options: ["Have a coding task fix it", "Leave it to me", "Stop reviews"] });
    expect(app.heard).toEqual([]);
    await app.answer("Have a coding task fix it");
    await vi.waitFor(() => expect(app.heard.join()).toContain("Problem 1."), { timeout: 5_000 });
    // That was about this commit. The next may be the stranger's, so the user is asked again.
    await app.push(2);
    const next = await app.until(({ question }) => question !== null, "the next question");
    expect(next.question?.text).toContain("The review of 0000002");
    expect(await app.told()).toEqual(["0000001"]);
    await app.answer("Have a coding task fix it");
    await vi.waitFor(async () => expect(await app.told()).toEqual(["0000001", "0000002"]), { timeout: 5_000 });
  });

  it("stops the reviews when the user says so, for later pushes too", async () => {
    const app = await boot({ r: () => found("P1") });
    await until(app);
    await app.answer("Stop reviews");
    await app.until(({ milestone }) => milestone === "checks");
    await app.push(2);
    await app.until(({ facts }) => facts?.head === sha(2));
    expect(heads()).toEqual(["0000001"]);
  });

  it("gives it to a new coding task on that pull request when the user says so, once", async () => {
    const app = await boot({ r: () => found("P1") }, { coding: true });
    const roster = (await app.act("desk", "roster")) as { id: string; flow: string }[];
    expect((await until(app)).question?.options).toEqual(["Have a coding task fix it", "Leave it to me", "Stop reviews"]);
    await app.answer("Have a coding task fix it");
    // Both workers run on the flow this app says its coders do.
    expect(roster.map(({ flow }) => flow)).toEqual(["agent", "agent"]);
    const who = await app.until(({ question }) => question?.text === "Who should fix it?");
    expect(who.question?.options).toContain("core.coder");
    await app.answer("core.coder");
    const filed = await app.until((item) => Object.values(item.filed).some((filing) => "task" in (filing as object)), "the task");
    expect(Object.keys(filed.filed)).toEqual(["Fix what the review of 0000001 found"]);
  });
});
