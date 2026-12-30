// FIX-2784; FIX-2535 D3.
/**
 * A pull request a coding session follows (`followPullRequest`) reaches that
 * session when it closes, on push and on poll, whatever the follow's kinds and
 * screens, and then the follow ends.
 *
 * Why it matters: a task that opened a PR waits on it until it merges or
 * closes, and only a message delivered to its session wakes it. The follow
 * hears `review`, `comment` and `check`; a merge is a `pull_request` event, and
 * whoever merges is usually the subscriber, whose own actions the `own`
 * screen drops. Without this, a merged PR's task stays open until someone
 * types in its session. A routine's close is unchanged: its kinds and screens
 * still decide it.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { unheard, type Routed } from "../src/service-flows/service-flow";
import { bootSubscriptionsHost, event, pollTimeline, type SubscriptionsHost } from "./subscriptions-harness";
import { ORG } from "./conversation-board-harness";
import { SUBSCRIPTIONS_PATTERN } from "../src/subscriptions/keys";

const PR = "github:acme/api#412";
const T0 = Date.parse("2026-11-09T10:00:00Z");
const MINUTE = 60_000;

/** Alice merges #412 herself: the `own` screen would drop it for her subscription. */
const merged = (fields: Parameters<typeof event>[0] = {}) =>
  event({ kind: "pull_request", title: "Pull request #412 merged", text: "", closes: true, sender: { id: "alice-gh", name: "Alice", role: "member" }, ...fields });

async function following(host: SubscriptionsHost) {
  const session = await host.follower("alice");
  const ran = await host.act("alice", session, "respond", { message: "opened it [follow-pr:412]" }, "follower");
  expect((ran as { error?: unknown }).error).toBeUndefined();
  const subscriptions = await host.subscriptionRows("alice");
  expect(subscriptions.map((r) => ({ thread: r.thread, kinds: r.kinds, hearsClose: r.hearsClose }))).toEqual([
    { thread: PR, kinds: ["review", "comment", "check"], hearsClose: true }
  ]);
  return session;
}

describe("a followed pull request's close, on push", () => {
  it("reaches the session that follows it, though its own subscriber merged it, then ends the follow", async () => {
    const host = bootSubscriptionsHost();
    try {
      const session = await following(host);
      await host.route(merged());
      const heard = await host.heard(session);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain("merged");
      expect((await host.subscriptionRows("alice")).map((r) => [r.enabled, r.endedReason])).toEqual([[false, "thread_closed"]]);
    } finally {
      await host.dispose();
    }
  });

  it("counts the close as heard: a coordinator following the repo for what nobody heard isn't sent it too", async () => {
    // The app forwards pull_request events, so a close nobody heard would reach the coordinator as inferred work.
    const host = bootSubscriptionsHost({ service: { forwards: { kinds: ["pull_request"] } } });
    try {
      const session = await following(host);
      const coordinator = await host.conversation("alice", "lead");
      expect(await host.subscribe("alice", coordinator, { thread: "github:acme/api", unmatched: true, interest: "what nobody picked up" }, undefined, "coordinator")).toHaveProperty("id");
      const routed = await host.route(merged({ sender: { id: "octocat", name: "The Octocat", role: "member" } }));
      expect(routed.output).not.toHaveProperty("unmatched");
      // The exported helper answers as routing does.
      expect(unheard(routed.output as Routed)).toBe(false);
      expect(await host.heard(session)).toHaveLength(1);
      expect((await host.serviceRows("alice")).filter((message) => message.forward !== undefined)).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  it("still reaches the session after it saves its own routine on the PR it follows", async () => {
    // The routine lands on the follow's subscription (one per session and thread): the close must stay heard.
    const host = bootSubscriptionsHost();
    try {
      const session = await following(host);
      expect(await host.subscribe("alice", session, { thread: PR, kinds: ["review"] })).toHaveProperty("id");
      expect((await host.subscriptionRows("alice")).map((r) => [r.kinds, r.hearsClose])).toEqual([[["review"], true]]);
      await host.route(merged());
      const heard = await host.heard(session);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain("merged");
    } finally {
      await host.dispose();
    }
  });

  it("keeps the run's task on the follow after its session saves a routine on the PR, so the task's failure still ends it", async () => {
    const host = bootSubscriptionsHost();
    try {
      const session = await host.follower("alice");
      const ran = await host.act("alice", session, "respond", { message: "opened it [follow-pr:412] [run-task:task-7]" }, "follower");
      expect((ran as { error?: unknown }).error).toBeUndefined();
      expect((await host.subscriptionRows("alice")).map((r) => r.taskId)).toEqual(["task-7"]);
      // The session's state names no task, so the routine's own write carries none.
      expect(await host.subscribe("alice", session, { thread: PR, kinds: ["review"] })).toHaveProperty("id");
      expect((await host.subscriptionRows("alice")).map((r) => [r.hearsClose, r.taskId])).toEqual([[true, "task-7"]]);
    } finally {
      await host.dispose();
    }
  });

  it("leaves a routine on the same PR as signed: its own merge ends it unheard", async () => {
    const host = bootSubscriptionsHost();
    try {
      const routine = await host.follower("alice");
      await host.subscribe("alice", routine, { thread: PR, kinds: ["review"] });
      await host.route(merged());
      expect(await host.heard(routine)).toEqual([]);
      expect((await host.subscriptionRows("alice")).map((r) => [r.enabled, r.endedReason])).toEqual([[false, "thread_closed"]]);
    } finally {
      await host.dispose();
    }
  });
});

describe("a followed pull request's close, on poll", () => {
  let now = T0;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    now = T0;
    vi.setSystemTime(now);
    pollTimeline.events = [];
    pollTimeline.calls = [];
    pollTimeline.incomplete = false;
    pollTimeline.overlapMs = 0;
  });
  afterEach(() => vi.useRealTimers());

  it("reaches the session that follows it, then ends the follow", async () => {
    const host = bootSubscriptionsHost({ poll: {} });
    try {
      const session = await following(host);
      expect(await host.pollSchedules("alice")).toHaveLength(1);
      pollTimeline.events.push(merged({ at: T0 + 30_000, received: T0 + 30_000 }));
      for (let i = 0; i < 10; i += 1) {
        now += MINUTE;
        vi.setSystemTime(now);
        await host.tick();
      }
      const heard = await host.heard(session);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain("merged");
      expect((await host.subscriptionRows("alice")).map((r) => [r.enabled, r.endedReason])).toEqual([[false, "thread_closed"]]);
    } finally {
      await host.dispose();
    }
  });

  it("still sends the close when a comment before it can't be delivered and is given up", async () => {
    const host = bootSubscriptionsHost({ poll: {} });
    try {
      const session = await following(host);
      pollTimeline.events.push(
        event({ kind: "comment", text: "before the merge", object: { id: "comment-7", version: 1 }, at: T0 + 20_000, received: T0 + 20_000 }),
        merged({ object: { id: "pr-412-closed", version: 1 }, at: T0 + 40_000, received: T0 + 40_000 })
      );
      // Only the comment's sends are lost, every time: it is given up after three polls.
      const lost = await host.loseDispatches("onMessageReceived", (record) => { return JSON.stringify(record).includes("comment-7"); });
      for (let i = 0; i < 30; i += 1) {
        now += MINUTE;
        vi.setSystemTime(now);
        await host.tick();
      }
      lost.restore();
      expect(lost.lost()).toBeGreaterThan(0);
      const heard = await host.heard(session);
      expect(heard.filter((text) => text.includes("merged") && !text.includes("given up"))).toHaveLength(1);
      expect((await host.subscriptionRows("alice")).map((r) => [r.enabled, r.endedReason])).toEqual([[false, "thread_closed"]]);
    } finally {
      await host.dispose();
    }
  });
});

// FIX-3008.
describe("a followed pull request, followed again by a follow-up task in the same session", () => {
  /** The follow's row, ended as its task's cancel ends it (`endTaskSubscriptions`). */
  async function endAsCancelled(host: SubscriptionsHost) {
    const [subscription] = await host.subscriptionRows("alice");
    const runtime = await host.state.getRuntime();
    await runtime.stores.resourceState.set(
      "user",
      `alice:~org:${ORG}`,
      `${SUBSCRIPTIONS_PATTERN.replace("*", "")}${subscription!.id}`,
      { ...subscription, enabled: false, endedReason: "task_cancelled", endedAt: Date.now() } as never,
      "any"
    );
  }
  const follow = (host: SubscriptionsHost, session: string, task: string) =>
    host.act("alice", session, "respond", { message: `opened it [follow-pr:412] [run-task:${task}]` }, "follower") as Promise<{ error?: unknown }>;

  it("names the pull request its close is, and the close it is sent carries it", async () => {
    const host = bootSubscriptionsHost();
    try {
      const session = await host.follower("alice");
      expect((await follow(host, session, "t-root")).error).toBeUndefined();
      expect((await host.subscriptionRows("alice")).map((r) => r.closes)).toEqual([{ event: "pull-request", key: "github.com/acme/api/412" }]);
      await host.route(merged());
      expect((await host.serviceRows("alice")).map((m) => m.closes)).toEqual([{ event: "pull-request", key: "github.com/acme/api/412" }]);
    } finally {
      await host.dispose();
    }
  });

  it("rebinds the follow the root's cancel ended to the follow-up, and the merge then reaches the session", async () => {
    const host = bootSubscriptionsHost();
    try {
      const session = await host.follower("alice");
      expect((await follow(host, session, "t-root")).error).toBeUndefined();
      await endAsCancelled(host);
      expect((await follow(host, session, "t-more")).error).toBeUndefined();
      // Twice is the same one subscription: one per session and thread.
      expect((await follow(host, session, "t-more")).error).toBeUndefined();
      expect((await host.subscriptionRows("alice")).map((r) => [r.enabled, r.taskId, r.hearsClose, r.closes?.key])).toEqual([
        [true, "t-more", true, "github.com/acme/api/412"]
      ]);
      await host.route(merged());
      const heard = await host.heard(session);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain("merged");
    } finally {
      await host.dispose();
    }
  });

  it("doesn't follow it again once its close was heard", async () => {
    const host = bootSubscriptionsHost();
    try {
      const session = await host.follower("alice");
      expect((await follow(host, session, "t-root")).error).toBeUndefined();
      await host.route(merged());
      // A follow-up's follow is no error, and leaves the ended follow ended.
      expect((await follow(host, session, "t-more")).error).toBeUndefined();
      expect((await host.subscriptionRows("alice")).map((r) => [r.enabled, r.endedReason, r.taskId])).toEqual([[false, "thread_closed", "t-root"]]);
    } finally {
      await host.dispose();
    }
  });
});

// FIX-2990.
/**
 * A pull request followed by a task that failed is still heard closing, through
 * the same subscription, poll or webhook: the follow hears only its close once
 * its task fails, so a pull request merged after its task failed is kept by the
 * session (its record) instead of reading open for good. The close runs no turn:
 * it must not wake a task that ended.
 *
 * Red before this: a failed task's follow ended with it, and its merge reached nobody.
 */
describe("a followed pull request whose task failed", () => {
  async function failedFollow(host: SubscriptionsHost) {
    const conv = await host.conversation("alice", "lead");
    const filed = await host.act("alice", conv, "createTask_tasks", { goal: "open the PR [follow-pr:412] [fail]", assignee: "eng.follower" });
    expect(filed.error).toBeUndefined();
    await host.settled();
    const [follow] = await host.subscriptionRows("alice");
    return follow!;
  }

  it("keeps the follow, hearing only its close, and names no task", async () => {
    const host = bootSubscriptionsHost({ keepsCloses: true });
    try {
      const follow = await failedFollow(host);
      expect([follow.enabled, follow.kinds, follow.taskId, follow.hearsClose, follow.closes?.key]).toEqual([true, [], undefined, true, "github.com/acme/api/412"]);
      await host.route(event({ text: "a review nobody will act on" }));
      expect(await host.serviceRows("alice")).toEqual([]);
    } finally {
      await host.dispose();
    }
  });

  // The run named the task, the session's state doesn't: a routine the session writes afterwards names none.
  it("stays narrowed when its session writes a routine on the same pull request afterwards", async () => {
    const host = bootSubscriptionsHost({ keepsCloses: true });
    try {
      const session = await host.follower("alice");
      const ran = await host.act("alice", session, "respond", { message: "opened it [follow-pr:412] [run-task:t-failed]" }, "follower");
      expect((ran as { error?: unknown }).error).toBeUndefined();
      const [followed] = await host.subscriptionRows("alice");
      // As the task's failure narrows it (`endTaskSubscriptions`).
      const { taskId: _task, ...rest } = followed!;
      const runtime = await host.state.getRuntime();
      await runtime.stores.resourceState.set("user", `alice:~org:${ORG}`, `${SUBSCRIPTIONS_PATTERN.replace("*", "")}${followed!.id}`, { ...rest, kinds: [] } as never, "any");
      expect(await host.subscribe("alice", session, { thread: PR, kinds: ["review"] })).toHaveProperty("id");
      const [rewritten] = await host.subscriptionRows("alice");
      expect([rewritten!.enabled, rewritten!.kinds, rewritten!.hearsClose]).toEqual([true, [], true]);
    } finally {
      await host.dispose();
    }
  });

  it("takes back what a live task in the same session asks for, so that task hears its reviews", async () => {
    const host = bootSubscriptionsHost({ keepsCloses: true });
    try {
      // The session now works a live task, `t-live` (as a board's hand-over names it); the follow was the failed task's.
      const session = await host.follower("alice");
      const runtime = await host.state.getRuntime();
      const record = (await runtime.stores.session.get(session))!;
      await runtime.stores.session.set(session, { ...record, state: { ...record.state, taskId: "t-live" }, version: record.version + 1 }, "any");
      const ran = await host.act("alice", session, "respond", { message: "opened it [follow-pr:412] [run-task:t-failed]" }, "follower");
      expect((ran as { error?: unknown }).error).toBeUndefined();
      const [followed] = await host.subscriptionRows("alice");
      // As the failed task's end narrows it (`endTaskSubscriptions`).
      const { taskId: _task, ...rest } = followed!;
      await runtime.stores.resourceState.set("user", `alice:~org:${ORG}`, `${SUBSCRIPTIONS_PATTERN.replace("*", "")}${followed!.id}`, { ...rest, kinds: [] } as never, "any");
      expect(await host.subscribe("alice", session, { thread: PR, kinds: ["review"] })).toHaveProperty("id");
      const [rewritten] = await host.subscriptionRows("alice");
      expect([rewritten!.kinds, rewritten!.taskId, rewritten!.hearsClose]).toEqual([["review"], "t-live", true]);
    } finally {
      await host.dispose();
    }
  });

  it("hands its merge to the session to keep, runs no turn, then ends the follow", async () => {
    const host = bootSubscriptionsHost({ keepsCloses: true });
    try {
      const follow = await failedFollow(host);
      await host.route(merged({ outcome: "merged" }));
      await host.settled();
      expect(host.closesKept).toEqual([{ sessionId: follow.sessionId, closes: { event: "pull-request", key: "github.com/acme/api/412", outcome: "merged" } }]);
      expect(host.messageTurns).toEqual([]);
      expect((await host.serviceRows("alice")).map((m) => m.status)).toEqual(["delivered"]);
      expect((await host.subscriptionRows("alice")).map((r) => [r.enabled, r.endedReason])).toEqual([[false, "thread_closed"]]);
    } finally {
      await host.dispose();
    }
  });

  it("is heard on poll too: the one poll keeps asking about the pull request until it closes", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let now = T0;
    vi.setSystemTime(now);
    pollTimeline.events = [];
    pollTimeline.calls = [];
    pollTimeline.incomplete = false;
    pollTimeline.overlapMs = 0;
    const host = bootSubscriptionsHost({ poll: {}, keepsCloses: true });
    try {
      const follow = await failedFollow(host);
      expect(await host.pollSchedules("alice")).toHaveLength(1);
      pollTimeline.events.push(merged({ at: T0 + 30_000, received: T0 + 30_000 }));
      for (let i = 0; i < 10; i += 1) {
        now += MINUTE;
        vi.setSystemTime(now);
        await host.tick();
      }
      await host.settled();
      expect(host.closesKept.map((k) => [k.sessionId, k.closes.key])).toEqual([[follow.sessionId, "github.com/acme/api/412"]]);
      expect(host.messageTurns).toEqual([]);
    } finally {
      await host.dispose();
      vi.useRealTimers();
    }
  });

  // FIX-2788's race: the follow commits after its task's sweep, so the subscribe narrows it itself.
  it("narrows a follow that commits after its task was cancelled, and still polls its pull request", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    let now = T0;
    vi.setSystemTime(now);
    pollTimeline.events = [];
    pollTimeline.calls = [];
    pollTimeline.incomplete = false;
    pollTimeline.overlapMs = 0;
    const host = bootSubscriptionsHost({ poll: {}, keepsCloses: true });
    try {
      const session = await host.follower("alice");
      const runtime = await host.state.getRuntime();
      await runtime.stores.resourceState.set("user", `alice:~org:${ORG}`, `workforce/subscription-task-endings/t-gone`, { ending: "cancelled", at: Date.now() } as never, "any");
      const ran = (await host.act("alice", session, "respond", { message: "opened it [follow-pr:412] [run-task:t-gone]" }, "follower")) as { error?: unknown };
      expect(ran.error).toBeUndefined();
      expect((await host.subscriptionRows("alice")).map((r) => [r.enabled, r.kinds, r.taskId])).toEqual([[true, [], undefined]]);
      expect(await host.pollSchedules("alice")).toHaveLength(1);
      pollTimeline.events.push(merged({ at: T0 + 30_000, received: T0 + 30_000 }));
      for (let i = 0; i < 10; i += 1) {
        now += MINUTE;
        vi.setSystemTime(now);
        await host.tick();
      }
      await host.settled();
      expect(host.closesKept.map((k) => [k.sessionId, k.closes.key])).toEqual([[session, "github.com/acme/api/412"]]);
    } finally {
      await host.dispose();
      vi.useRealTimers();
    }
  });

  it("lands the close and ends the follow when the session can't keep it", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const host = bootSubscriptionsHost({ keepsCloses: "throws" });
    try {
      await failedFollow(host);
      await host.route(merged());
      await host.settled();
      expect(warn).toHaveBeenCalledWith("[workforce] a heard close couldn't be kept", expect.anything());
      expect((await host.serviceRows("alice")).map((m) => m.status)).toEqual(["delivered"]);
      expect(host.messageTurns).toEqual([]);
    } finally {
      warn.mockRestore();
      await host.dispose();
    }
  });

  it("still runs a turn for the close when its task completed: only a failed or cancelled task's follow is narrowed", async () => {
    const host = bootSubscriptionsHost({ keepsCloses: true, trusts: () => true });
    try {
      const conv = await host.conversation("alice", "lead");
      const filed = await host.act("alice", conv, "createTask_tasks", { goal: "open the PR [follow-pr:412]", assignee: "eng.follower" });
      expect(filed.error).toBeUndefined();
      await host.settled();
      const [follow] = await host.subscriptionRows("alice");
      expect([follow!.enabled, follow!.kinds]).toEqual([true, ["review", "comment", "check"]]);
      await host.route(merged());
      await host.settled();
      expect(host.closesKept.map((k) => k.sessionId)).toEqual([follow!.sessionId]);
      expect(host.messageTurns).toEqual([follow!.sessionId]);
    } finally {
      await host.dispose();
    }
  });

  it("still runs a turn for the close of a session's pull request when no task of it has ended, and keeps it first", async () => {
    const host = bootSubscriptionsHost({ keepsCloses: true, trusts: () => true });
    try {
      const session = await following(host);
      await host.route(merged());
      await host.settled();
      expect(host.closesKept.map((k) => k.sessionId)).toEqual([session]);
      expect(host.messageTurns).toEqual([session]);
    } finally {
      await host.dispose();
    }
  });
});
