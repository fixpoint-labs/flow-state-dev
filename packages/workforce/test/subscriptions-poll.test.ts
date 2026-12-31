// FIX-2536.
/**
 * Polling: with no webhook, a subscribed session hears each event on
 * its thread once, within one poll period, through the same screens and
 * delivery as push.
 *
 * Why these matter: a laptop has no public URL, so polling is the only way its
 * sessions hear GitHub. One user's two sessions on a PR must cost one fetch, not
 * two (D1); a delivery the host lost must come back on a later poll, once, and
 * one that can never land must stop costing fetches (D2); a refused version
 * must not be judged again; a poll no one needs must stop; and config
 * must not double a pinned repo on every restart (D3).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { declaredRoutineKey, type DeclaredRoutine } from "../src/routines";
import { githubSubscriptionProvider } from "../src/service-flows";
import { bootSubscriptionsHost, event, github, pollTimeline, type SubscriptionsHost, type SubscriptionsHostOptions } from "./subscriptions-harness";

const PR = "github:acme/api#412";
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

async function withPolling(run: (host: SubscriptionsHost) => Promise<void>, options: SubscriptionsHostOptions = {}) {
  const host = bootSubscriptionsHost({ poll: {}, ...options });
  try {
    await run(host);
  } finally {
    await host.dispose();
  }
}

/** Advance the clock a minute at a time for `minutes`, ticking at each. */
async function run(host: SubscriptionsHost, minutes: number) {
  for (let i = 0; i < minutes; i += 1) {
    setNow(now + MINUTE);
    await host.tick();
  }
}

/** A review on the PR at time `at`. */
const reviewAt = (at: number, fields: Parameters<typeof event>[0] = {}) => event({ at, received: at, ...fields });

describe("one poll per user and thread", () => {
  it("fetches a PR once a cadence for one user's two sessions on it, and each session hears each review once", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const two = await host.follower("alice");
      await host.subscribe("alice", one, { thread: PR });
      await host.subscribe("alice", two, { thread: PR });
      expect(await host.pollSchedules("alice")).toHaveLength(1);
      pollTimeline.events.push(reviewAt(T0 + 30_000, { text: "first" }), reviewAt(T0 + 6 * MINUTE, { text: "second" }));
      await run(host, 15);
      const alicePolls = pollTimeline.calls.filter((c) => c.userId === "alice" && c.thread === PR);
      expect(alicePolls).toHaveLength(3);
      for (const session of [one, two]) expect(await host.heard(session)).toHaveLength(2);
    }));

  it("polls as each user apart: two users on one PR are two polls, and each fetch reaches only its own user's sessions", () =>
    withPolling(async (host) => {
      const alice = await host.follower("alice");
      const bob = await host.follower("bob");
      await host.subscribe("alice", alice, { thread: PR });
      await host.subscribe("bob", bob, { thread: PR });
      pollTimeline.events.push(reviewAt(T0 + 30_000));
      await run(host, 5);
      expect(new Set(pollTimeline.calls.map((c) => c.userId))).toEqual(new Set(["alice", "bob"]));
      expect(await host.heard(alice)).toHaveLength(1);
      expect(await host.heard(bob)).toHaveLength(1);
      // Each user's messages were written only in that user's cell.
      expect((await host.serviceRows("alice")).every((r) => r.toSession === alice)).toBe(true);
      expect((await host.serviceRows("bob")).every((r) => r.toSession === bob)).toBe(true);
    }));

  it("fires a poll no sooner than its cadence, and only when due", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      await host.subscribe("alice", one, { thread: PR, everyMinutes: 15 });
      await run(host, 60);
      const at = host.fires.filter((f) => f.userId === "alice").map((f) => f.at);
      expect(at.length).toBe(4);
      for (let i = 1; i < at.length; i += 1) expect(at[i]! - at[i - 1]!).toBe(15 * MINUTE);
      expect(host.fires.every((f) => f.status === 202)).toBe(true);
    }));

  it("refuses a cadence off the list", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      expect(await host.subscribe("alice", one, { thread: PR, everyMinutes: 3 })).toEqual({ refused: expect.stringMatching(/^invalid_cadence/) });
      expect(await host.subscriptionRows("alice")).toHaveLength(0);
      expect(await host.pollSchedules("alice")).toHaveLength(0);
    }));
});

describe("whose words a poll brings", () => {
  it("says so on the message as push does: trusted words aren't outside text, anyone else's are", async () => {
    for (const trusted of [true, false]) {
      await withPolling(
        async (host) => {
          const one = await host.follower("alice");
          await host.subscribe("alice", one, { thread: PR });
          pollTimeline.events = [reviewAt(now + 30_000)];
          await run(host, 5);
          expect((await host.serviceRows("alice")).map((message) => message.outside)).toEqual([!trusted]);
        },
        { trusts: () => trusted }
      );
    }
  });
});

describe("the mark holds at what is still owed", () => {
  it("lands a delivery the host lost on a later poll, once, and sends no validator while it is owed", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      await host.subscribe("alice", one, { thread: PR });
      pollTimeline.events.push(reviewAt(T0 + 30_000, { text: "lost the first time" }));
      const lost = await host.loseDispatches("onMessageReceived");
      await run(host, 5);
      lost.restore();
      expect(lost.lost()).toBeGreaterThan(0);
      expect(await host.heard(one)).toEqual([]);
      const [poll] = await host.pollSchedules("alice");
      expect(poll!.input.owed).toHaveLength(1);
      await run(host, 20);
      expect(await host.heard(one)).toHaveLength(1);
      // The poll after the loss fetched without a validator, so an unchanged answer couldn't hide the retry;
      // once nothing is owed, the validators come back.
      const afterLoss = pollTimeline.calls.filter((c) => c.userId === "alice");
      expect(afterLoss[1]!.etags).toBe(false);
      expect(afterLoss.at(-1)!.etags).toBe(true);
      expect(await host.serviceRows("alice")).toHaveLength(1);
    }));

  it("gives up an event no poll could land after three polls, and stops refetching it", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      await host.subscribe("alice", one, { thread: PR });
      const review = reviewAt(T0 + 30_000, { text: "never lands" });
      pollTimeline.events.push(review);
      const lost = await host.loseDispatches("onMessageReceived");
      await run(host, 15);
      lost.restore();
      // Given up on the third poll: the mark moved past it, so later polls neither fetch nor send it.
      const [poll] = await host.pollSchedules("alice");
      expect(poll!.input.owed).toBeUndefined();
      expect(poll!.input.polledThrough).toBeGreaterThan(review.at);
      const polls = pollTimeline.calls.length;
      await run(host, 10);
      expect(pollTimeline.calls.slice(polls).every((c) => c.since! > review.at)).toBe(true);
      expect((await host.serviceRows("alice")).filter((r) => r.status === "delivered")).toHaveLength(0);
    }));

  it("records a version the screens refused while the mark is held, so its refetch is dropped unjudged", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const id = ((await host.subscribe("alice", one, { thread: PR, screens: [{ screen: "words", any: ["deploy"] }] })) as { id: string }).id;
      const held = reviewAt(T0 + 20_000, { text: "deploy is blocked" });
      const refused = reviewAt(T0 + 40_000, { text: "nothing about shipping" });
      pollTimeline.events.push(held, refused);
      const lost = await host.loseDispatches("onMessageReceived");
      await run(host, 5);
      lost.restore();
      // The mark holds at the lost delivery, before the refused one: the refusal is remembered, not re-judged.
      expect((await host.pollSchedules("alice"))[0]!.input.polledThrough).toBe(held.at);
      expect((await host.cursorOf("alice", id)).screened).toEqual([[refused.object.id, refused.object.version, refused.at]]);
      await run(host, 15);
      expect(await host.heard(one)).toHaveLength(1);
      // Once the mark passes it, the entry is pruned: a fetch from the mark never returns it.
      expect((await host.cursorOf("alice", id)).screened).toEqual([]);
    }));
});

// FIX-3359.
/**
 * Every delivery is owed until the next poll sees it was taken, so "a delivery is owed" is the normal state for a
 * whole cadence after any review. Red before: the poll dropped the head it had kept with its validators, read the
 * pushed head as the first it ever saw, and that head was never reviewed.
 */
describe("a pull request pushed to while a delivery is owed", () => {
  const [first, fix] = ["1".repeat(40), "2".repeat(40)];

  it("reports the push once, and still asks for everything in full while the delivery is owed", async () => {
    const iso = (ms: number) => new Date(ms).toISOString();
    let head = first;
    let updated = T0;
    const alice = { login: "alice", type: "User" };
    const asked: Array<{ at: number; conditional: boolean }> = [];
    const answer = (path: string): unknown => {
      const at = "/repos/acme/api";
      if (path === at) return { full_name: "acme/api", private: false };
      if (path === `${at}/issues/412`) return { number: 412, title: "Rename", state: "open", user: alice, created_at: iso(T0 - MINUTE), updated_at: iso(updated), pull_request: {}, labels: [] };
      if (path === `${at}/pulls/412`) return { number: 412, title: "Rename", state: "open", user: alice, updated_at: iso(updated), head: { sha: head, ref: "rename", repo: { full_name: "acme/api" } }, labels: [] };
      if (path === `${at}/pulls/412/reviews`) return [{ id: 9, state: "commented", body: "rename foo", user: { login: "bob", type: "User" }, author_association: "MEMBER", submitted_at: iso(T0 + 30_000) }];
      if (path.endsWith("/check-runs")) return { check_runs: [] };
      return [];
    };
    const fetch = (async (url: string, init: { headers: Record<string, string> }) => {
      const body = JSON.stringify(answer(new URL(url).pathname));
      asked.push({ at: Date.now(), conditional: init.headers["if-none-match"] !== undefined });
      if (init.headers["if-none-match"] === body) return new Response(null, { status: 304 });
      return new Response(body, { status: 200, headers: { etag: body } });
    }) as unknown as typeof globalThis.fetch;
    const lastPoll = () => asked.filter((a) => a.at === asked.at(-1)!.at);
    const real = githubSubscriptionProvider({ token: () => "t", fetch });
    const poll = vi.spyOn(github, "poll").mockImplementation((thread, cursor, ctx) => real.poll!(thread, cursor, ctx));
    try {
      await withPolling(async (host) => {
        const one = await host.follower("alice");
        // Who pushed isn't read, so the push comes from no known sender: let it through.
        await host.subscribe("alice", one, { thread: PR, outsiders: true });
        const pushes = async () => (await host.serviceRows("alice")).filter((r) => r.text.includes("head: "));
        await run(host, 5);
        expect(await host.serviceRows("alice")).toHaveLength(1);
        expect((await host.pollSchedules("alice"))[0]!.input.owed).toHaveLength(1);

        // The fix for the review lands before the next poll.
        head = fix;
        updated = now + 30_000;
        await run(host, 5);
        expect((await pushes()).map((r) => r.text)).toEqual([expect.stringContaining(`head: ${fix}`)]);
        // Held back while the review was owed, so an unchanged answer couldn't hide its retry.
        expect(lastPoll().map((a) => a.conditional)).not.toContain(true);

        // Later activity moves the pull request's own time: the same head is no new push.
        updated = now + 30_000;
        await run(host, 15);
        expect(await pushes()).toHaveLength(1);
        // Nothing owed: the validators are back.
        expect((await host.pollSchedules("alice"))[0]!.input.owed).toBeUndefined();
        expect(lastPoll().map((a) => a.conditional)).toContain(true);
      });
    } finally {
      poll.mockRestore();
    }
  }, 30_000);
});

describe("a poll that couldn't read everything", () => {
  it("says so in each session on the thread, instead of dropping what it didn't reach in silence", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      await host.subscribe("alice", one, { thread: PR });
      pollTimeline.incomplete = true;
      await run(host, 5);
      const heard = await host.heard(one);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain("busier than one poll reads");
    }));
});

describe("a thread's closing", () => {
  it("sends nothing after a close whose send was lost, then lands the close and ends the subscription", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const id = ((await host.subscribe("alice", one, { thread: PR })) as { id: string }).id;
      const close = reviewAt(T0 + 20_000, { kind: "pull_request", title: "Pull request #412 merged", closes: true });
      const after = reviewAt(T0 + 40_000, { kind: "comment", text: "after the merge" });
      pollTimeline.events.push(close, after);
      // Only the close's send is lost; the comment after it, in the same fetch, would go through.
      const held = await host.holdFirstDispatch("onMessageReceived");
      const ticking = run(host, 5);
      await held.reached;
      held.release({ lose: true });
      await ticking;
      expect(await host.heard(one)).toEqual([]);
      await run(host, 10);
      const heard = await host.heard(one);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain("merged");
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
    }));
});

describe("a worker flow that isolates its user state", () => {
  // The fire's resolver reads the shared cell: the poll must be written there whatever the subscribing flow isolates.
  it("still fires the poll a subscribe in that flow made", () =>
    withPolling(
      async (host) => {
        const one = await host.follower("alice");
        await host.subscribe("alice", one, { thread: PR });
        pollTimeline.events.push(reviewAt(T0 + 30_000));
        await run(host, 5);
        expect(host.fires.map((f) => f.status)).toEqual([202]);
        expect(await host.heard(one)).toHaveLength(1);
      },
      { isolatedFollower: true }
    ));
});

describe("a poll that reads back past its mark", () => {
  // A provider with whole-second times re-reads the mark's second: each event in it still lands once.
  it("delivers an event the overlap fetches twice only once", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      await host.subscribe("alice", one, { thread: PR });
      // An overlap wider than a cadence: every poll fetches the review again.
      pollTimeline.overlapMs = 10 * MINUTE;
      const review = reviewAt(T0 + 30_000, { text: "in the overlap" });
      pollTimeline.events.push(review);
      await run(host, 20);
      const refetched = pollTimeline.calls.filter((c) => c.since !== undefined && c.since - 10 * MINUTE <= review.at);
      expect(refetched.length).toBeGreaterThanOrEqual(3);
      expect(await host.heard(one)).toHaveLength(1);
      expect(await host.serviceRows("alice")).toHaveLength(1);
    }));
});

describe("the order a fetch is settled in", () => {
  // A version counts one object's edits; only the events' own times order a thread.
  it("delivers a comment that happened before a close, though the close's version is lower", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const id = ((await host.subscribe("alice", one, { thread: PR })) as { id: string }).id;
      pollTimeline.events.push(
        reviewAt(T0 + 40_000, { kind: "pull_request", title: "Pull request #412 merged", closes: true, object: { id: "pr-412-closed", version: 1 } }),
        reviewAt(T0 + 20_000, { kind: "comment", text: "before the merge", object: { id: "comment-9", version: 50 } })
      );
      // Two polls: the second finds the close taken and ends the subscription.
      await run(host, 10);
      const heard = await host.heard(one);
      expect(heard).toHaveLength(2);
      expect(heard[0]).toContain("before the merge");
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
    }));
});

describe("a close while an earlier event is still owed", () => {
  // The invariant: a close ends a subscription only once nothing earlier is still owed to it.
  const comment = () => reviewAt(T0 + 20_000, { kind: "comment", text: "before the merge", object: { id: "comment-7", version: 1 } });
  const close = () => reviewAt(T0 + 40_000, { kind: "pull_request", title: "Pull request #412 merged", closes: true, object: { id: "pr-412-closed", version: 1 } });

  /** Lose only the first message's dispatch (the comment's), as one poll runs. */
  async function loseTheFirst(host: SubscriptionsHost) {
    const held = await host.holdFirstDispatch("onMessageReceived");
    const ticking = run(host, 5);
    await held.reached;
    held.release({ lose: true });
    await ticking;
  }

  it("for a subscription that doesn't hear closes: lands the lost comment first, then the close ends it", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const id = ((await host.subscribe("alice", one, { thread: PR, kinds: ["comment"] })) as { id: string }).id;
      pollTimeline.events.push(comment(), close());
      await loseTheFirst(host);
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: true });
      await run(host, 10);
      const heard = await host.heard(one);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain("before the merge");
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
    }));

  it("for a subscription that hears closes: lands the lost comment and the close, then ends it", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const id = ((await host.subscribe("alice", one, { thread: PR })) as { id: string }).id;
      pollTimeline.events.push(comment(), close());
      await loseTheFirst(host);
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: true });
      await run(host, 10);
      expect(await host.heard(one)).toHaveLength(2);
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
    }));

  it("still ends the subscription when the earlier comment is given up instead", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const id = ((await host.subscribe("alice", one, { thread: PR, kinds: ["comment"] })) as { id: string }).id;
      pollTimeline.events.push(comment(), close());
      const lost = await host.loseDispatches("onMessageReceived");
      await run(host, 20);
      lost.restore();
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
    }));
});

describe("a close accepted and not taken", () => {
  // A close whose message isn't taken yet is still owed: the subscription stays on until it lands or is given up.
  it("keeps the subscription on until the close lands, then ends it", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const id = ((await host.subscribe("alice", one, { thread: PR })) as { id: string }).id;
      pollTimeline.events.push(reviewAt(T0 + 20_000, { kind: "pull_request", title: "Pull request #412 merged", closes: true }));
      const take = await host.failFirstTake();
      await run(host, 5);
      take.restore();
      expect(take.failed()).toBe(1);
      expect(await host.heard(one)).toEqual([]);
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: true });
      await run(host, 15);
      const heard = await host.heard(one);
      expect(heard).toHaveLength(1);
      expect(heard[0]).toContain("merged");
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
    }));
});

describe("a close that can never be sent", () => {
  // A close ends its subscriptions whether or not it was delivered, as on push.
  it("still ends the subscription when the close is given up after three polls", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const id = ((await host.subscribe("alice", one, { thread: PR })) as { id: string }).id;
      pollTimeline.events.push(reviewAt(T0 + 20_000, { kind: "pull_request", title: "Pull request #412 merged", closes: true }));
      const lost = await host.loseDispatches("onMessageReceived");
      await run(host, 20);
      lost.restore();
      expect((await host.subscriptionRows("alice")).find((r) => r.id === id)).toMatchObject({ enabled: false, endedReason: "thread_closed" });
    }));
});

describe("a poll's life", () => {
  it("ends the poll at its next fire once no subscription on it is on", () =>
    withPolling(async (host) => {
      const one = await host.follower("alice");
      const id = ((await host.subscribe("alice", one, { thread: PR })) as { id: string }).id;
      await host.unsubscribe("alice", one, id);
      await run(host, 5);
      const [poll] = await host.pollSchedules("alice");
      expect(poll!.enabled).toBe(false);
      expect(host.index!.entries.size).toBe(0);
      const fired = host.fires.length;
      await run(host, 10);
      expect(host.fires.length).toBe(fired);
    }));
});

describe("declared routines on a polled thread", () => {
  /** The roster's request seeds the app's declared routines, as any roster run does. */
  const seed = (host: SubscriptionsHost, user: string) => host.act(user, `roster-${user}`, "listRoutines", {}, "roster");

  // The seed is the routines' own: it writes the declared routine, and the write makes its poll at the entry's cadence.
  it("polls a declared event routine the seed wrote, at the entry's cadence", async () => {
    const declared: DeclaredRoutine[] = [{ id: "api-pr", trigger: { event: { provider: "github", thread: PR, interest: "reviews", everyMinutes: 15 } }, worker: "eng.follower" }];
    await withPolling(
      async (host) => {
        await seed(host, "alice");
        const key = await declaredRoutineKey("api-pr");
        expect((await host.subscriptionRows("alice")).find((r) => r.id === key)).toMatchObject({ enabled: true, everyMinutes: 15 });
        const [poll] = await host.pollSchedules("alice");
        expect(poll).toMatchObject({ enabled: true, input: { thread: PR, everyMinutes: 15 } });
      },
      { hire: { routines: { declared } } }
    );
  });

  // What polling owns is ending a declared routine's subscription whose entry left config, at its next fire.
  it("ends a declared routine's subscription at its next fire once its entry leaves config, and leaves a session's own subscription on", async () => {
    const declared: DeclaredRoutine[] = [{ id: "api-pr", trigger: { event: { provider: "github", thread: PR, interest: "reviews" } }, worker: "eng.follower" }];
    await withPolling(
      async (host) => {
        await seed(host, "alice");
        const one = await host.follower("alice");
        const own = ((await host.subscribe("alice", one, { thread: PR })) as { id: string }).id;
        const key = await declaredRoutineKey("api-pr");
        await run(host, 5);
        expect((await host.subscriptionRows("alice")).find((r) => r.id === key)).toMatchObject({ enabled: true });
        // Config without the entry, as the next deploy loads it: no roster run reseeds before the fire.
        declared.length = 0;
        await run(host, 5);
        const subscriptions = await host.subscriptionRows("alice");
        expect(subscriptions.find((r) => r.id === key)).toMatchObject({ enabled: false, endedReason: "config_removed" });
        expect(subscriptions.find((r) => r.id === own)).toMatchObject({ enabled: true });
      },
      { hire: { routines: { declared } } }
    );
  });
});

// A poll that fails after its dispatch was accepted leaves nothing behind but a failed request: a token
// GitHub refuses would stop every poll in silence. A failure says which thread and why, once per reason.
describe("a poll that fails", () => {
  it("reports a provider that throws before returning its promise", () =>
    withPolling(async (host) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      const poll = vi.spyOn(github, "poll").mockImplementation(() => { throw new Error("provider could not start"); });
      try {
        const session = await host.follower("alice");
        await host.subscribe("alice", session, { thread: PR });
        await run(host, 5);
        expect(poll).toHaveBeenCalledOnce();
        expect(warn).toHaveBeenCalledWith(expect.stringContaining(`polling ${PR} failed, and each poll tries again: provider could not start`));
      } finally {
        poll.mockRestore();
        warn.mockRestore();
      }
    }));

  it("reports the same user's failing thread separately in each organization", () =>
    withPolling(async (host) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const first = await host.follower("alice");
        await host.subscribe("alice", first, { thread: PR });
        const path = ["follower", "sessions"];
        const response = await (await host.router()).POST(new Request(`http://localhost/api/flows/${path.join("/")}`, {
          method: "POST",
          headers: { "content-type": "application/json", "x-user": "alice", "x-org": "other-org" },
          body: JSON.stringify({ userId: "alice", state: { workerId: "eng.follower" } }),
        }), { params: { path } });
        expect(response.status).toBe(201);
        const second = (await response.json()).session.id;
        const saved = await host.act("alice", second, "saveRoutine", { trigger: { event: { provider: "github", interest: "what happens on it", thread: PR } } }, "follower", "other-org");
        expect(saved.output).toMatchObject({ ok: true });
        pollTimeline.failWith = "GitHub answered 401";
        await run(host, 5);
        expect(pollTimeline.calls).toHaveLength(2);
        expect(warn.mock.calls.filter(([line]) => String(line).startsWith(`[workforce] polling ${PR} failed`))).toHaveLength(2);
      } finally {
        warn.mockRestore();
      }
    }));

  it("says which thread failed and why, once per reason, keeps its mark, and says when it works again", () =>
    withPolling(async (host) => {
      const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
      try {
        const session = await host.follower("alice");
        await host.subscribe("alice", session, { thread: PR });
        pollTimeline.failWith = "GitHub /repos/acme/api/pulls/412 answered 401";
        await run(host, 10);
        const said = warn.mock.calls.filter(([line]) => String(line).startsWith(`[workforce] polling ${PR} failed`));
        expect(pollTimeline.calls.length).toBe(2);
        expect(said).toHaveLength(1);
        expect(String(said[0]![0])).toContain("answered 401");
        expect(new Set(pollTimeline.calls.map((c) => c.since)).size).toBe(1);
        pollTimeline.failWith = undefined;
        await run(host, 5);
        expect(warn.mock.calls.map(([line]) => String(line))).toContain(`[workforce] polling ${PR} works again`);
      } finally {
        warn.mockRestore();
      }
    }));
});
