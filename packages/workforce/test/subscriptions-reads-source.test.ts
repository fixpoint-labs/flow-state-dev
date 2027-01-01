// FIX-3483.
/**
 * A subscription whose session reads the source itself (`readsSource`), as a pull request's work
 * item does: an event tells it to look, and nothing else.
 *
 * Why these matter: its words reach nobody, so paying a model to read them protects nobody. One
 * look reads everything a poll found, and one message per event would spend the hour's limit on a
 * busy push and lose the failure after it. Listed as a routine, someone would delete it and be left
 * with a record that looks right and isn't. Counted as handling the event, it would silence the
 * coordinator who picks up what nobody handled.
 */
import { mockGenerator } from "@flow-state-dev/testing";
import { utility } from "@flow-state-dev/core";
import type { EvaluationModel } from "@flow-state-dev/core/types";
import type { PullRequestFollower } from "@flow-state-dev/core/harness";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { subscribe, subscriptionResources } from "../src/subscriptions";
import { installationPolling, pollingOn } from "../src/subscriptions/poll";
import type { WorkerInstallation } from "../src/workers/installation";
import { unheard, type Routed } from "../src/service-flows/service-flow";
import { bootSubscriptionsHost, event, github, pollTimeline, type SubscriptionsHost, type SubscriptionsHostOptions } from "./subscriptions-harness";

const PR = "github:acme/api#412";
const T0 = Date.parse("2026-11-09T10:00:00Z");
const MINUTE = 60_000;

let now = T0;
beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  now = T0;
  vi.setSystemTime(now);
  pollTimeline.events = [];
  pollTimeline.calls = [];
  pollTimeline.incomplete = false;
  pollTimeline.overlapMs = 0;
  pollTimeline.failWith = undefined;
});
afterEach(() => vi.useRealTimers());

/** `[follow-pr:412]` follows it as a session that reads GitHub itself. */
const lookingFollower = (installation: WorkerInstallation): PullRequestFollower =>
  Object.assign(
    async (ctx: Parameters<PullRequestFollower>[0], pr: Parameters<PullRequestFollower>[1]) => {
      const polling = pollingOn(installation);
      const outcome = await subscribe(
        ctx,
        [github],
        { provider: "github", thread: `github:${pr.owner}/${pr.name}#${pr.number}`, interest: "Look again." },
        undefined,
        { hearsClose: true, readsSource: true, ...(polling === undefined ? {} : { polling }) }
      );
      if ("refused" in outcome) throw new Error(outcome.refused);
    },
    { resources: { ...subscriptionResources, ...installationPolling(installation).resources } }
  );

async function withHost(options: SubscriptionsHostOptions, run: (host: SubscriptionsHost) => Promise<void>) {
  const host = bootSubscriptionsHost({ follower: lookingFollower, ...options });
  try {
    await run(host);
  } finally {
    await host.dispose();
  }
}

/** A session of alice's that follows #412 and reads it itself. */
async function looking(host: SubscriptionsHost): Promise<string> {
  const session = await host.follower("alice");
  await host.act("alice", session, "respond", { message: "[follow-pr:412]" }, "follower");
  return session;
}

/** Alice's subscription for `session`. */
const subscriptionOf = async (host: SubscriptionsHost, session: string) => (await host.subscriptionRows("alice")).find((s) => s.sessionId === session)!;

/** A check that counts what it is asked. */
function countedCheck() {
  const asked: string[] = [];
  const model = {
    specificationVersion: "v4",
    provider: "mock.evaluation",
    modelId: "judge",
    supportedQuestionTypes: ["boolean"],
    async doEvaluate(call: { state: unknown; questions: Record<string, unknown> }) {
      asked.push(JSON.stringify(call.state));
      return { answers: Object.fromEntries(Object.keys(call.questions).map((id) => [id, { type: "boolean", probability: 0.02 }])), usage: { inputTokens: 1, outputTokens: 1 }, warnings: [] };
    }
  };
  return { asked, outsideText: utility.outsideTextCheck({ model: model as unknown as EvaluationModel }) };
}

/** Beat the clock a minute at a time. */
async function run(host: SubscriptionsHost, minutes: number) {
  for (let i = 0; i < minutes; i += 1) {
    now += MINUTE;
    vi.setSystemTime(now);
    await host.tick();
  }
}

/** What happened on the pull request at `at`. */
const happened = (at: number, fields: Parameters<typeof event>[0] = {}) => event({ at, received: at, ...fields });
const closed = (at: number) => happened(at, { kind: "pull_request", object: { id: "pr-412", version: at }, title: "PR #412 merged", closes: true, outcome: "merged" });

describe("a subscription that reads the source itself", () => {
  it("hears any sender, its own user and a stranger too", () =>
    withHost({}, async (host) => {
      const session = await looking(host);
      await host.route(event({ sender: { id: "alice-gh", name: "Alice", role: "member" } }));
      await host.route(event({ sender: { id: "drive-by", name: "Drive By", role: "outsider" } }));
      expect(await host.heard(session)).toHaveLength(2);
    }));

  describe("no model reads its events", () => {
    it("when it alone hears a webhook's event, its close included; still when anyone else hears it", () => {
      const { asked, outsideText } = countedCheck();
      return withHost({ outsideText }, async (host) => {
        const session = await looking(host);
        await host.route(event());
        expect(await host.heard(session)).toHaveLength(1);
        expect(asked).toHaveLength(0);
        const other = await host.follower("bob");
        await host.subscribe("bob", other, { thread: PR });
        await host.route(event());
        expect(asked).toHaveLength(1);
        await host.unsubscribe("bob", other, (await host.subscriptionRows("bob"))[0]!.id);
        await host.route(closed(now));
        expect(await host.heard(session)).toHaveLength(3);
        expect(asked).toHaveLength(1);
      });
    });

    it("when it alone hears a poll's event; still when another session of the same user hears it", () => {
      const { asked, outsideText } = countedCheck();
      return withHost({ outsideText, poll: {} }, async (host) => {
        const session = await looking(host);
        pollTimeline.events.push(happened(T0 + 30_000));
        await run(host, 5);
        expect(await host.heard(session)).toHaveLength(1);
        expect(asked).toHaveLength(0);
        // Past the poll that finds the first one taken, so the new session's first event is its own.
        await run(host, 5);
        await host.subscribe("alice", await host.follower("alice"), { thread: PR });
        pollTimeline.events.push(happened(now + 30_000));
        await run(host, 5);
        expect(asked).toHaveLength(1);
      });
    });
  });

  describe("a poll", () => {
    it("wakes it once however much it found, spends one of the hour's messages, and never sends the rest later", () =>
      withHost({ poll: {}, service: { capPerHour: 2 } }, async (host) => {
        const session = await looking(host);
        const other = await host.follower("alice");
        await host.subscribe("alice", other, { thread: PR });
        for (let i = 0; i < 6; i += 1) pollTimeline.events.push(happened(T0 + 30_000 + i * 1_000, { kind: "check" }));
        await run(host, 5);
        expect(await host.heard(session)).toHaveLength(1);
        // The other session on the same poll hears each event, up to the limit.
        expect(await host.heard(other)).toHaveLength(2);
        await run(host, 10);
        expect(await host.heard(session)).toHaveLength(1);
        // The failure after the busy push still gets through.
        pollTimeline.events.push(happened(now + 30_000, { kind: "check", title: "the late failure" }));
        await run(host, 5);
        expect(await host.heard(session)).toHaveLength(2);
      }));

    it("still sends the close after the event that woke it, and ends it", () =>
      withHost({ poll: {} }, async (host) => {
        const session = await looking(host);
        pollTimeline.events.push(happened(T0 + 30_000), happened(T0 + 31_000), closed(T0 + 32_000));
        // The close waits for the poll that finds the event before it taken, and the end for the one that finds the close taken, as for every follow.
        await run(host, 15);
        const heard = await host.heard(session);
        expect(heard).toHaveLength(2);
        expect(heard[1]).toContain("merged");
        expect(await subscriptionOf(host, session)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
      }));
  });

  // Its session stops it as soon as it has read that the source closed. The poll still owes that
  // close then, so it finds it again a minute later, after a reopen has started the follow again.
  it("stopped by its session and started again before the poll is done with the close, isn't ended by that close, and still is by the next", () =>
    withHost({ poll: {} }, async (host) => {
      const session = await looking(host);
      pollTimeline.events.push(closed(T0 + 30_000));
      for (let i = 0; i < 10 && (await host.heard(session)).length === 0; i += 1) await run(host, 1);
      expect(await subscriptionOf(host, session)).toMatchObject({ enabled: true });
      await host.unsubscribe("alice", session, (await subscriptionOf(host, session)).id);
      await host.act("alice", session, "respond", { message: "[follow-pr:412]" }, "follower");
      await run(host, 11);
      expect(await subscriptionOf(host, session)).toMatchObject({ enabled: true });
      expect(await host.heard(session)).toHaveLength(1);

      pollTimeline.events.push(happened(now + 30_000, { kind: "check" }));
      await run(host, 11);
      expect(await host.heard(session)).toHaveLength(2);
      pollTimeline.events.push(closed(now + 30_000));
      await run(host, 15);
      expect(await subscriptionOf(host, session)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
    }));

  // The thread can close between its session's read and its subscription's write, so the close is older than the follow.
  it("ends on a close from just before it started, when the first try to send that close failed", () =>
    withHost({ poll: {} }, async (host) => {
      pollTimeline.events.push(closed(T0 + 30_000));
      now += MINUTE;
      vi.setSystemTime(now);
      const session = await looking(host);
      pollTimeline.overlapMs = 10 * MINUTE;
      const failed = await host.failFirstTake();
      await run(host, 20);
      expect(failed.failed()).toBe(1);
      expect(await subscriptionOf(host, session)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
    }));

  // The request the poll sent can fail before its session takes it. Whatever that one message stood for is still owed a look.
  it("is woken again when what woke it was never taken, though newer versions of the same thing came with it", () =>
    withHost({ poll: {} }, async (host) => {
      const session = await looking(host);
      const run1 = (version: number) => happened(T0 + 30_000 + version * 1_000, { kind: "check", object: { id: "check-1", version } });
      pollTimeline.events.push(run1(1), run1(2));
      const failed = await host.failFirstTake();
      await run(host, 5);
      expect([failed.failed(), (await host.heard(session)).length]).toEqual([1, 0]);
      await run(host, 5);
      expect(await host.heard(session)).toHaveLength(1);
      await run(host, 10);
      expect(await host.heard(session)).toHaveLength(1);
    }));

  it("isn't one of the user's routines: not listed, and neither paused nor deleted as one", () =>
    withHost({}, async (host) => {
      const session = await looking(host);
      const ordinary = await host.follower("alice");
      const listed = (await host.subscribe("alice", ordinary, { thread: PR })) as { id: string };
      const { id } = await subscriptionOf(host, session);
      const routines = (await host.act("alice", session, "listRoutines", {}, "follower")).output;
      expect(JSON.stringify(routines)).toContain(listed.id);
      expect(JSON.stringify(routines)).not.toContain(id);
      for (const [verb, input] of [["pauseRoutine", { id: `event:${id}`, paused: true }], ["deleteRoutine", { id: `event:${id}` }]] as const) {
        expect((await host.act("alice", session, verb, input, "follower")).output).toMatchObject({ ok: false, error: expect.stringContaining("no_routine") });
      }
      expect(await subscriptionOf(host, session)).toMatchObject({ enabled: true });
    }));

  describe("handles nothing, so a coordinator still gets what nobody handled", () => {
    const coordinator: SubscriptionsHostOptions = {
      standard: [{ id: "watch.repo", declared: { flow: "coordinator", delegates: ["eng.tasker"], inferredWork: "off", description: "Watches the repo." }, body: "Triage.", skills: [] }],
      judgment: mockGenerator({ script: [{ when: () => true, then: { text: "Done." } }] })
    };
    const watching = async (host: SubscriptionsHost, thread: string) => {
      const session = await host.conversation("alice", "watch.repo");
      expect(await host.subscribe("alice", session, { thread, unmatched: true }, undefined, "coordinator")).toHaveProperty("id");
    };
    const forwards = async (host: SubscriptionsHost) => (await host.serviceRows("alice")).filter((message) => message.forward !== undefined);

    it("a webhook's event, and a close it hears", () =>
      withHost({ ...coordinator, service: { forwards: { kinds: ["review", "pull_request"] } } }, async (host) => {
        const session = await looking(host);
        await watching(host, "github:acme/api");
        const routed = (await host.route(event())).output as Routed;
        expect(unheard(routed)).toBe(true);
        expect(await host.heard(session)).toHaveLength(1);
        expect(await forwards(host)).toHaveLength(1);
        await host.route(closed(now));
        expect(await forwards(host)).toHaveLength(2);
      }));

    it("a poll's event", () =>
      withHost({ ...coordinator, poll: {}, service: { forwards: { kinds: ["review"] } } }, async (host) => {
        await looking(host);
        await watching(host, PR);
        pollTimeline.events.push(happened(T0 + 30_000));
        await run(host, 5);
        expect(await forwards(host)).toHaveLength(1);
      }));
  });
});
