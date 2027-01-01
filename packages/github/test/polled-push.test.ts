/**
 * A pull request polled with GitHub's own provider: a push is reported once, also while a delivery
 * from the poll before it is still owed.
 *
 * Why it matters: with no webhook, polling is the only way a session hears that a pull request got a
 * new head, and a head it never hears of is never reviewed.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { bootSubscriptionsHost, github, pollTimeline, type SubscriptionsHost, type SubscriptionsHostOptions } from "../../workforce/test/subscriptions-harness";
import { githubSubscriptionProvider, type GitHubSubscriptionProvider } from "../src";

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
    const poll = vi.spyOn(github as { poll: NonNullable<GitHubSubscriptionProvider["poll"]> }, "poll").mockImplementation((thread, cursor, ctx) => real.poll!(thread, cursor, ctx));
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
