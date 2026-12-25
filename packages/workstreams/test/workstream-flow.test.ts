/**
 * The workstream flow on the real engine and routes: open by key, a turn of routers to a done
 * only a verdict gives, the person asked at a loop's cap, and the entry others read.
 */
import { handler } from "@flow-state-dev/core";
import { afterEach, describe, expect, it, onTestFinished } from "vitest";
import { z } from "zod";
import { actOutputSchema, defineWorkstream, judgementSchema, milestoneInputSchema, QUIET_AFTER_MS, rollupWorkstreams, type MilestoneInput } from "../src/index";
import { bootApp } from "./harness";

/** Counts of each block's runs: a real side effect, so "ran once" is a number. */
const runs = new Map<string, number>();
const count = (name: string) => runs.set(name, (runs.get(name) ?? 0) + 1);

function judge(name: string, verdicts: [string, ...string[]], decide: (input: MilestoneInput) => string) {
  return handler({
    name,
    inputSchema: milestoneInputSchema,
    outputSchema: judgementSchema.extend({ verdict: z.enum(verdicts) }),
    execute: (input) => {
      count(name);
      return { verdict: decide(input) as (typeof verdicts)[number], reason: `${name} round ${input.round}` };
    },
  });
}
const act = (name: string) =>
  handler({
    name,
    inputSchema: milestoneInputSchema,
    outputSchema: actOutputSchema,
    execute: (input) => {
      count(name);
      return `${name} on ${String(input.input.head)}`;
    },
  });

/** Drafted, then a review that never approves (capped), then a merge heard as an event. */
function reviewLoop(maxRounds: number) {
  return defineWorkstream({
    name: "review-loop",
    milestones: {
      drafted: { act: act("draft"), judge: judge("drafted-judge", ["ready"], () => "ready"), verdicts: { ready: "next" } },
      reviewed: {
        act: act("review"),
        judge: judge("reviewed-judge", ["clean", "pushed"], () => "pushed"),
        verdicts: { clean: "next", pushed: { to: "reviewed", maxRounds } },
      },
      merged: {
        judge: judge("merged-judge", ["merged", "wait"], (input) => (input.event?.kind === "merged" ? "merged" : "wait")),
        verdicts: { merged: "done" },
      },
    },
  });
}

/** What the cap's question hooks were called with, in order. */
const told: Array<{ hook: string; milestone: string; answers: readonly string[]; cap?: unknown; verdict?: string; note?: string | null }> = [];

/** The review loop again, where the person at the cap may answer one more round or stop, and is heard by the hooks. */
function cappedReview() {
  return defineWorkstream({
    name: "capped-review",
    milestones: {
      reviewed: {
        act: act("review"),
        judge: judge("reviewed-judge", ["clean", "pushed"], () => "pushed"),
        verdicts: { clean: "next", pushed: { to: "reviewed", maxRounds: 1 }, stop: "end" },
        answers: ["pushed", "stop"],
      },
      merged: {
        judge: judge("merged-judge", ["merged", "wait"], (input) => (input.event?.kind === "merged" ? "merged" : "wait")),
        verdicts: { merged: "done" },
      },
    },
    onQuestion: (_ctx, q) => void told.push({ hook: "question", milestone: q.milestone, answers: q.answers, cap: q.cap }),
    onAnswer: (_ctx, a) => void told.push({ hook: "answer", milestone: a.milestone, answers: a.answers, verdict: a.verdict, note: a.note }),
  });
}

const apps: Array<{ dispose(): Promise<void> }> = [];
afterEach(async () => {
  runs.clear();
  told.length = 0;
  for (const app of apps.splice(0)) await app.dispose().catch(() => undefined);
});

async function boot(maxRounds = 1) {
  const app = await bootApp([reviewLoop(maxRounds)]);
  apps.push(app);
  return app;
}
const open = { workstream: "review-loop", key: "acme/app#42", title: "PR 42", input: { head: "abc" } };

describe("the workstream flow", () => {
  // A judge can only ask the person why its act came to nothing when it is told what the act said.
  it("hands each round's judge the line that round's act returned, and null to one with no act", async () => {
    const saw: Array<[string, number, string | null]> = [];
    const seen = (name: string, verdicts: [string, ...string[]], decide: (input: MilestoneInput) => string) =>
      judge(name, verdicts, (input) => {
        saw.push([input.milestone, input.round, input.did]);
        return decide(input);
      });
    const tried = handler({ name: "tried", inputSchema: milestoneInputSchema, outputSchema: actOutputSchema, execute: (input) => `try ${input.round}, told ${String(input.did)}` });
    const app = await bootApp([
      defineWorkstream({
        name: "told",
        milestones: {
          tried: { act: tried, judge: seen("tried-judge", ["again", "good"], (input) => (input.round === 1 ? "again" : "good")), verdicts: { again: { to: "tried", maxRounds: 3 }, good: "next" } },
          checked: { judge: seen("checked-judge", ["good"], () => "good"), verdicts: { good: "done" } },
        },
      }),
    ]);
    apps.push(app);
    const recording = await app.session("alice", "recorder");
    const opened = await app.act("alice", "recorder", recording, "record", { ...open, workstream: "told" });
    await app.quiet("alice", opened.sessionId);
    expect(saw).toEqual([
      ["tried", 1, "try 1, told null"],
      ["tried", 2, "try 2, told null"],
      ["checked", 1, null],
    ]);
  });

  it("opens by key, asks at the cap, keeps an event while asked, and is done only on a verdict", async () => {
    const app = await boot(1);
    const recording = await app.session("alice", "recorder");
    const first = await app.act("alice", "recorder", recording, "record", open);
    expect(first.adopted).toBe(false);

    const stop = await app.stopOf("alice", first.sessionId);
    expect(stop?.message).toMatch(/reviewed/);
    expect(runs.get("review")).toBe(1);
    // A second user reads the question while it waits.
    const [entry] = await app.entries("bob");
    expect(entry!.question).toMatch(/reviewed/);
    expect(entry!.status).toBe("open");
    // It carries when it was published, so a reader can tell a quiet one from a busy one.
    expect(rollupWorkstreams([entry!]).waiting).toBe(1);
    expect(rollupWorkstreams([entry!], { now: Date.parse(entry!.updatedAt) + QUIET_AFTER_MS }).quiet).toHaveLength(1);

    // The same key again reaches the same session and runs no judge.
    const before = runs.get("reviewed-judge");
    const again = await app.act("alice", "recorder", recording, "record", open);
    expect(again).toEqual({ sessionId: first.sessionId, adopted: true });
    await app.quiet("alice", first.sessionId);
    expect(runs.get("reviewed-judge")).toBe(before);
    // Nothing changed, so the entry keeps its time: reopening a stalled workstream doesn't hide it from quiet.
    expect((await app.entries("bob"))[0].updatedAt).toBe(entry!.updatedAt);

    // An event while it waits is kept, and judged after the answer.
    await app.act("alice", "workstream", first.sessionId, "event", { kind: "merged" });
    expect((await app.entries("bob"))[0].status).toBe("open");
    await app.answer("alice", stop!, "clean");
    await app.quiet("alice", first.sessionId);
    const done = (await app.entries("bob"))[0];
    expect(done.status).toBe("done");
    expect(done.history).toEqual(expect.arrayContaining(["the person answered: clean", "merged: merged (merged-judge round 1)", "done"]));
    // The resume replays the recorded verdict rather than writing it again.
    const verdictAtCap = done.history.filter((line: string) => line.startsWith("reviewed: ") && line.includes("reviewed-judge"));
    expect(verdictAtCap.length).toBeGreaterThan(0);
    expect(new Set(verdictAtCap).size).toBe(verdictAtCap.length);
  });

  it("refuses a finish that the turn doesn't end, and a second user's write", async () => {
    const app = await boot(2);
    const recording = await app.session("alice", "recorder");
    const { sessionId } = await app.act("alice", "recorder", recording, "record", open);
    await app.stopOf("alice", sessionId);
    const finished = await app.act("alice", "workstream", sessionId, "finish", {});
    expect(finished.status).toBe("open");
    expect(finished.refused).toMatch(/not done/);
    expect(runs.get("review")).toBe(2);

    const forged = await app.act("bob", "reader", await app.session("bob", "reader"), "forge", { owner: "alice", session: sessionId });
    expect(forged.wrote).toBe(false);
    expect((await app.entries("bob"))[0].status).toBe("open");
  });

  it("gives a second recording session its own workstream", async () => {
    const app = await boot();
    const one = await app.act("alice", "recorder", await app.session("alice", "recorder"), "record", open);
    const two = await app.act("alice", "recorder", await app.session("alice", "recorder"), "record", open);
    expect(two.sessionId).not.toBe(one.sessionId);
    expect(await app.workstreamSessions("alice")).toHaveLength(2);
  });

  it("ends not done with a reason, and an ended one takes no event", async () => {
    const app = await boot();
    const { sessionId } = await app.act("alice", "recorder", await app.session("alice", "recorder"), "record", open);
    await app.stopOf("alice", sessionId);
    const ended = await app.act("alice", "workstream", sessionId, "end", { reason: "closed unmerged" });
    expect(ended).toMatchObject({ status: "ended", endedBecause: "closed unmerged" });
    const late = await app.act("alice", "workstream", sessionId, "event", { kind: "merged" });
    expect(late.refused).toMatch(/ended/);
    expect((await app.entries("bob"))[0]).toMatchObject({ status: "ended", question: null });
  });

  it("runs one opening turn for two opens at once", async () => {
    const app = await boot();
    const recording = await app.session("alice", "recorder");
    const [a, b] = await Promise.all([
      app.act("alice", "recorder", recording, "record", open),
      app.act("alice", "recorder", recording, "record", open),
    ]);
    expect(a.sessionId).toBe(b.sessionId);
    await app.stopOf("alice", a.sessionId);
    expect(runs.get("draft")).toBe(1);
    expect(await app.workstreamSessions("alice")).toHaveLength(1);
  });

  it("runs the opening turn on a retry after the first open was never started", async () => {
    const app = await boot();
    // The request store refuses the first open's request, after the seam has made its session.
    const requests = (await app.stores.resolve(["primary"] as never)).request!;
    const set = requests.set;
    let refused = false;
    requests.set = async function (this: typeof requests, ...args: Parameters<typeof set>) {
      const record = args[1] as { flowKind?: string; actionName?: string };
      if (!refused && record.flowKind === "workstream" && record.actionName === "open") {
        refused = true;
        throw new Error("the request store is down");
      }
      return set.apply(this, args);
    };
    onTestFinished(() => {
      requests.set = set;
    });
    const recording = await app.session("alice", "recorder");
    await expect(app.act("alice", "recorder", recording, "record", open)).rejects.toThrow(/wasn't opened: dispatch-rejected/);
    expect(refused).toBe(true);
    const [born] = await app.workstreamSessions("alice");
    expect(born?.state).toMatchObject({ workstream: "review-loop", status: "open" });
    expect((born?.state as { opened?: boolean }).opened).not.toBe(true);
    expect(runs.get("draft")).toBeUndefined();

    const retry = await app.act("alice", "recorder", recording, "record", open);
    expect(retry).toEqual({ sessionId: born!.id, adopted: true });
    await app.stopOf("alice", retry.sessionId);
    expect(runs.get("draft")).toBe(1);
  });

  it("runs the opening turn again on a retry after the first opening turn failed", async () => {
    // The first draft throws: the opening turn fails after it has started, so a repeat open
    // must run it again rather than read the workstream as already open.
    let failed = false;
    const flaky = handler({
      name: "draft",
      inputSchema: milestoneInputSchema,
      outputSchema: actOutputSchema,
      execute: () => {
        count("draft");
        if (!failed) {
          failed = true;
          throw new Error("the drafting service is down");
        }
        return "drafted";
      },
    });
    const ws = defineWorkstream({
      name: "review-loop",
      milestones: { drafted: { act: flaky, judge: judge("drafted-judge", ["wait"], () => "wait") } },
    });
    const app = await bootApp([ws]);
    apps.push(app);
    const recording = await app.session("alice", "recorder");
    const first = await app.act("alice", "recorder", recording, "record", open);
    const requests = await app.quiet("alice", first.sessionId);
    expect(requests.map((r: { status: string }) => r.status)).toContain("failed");
    expect(runs.get("draft")).toBe(1);

    const retry = await app.act("alice", "recorder", recording, "record", open);
    expect(retry).toEqual({ sessionId: first.sessionId, adopted: true });
    await app.quiet("alice", retry.sessionId);
    expect(runs.get("draft")).toBe(2);
    expect(runs.get("drafted-judge")).toBe(1);
  });

  it("refuses an answer that isn't one of the milestone's verdicts, and lets the person pass the cap", async () => {
    const app = await boot(2);
    const { sessionId } = await app.act("alice", "recorder", await app.session("alice", "recorder"), "record", open);
    const stop = await app.stopOf("alice", sessionId);
    expect(runs.get("review")).toBe(2);
    await expect(app.answer("alice", stop!, "merged")).rejects.toThrow(/answer: 4/);
    // "pushed" past the cap: one more review, then asked again.
    await app.answer("alice", stop!, "pushed");
    const again = await app.stopOf("alice", sessionId);
    expect(runs.get("review")).toBe(3);
    expect(again?.suspensionId).not.toBe(stop!.suspensionId);
  });

  it("hands a delivered message to the event turn through the entry the app builds", async () => {
    let built: unknown;
    const app = await bootApp([reviewLoop(1)], {
      onMessageReceived: (eventTurn) => {
        built = eventTurn;
        return eventTurn;
      },
    });
    apps.push(app);
    const flow = app.runtime.registry.get("workstream") as unknown as { internal: { actions: Record<string, { block: unknown }> } };
    expect(built).toBeDefined();
    expect(flow.internal.actions.onMessageReceived?.block).toBe(built);
  });

  it("offers only a milestone's answers at the cap, and ends not done on stop, with the person's note", async () => {
    const app = await bootApp([cappedReview()]);
    apps.push(app);
    const { sessionId } = await app.act("alice", "recorder", await app.session("alice", "recorder"), "record", { ...open, workstream: "capped-review" });
    const stop = await app.stopOf("alice", sessionId);
    expect(told).toEqual([{ hook: "question", milestone: "reviewed", answers: ["pushed", "stop"], cap: { to: "reviewed", maxRounds: 1 } }]);
    // "clean" is a verdict, but not one this milestone offers the person.
    await expect(app.answer("alice", stop!, "clean")).rejects.toThrow(/answer: 4/);
    await app.answerWith("alice", stop!, { verdict: "stop", note: "Reviews keep disagreeing; I'll take it from here." });
    await app.quiet("alice", sessionId);
    expect(told.at(-1)).toMatchObject({ hook: "answer", verdict: "stop", note: "Reviews keep disagreeing; I'll take it from here." });
    const [entry] = await app.entries("bob");
    expect(entry).toMatchObject({ status: "ended", endedBecause: "Reviews keep disagreeing; I'll take it from here.", question: null });
  });

  it("takes its question out of the Inbox when it ends while it asks", async () => {
    const app = await boot(1);
    const { sessionId } = await app.act("alice", "recorder", await app.session("alice", "recorder"), "record", open);
    expect(await app.stopOf("alice", sessionId)).toBeDefined();
    await app.act("alice", "workstream", sessionId, "end", { reason: "its task was cancelled" });
    await app.quiet("alice", sessionId);
    expect(await app.stopOf("alice", sessionId)).toBeUndefined();
    expect((await app.entries("bob"))[0]).toMatchObject({ status: "ended", endedBecause: "its task was cancelled", question: null });
  });
});
