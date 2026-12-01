// FIX-2901.
/**
 * When a waiting task's pull request was last checked: the poll stamps its own
 * record each time the provider answers it, the `routines` view joins that time
 * and the follow's task onto its event routines, and one line words it.
 *
 * Why these matter: a pull request waiting days on a review is normal, and one
 * waiting days because nothing checks it is a bug the user can't see. So the
 * time must move on every answer, changed or not (an unchanged answer is the
 * usual one), must not move when the fetch fails (that is the stopped-poller
 * case), and the line must never read as watched when nothing watches.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@flow-state-dev/client";
import { ORG } from "./conversation-board-harness";
import { bootSubscriptionsHost, event, pollTimeline, type SubscriptionsHost } from "./subscriptions-harness";
import { routinesView } from "../src/routines/routines-view-ref";
import { followsOfTask, pullRequestCheck } from "../src/routines/pull-request-check";
import type { ViewedRoutine } from "../src/routines/listed-routine";
import { SUBSCRIPTION_POLLS_PATTERN } from "../src/subscriptions/keys";

const PR = "github:acme/api#412";
const TASK = "task-412";
const T0 = Date.parse("2026-11-09T10:00:00Z");
const MINUTE = 60_000;

let now = T0;
const setNow = (at: number) => {
  now = at;
  vi.setSystemTime(at);
};

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  setNow(T0);
  pollTimeline.events = [];
  pollTimeline.calls = [];
  pollTimeline.incomplete = false;
  pollTimeline.overlapMs = 0;
  pollTimeline.failWith = undefined;
});
afterEach(() => vi.useRealTimers());

function clientOf(h: SubscriptionsHost, userId: string) {
  return createClient({
    userId,
    fetcher: async (input: RequestInfo | URL, init?: RequestInit) => {
      const request = new Request(new URL(String(input instanceof Request ? input.url : input), "http://localhost"), init);
      request.headers.set("x-user", userId);
      request.headers.set("x-org", ORG);
      const path = new URL(request.url).pathname.replace(/^\/api\/flows\//, "").split("/").map(decodeURIComponent);
      const router = await h.router();
      return request.method === "GET" ? router.GET(request, { params: { path } }) : router.POST(request, { params: { path } });
    }
  });
}

async function run(host: SubscriptionsHost, minutes: number) {
  for (let i = 0; i < minutes; i += 1) {
    setNow(now + MINUTE);
    await host.tick();
  }
}

/** A coding run that opened PR #412 for task {@link TASK}, as harness-manager hands the follower a run's task. */
async function followFor(host: SubscriptionsHost, user = "alice") {
  const session = await host.follower(user);
  await host.act(user, session, "respond", { message: `opened it [follow-pr:412][run-task:${TASK}]` }, "follower");
  return session;
}

const followsOf = async (host: SubscriptionsHost, user = "alice") => followsOfTask((await clientOf(host, user).view(routinesView, {})).value.routines as ViewedRoutine[], TASK);

describe("the poll stamps when it was last answered", () => {
  it("moves on every answer, unchanged ones too, at the fire's own time; the view carries it with the task and the cadence", async () => {
    const host = bootSubscriptionsHost({ poll: {} });
    try {
      await followFor(host);
      await run(host, 5);
      const first = (await host.pollSchedules("alice"))[0]!.input.checkedAt as number;
      expect(first).toBeGreaterThan(T0);
      await run(host, 5);
      // Nothing happened on the PR: the second answer was unchanged, and still a check.
      expect(pollTimeline.calls.length).toBe(2);
      const second = (await host.pollSchedules("alice"))[0]!.input.checkedAt as number;
      expect(second - first).toBe(5 * MINUTE);
      const follows = await followsOf(host);
      expect(follows).toHaveLength(1);
      expect(follows[0]!.follow).toEqual({ taskId: TASK, poll: { everyMinutes: 5, checkedAt: new Date(second).toISOString(), since: expect.any(String) } });
      // The worker's own list is unchanged: none of its routines carries a follow.
      const listed = (await host.act("alice", await host.follower("alice"), "listRoutines", {}, "follower")).output as { routines: Array<Record<string, unknown>> };
      expect(listed.routines.every((r) => !("follow" in r))).toBe(true);
    } finally {
      await host.dispose();
    }
  });

  it("keeps the last good time when a fetch throws", async () => {
    const host = bootSubscriptionsHost({ poll: {} });
    try {
      await followFor(host);
      await run(host, 5);
      const good = (await host.pollSchedules("alice"))[0]!.input.checkedAt as number;
      pollTimeline.failWith = "bad credentials";
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await run(host, 10);
      warn.mockRestore();
      expect(pollTimeline.calls.length).toBe(3);
      expect((await host.pollSchedules("alice"))[0]!.input.checkedAt).toBe(good);
      // And the line goes late on its own: no answer since, and two intervals passed.
      expect(pullRequestCheck(await followsOf(host), now).status).toBe("late");
    } finally {
      await host.dispose();
    }
  });

  it("survives the settle step on an answer with events", async () => {
    const host = bootSubscriptionsHost({ poll: {} });
    try {
      await followFor(host);
      pollTimeline.events.push(event({ at: T0 + 30_000, received: T0 + 30_000 }));
      await run(host, 5);
      const [poll] = await host.pollSchedules("alice");
      expect(poll!.input.polledThrough).toBeGreaterThan(T0);
      // The settle step rewrote the record after the fetch stamped it, and kept the stamp: the one fire's time.
      expect(pollTimeline.calls).toHaveLength(1);
      expect(poll!.input.checkedAt).toBeGreaterThan(T0);
      expect(poll!.input.checkedAt).toBeLessThanOrEqual(now);
    } finally {
      await host.dispose();
    }
  });
});

describe("a follow nothing polls", () => {
  it("reads not checked on a schedule when the app doesn't poll", async () => {
    const host = bootSubscriptionsHost();
    try {
      await followFor(host);
      const follows = await followsOf(host);
      expect(follows[0]!.follow).toEqual({ taskId: TASK });
      expect(pullRequestCheck(follows, now)).toEqual({ status: "unscheduled", text: "Not checked on a schedule" });
    } finally {
      await host.dispose();
    }
  });

  it("reads not being checked when the app polls but the poll record is gone", async () => {
    const host = bootSubscriptionsHost({ poll: {} });
    try {
      await followFor(host);
      const runtime = await host.state.getRuntime();
      const prefix = SUBSCRIPTION_POLLS_PATTERN.replace("*", "");
      const records = await runtime.stores.resourceState.getByPrefix("user", `alice:~org:${ORG}`, prefix);
      expect(Object.keys(records)).toHaveLength(1);
      for (const key of Object.keys(records)) await runtime.stores.resourceState.delete("user", `alice:~org:${ORG}`, key, "any");
      const follows = await followsOf(host);
      expect(follows[0]!.follow?.poll).toBeNull();
      expect(pullRequestCheck(follows, now).status).toBe("stopped");
    } finally {
      await host.dispose();
    }
  });

  it("reads paused for a paused follow, never another follow's time on the same PR", async () => {
    const host = bootSubscriptionsHost({ poll: {} });
    try {
      const session = await followFor(host);
      // Another session of alice's follows the same PR, for no task: the poll stays live.
      await host.subscribe("alice", await host.follower("alice"), { thread: PR });
      const [mine] = await followsOf(host);
      await host.act("alice", session, "pauseRoutine", { id: mine!.id, paused: true }, "follower");
      await run(host, 5);
      expect((await host.pollSchedules("alice"))[0]!.input.checkedAt).toBeGreaterThan(T0);
      const follows = await followsOf(host);
      expect(follows).toHaveLength(1);
      expect(pullRequestCheck(follows, now).status).toBe("paused");
    } finally {
      await host.dispose();
    }
  });
});

describe("a tenant's follow", () => {
  it("reads not checked on a schedule, never the thread's poll: only push reaches a tenant's subscription", async () => {
    const host = bootSubscriptionsHost({ poll: {} });
    try {
      // A polled follow of alice's on the PR, and one of hers under a tenant, on the same PR.
      await followFor(host);
      const tenantSession = await host.followerInTenant("alice", "t1");
      const made = await host.subscribe("alice", tenantSession, { thread: PR }, "t1");
      expect("id" in made).toBe(true);
      await run(host, 5);
      const routines = (await clientOf(host, "alice").view(routinesView, {})).value.routines as ViewedRoutine[];
      const polled = routines.find((r) => r.follow?.taskId === TASK);
      const tenant = routines.find((r) => "id" in made && r.id === `event:${made.id}`);
      expect(polled?.follow?.poll?.checkedAt).not.toBeNull();
      expect(tenant).toBeDefined();
      expect(tenant!.follow).toEqual({});
      expect(pullRequestCheck([tenant!], now).status).toBe("unscheduled");
    } finally {
      await host.dispose();
    }
  });
});

describe("the line", () => {
  const polled = (checkedAt: number | null, everyMinutes = 5, extra: Partial<ViewedRoutine> = {}): ViewedRoutine => ({
    id: "event:s1",
    name: PR,
    worker: "eng.follower",
    paused: false,
    trigger: { event: { provider: "github", thread: PR, screens: [], interest: "" } },
    follow: { taskId: TASK, poll: { everyMinutes, checkedAt: checkedAt === null ? null : new Date(checkedAt).toISOString() } },
    ...extra
  });

  it("says how long ago and how often, and late only past two intervals", () => {
    expect(pullRequestCheck([polled(T0)], T0 + 3 * MINUTE).text).toBe("Checked 3 min ago · every 5 min");
    expect(pullRequestCheck([polled(T0)], T0 + 10 * MINUTE).status).toBe("checked");
    expect(pullRequestCheck([polled(T0)], T0 + 11 * MINUTE)).toEqual({ status: "late", text: "Checked 11 min ago · every 5 min · late" });
    expect(pullRequestCheck([polled(T0, 60)], T0 + 90 * MINUTE).text).toBe("Checked 1 h ago · every hour");
  });

  it("never shows a negative age when the browser's clock runs behind", () => {
    expect(pullRequestCheck([polled(T0)], T0 - 2 * MINUTE).text).toBe("Checked just now · every 5 min");
  });

  it("before the poll's first answer, says it isn't checked yet, and late once two intervals pass with none", () => {
    expect(pullRequestCheck([polled(null)], T0).text).toBe("Not checked yet · every 5 min");
    const started = (at: number) => polled(null, 5, { follow: { taskId: TASK, poll: { everyMinutes: 5, checkedAt: null, since: new Date(at).toISOString() } } });
    expect(pullRequestCheck([started(T0)], T0 + 10 * MINUTE).status).toBe("pending");
    expect(pullRequestCheck([started(T0)], T0 + 11 * MINUTE)).toEqual({ status: "late", text: "Not checked yet · every 5 min · late" });
  });

  it("goes late for a poll whose every fetch fails from its first fire", async () => {
    const host = bootSubscriptionsHost({ poll: {} });
    try {
      pollTimeline.failWith = "bad credentials";
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      await followFor(host);
      await run(host, 15);
      warn.mockRestore();
      expect(pollTimeline.calls.length).toBeGreaterThan(1);
      const follows = await followsOf(host);
      expect(follows[0]!.follow?.poll?.checkedAt).toBeNull();
      expect(pullRequestCheck(follows, now)).toEqual({ status: "late", text: "Not checked yet · every 5 min · late" });
    } finally {
      await host.dispose();
    }
  });

  it("with no follow, says nothing checks it and how to check now", () => {
    expect(pullRequestCheck([], T0)).toEqual({ status: "unfollowed", text: "Not checked automatically: send a message to check now" });
  });

  it("with several follows, shows the one that most needs a look", () => {
    const fresh = polled(T0);
    const stale = polled(T0 - 30 * MINUTE, 5, { id: "event:s2" });
    expect(pullRequestCheck([fresh, stale], T0).status).toBe("late");
    expect(pullRequestCheck([polled(T0, 5, { paused: true }), fresh], T0).status).toBe("checked");
  });

  it("reads only the task's own follows", () => {
    const other = polled(T0, 5, { follow: { taskId: "another", poll: { everyMinutes: 5, checkedAt: null } } });
    expect(followsOfTask([polled(T0), other], TASK)).toHaveLength(1);
  });
});
