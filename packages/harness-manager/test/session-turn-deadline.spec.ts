// FIX-2680.
/**
 * A harness session's turn ends at its deadline: a harness wedged
 * on a hung tool would otherwise keep its agent, and everything it started,
 * alive for as long as the host runs. The harness is the package's scripted
 * stub, paused on a step that only its abort ends, so the turn ends only if
 * the deadline stops it.
 *
 * Red states produced before these were trusted:
 *   - no deadline on the harness step: both wedged turns run until the test's
 *     own timeout.
 *   - the approval stop alone on the approval turn's step, without the
 *     deadline beside it: the approval case runs until the test's timeout.
 *   - the record's `stopped` read off the step's signal, which the deadline
 *     aborted: the timed-out turn reads as a person's stop.
 *   - a 30-minute default: the turn is stopped before 59 minutes.
 *   - no check on the option: a zero, negative, NaN or over-long deadline builds.
 *   - the step's timer left running when it settles: an hour-long timer
 *     outlives each finished turn.
 */
import type { HarnessFeeds } from "@flow-state-dev/core/harness";
import { afterAll, describe, expect, it, vi } from "vitest";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import { harnessSessionFlow, harnessStub, type HarnessSessionState } from "../src";

const KIND = "deadline-session";
const USER = "alice";

/** The longest timer there is: only an abort ends the step. */
const FOREVER = 2 ** 31 - 1;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

function host(options: {
  turnTimeoutMs?: number;
  idleTimeoutMs?: number;
  approveTools?: boolean;
  finishes?: boolean;
  /** The stub's script, in place of one wedged step. */
  steps?: { count: number; everyMs: number };
  /** What the harness says before it wedges, through the session's `onActivity` feed. */
  says?: string;
}) {
  const dir = mkdtempSync(join(tmpdir(), "harness-session-deadline-"));
  dirs.push(dir);
  const cwd = join(dir, "work");
  mkdirSync(cwd, { recursive: true });
  const stub = harnessStub(
    options.steps !== undefined
      ? { steps: Array.from({ length: options.steps.count }, (_, i) => `step ${i + 1}`), stepEveryMs: options.steps.everyMs }
      : options.finishes === true
        ? {}
        : { steps: ["working"], stepEveryMs: FOREVER },
  );
  const flow = harnessSessionFlow({
    kind: KIND,
    workspace: { provision: async () => cwd, locate: () => cwd, branch: () => null },
    agent: (feeds: HarnessFeeds) =>
      stub.slot({
        ...feeds,
        onSession: async (session: string, ctx: Parameters<HarnessFeeds["onSession"]>[1]) => {
          await feeds.onSession(session, ctx);
          if (options.says !== undefined) feeds.onActivity?.({ kind: "message", text: options.says }, ctx);
        },
      } as never) as HarnessBlock,
    harnessLabel: "the stub harness",
    ...(options.turnTimeoutMs === undefined ? {} : { turnTimeoutMs: options.turnTimeoutMs }),
    ...(options.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: options.idleTimeoutMs }),
    ...(options.approveTools === true ? { approveTools: true } : {}),
  });
  const stores = inMemoryStores();
  const state = createFlowState({
    flows: [flow],
    stores: { test: { primary: stores } },
    defaultProfile: "test",
    durable: true,
  } as never);
  const runtime = async () =>
    (state as unknown as { getRuntime(): Promise<{ stores: any; runtimeConfig: Record<string, unknown> }> }).getRuntime();
  const turn = async (sessionId: string, prompt: string) => {
    const rt = await runtime();
    const now = Date.now();
    await rt.stores.session.set(
      sessionId,
      { id: sessionId, flowKind: KIND, userId: USER, orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub-model" }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
      "any" as never,
    );
    const result = (await runAction({
      flow,
      actionName: "turn",
      input: { prompt },
      userId: USER,
      orgId: DEFAULT_ORG_ID,
      sessionId,
      stores: rt.stores,
      runtimeConfig: { ...rt.runtimeConfig },
    } as never)) as { requestId?: string; error?: { message?: string } };
    const session = (await rt.stores.session.get(sessionId))?.state as HarnessSessionState;
    return { result, record: session.turns?.[result.requestId!] };
  };
  return { turn, stub, dispose: () => state.dispose() };
}

describe("a harness session turn's deadline", () => {
  it("ends a turn whose harness never finishes, with the turn recorded as timed out rather than a generic error", async () => {
    const h = host({ turnTimeoutMs: 200 });
    try {
      const startedAt = Date.now();
      const { result, record } = await h.turn("s-wedged", "do the thing");
      // The harness ran, and only its abort ended it.
      expect(h.stub.runs).toHaveLength(1);
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(200);
      expect(result.error?.message).toMatch(/ran for less than a second, its cap on run time; stopped\./);
      expect(record?.timedOut).toBe(true);
      // Not a person's stop: a page tells the two apart.
      expect(record?.stopped).toBe(false);
      expect(record?.error).toMatch(/ran for less than a second, its cap on run time; stopped\./);
      // Ended like any other turn: a page reads its end and what it spent.
      expect(record?.endedAt).not.toBeNull();
    } finally {
      await h.dispose();
    }
  }, 20_000);

  it("ends a turn with tool approvals on the same way: the deadline joins the approval stop, it doesn't replace it", async () => {
    const h = host({ turnTimeoutMs: 200, approveTools: true });
    try {
      const { result, record } = await h.turn("s-wedged-approvals", "do the thing");
      expect(h.stub.runs).toHaveLength(1);
      expect(result.error?.message).toMatch(/ran for less than a second, its cap on run time; stopped\./);
      expect(record?.timedOut).toBe(true);
      expect(record?.stopped).toBe(false);
      expect(record?.waitsOnApproval ?? null).toBeNull();
    } finally {
      await h.dispose();
    }
  }, 20_000);

  it("leaves a turn that ends before its deadline unmarked", async () => {
    const h = host({ turnTimeoutMs: 60_000, finishes: true });
    try {
      const { result, record } = await h.turn("s-quick", "do the thing");
      expect(result.error).toBeUndefined();
      expect(record?.timedOut ?? null).toBeNull();
      expect(record?.error ?? null).toBeNull();
    } finally {
      await h.dispose();
    }
  }, 20_000);

  // FIX-2794.
  it("is not stopped for its length short of the cap: a harness still sending events at 90 minutes runs to its end", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    // One event a minute for an hour and a half: never silent for long, and far past any cap there was.
    const h = host({ steps: { count: 90, everyMs: 60_000 } });
    try {
      let settled = false;
      const startedAt = Date.now();
      const ending = h.turn("s-busy", "do the thing").finally(() => {
        settled = true;
      });
      await vi.waitFor(() => expect(h.stub.runs).toHaveLength(1));
      for (let minute = 0; minute < 90 && !settled; minute += 1) await vi.advanceTimersByTimeAsync(60_000);
      const { result, record } = await ending;
      expect(result.error?.message).toBeUndefined();
      // It ran the whole hour and a half: nothing cut it short.
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(90 * 60_000);
      expect(record?.timedOut ?? null).toBeNull();
      expect(record?.error ?? null).toBeNull();
    } finally {
      vi.useRealTimers();
      await h.dispose();
    }
  }, 30_000);

  // FIX-2794.
  it("caps a turn at 4 hours when the host sets no cap: a harness still sending events is stopped there, in the cap's words", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    // One event a minute for five hours: never silent, so only the default cap can end it early.
    const h = host({ steps: { count: 300, everyMs: 60_000 } });
    try {
      let settled = false;
      const startedAt = Date.now();
      const ending = h.turn("s-looping", "do the thing").finally(() => {
        settled = true;
      });
      await vi.waitFor(() => expect(h.stub.runs).toHaveLength(1));
      for (let minute = 0; minute < 300 && !settled; minute += 1) await vi.advanceTimersByTimeAsync(60_000);
      const { result, record } = await ending;
      expect(result.error?.message).toBe("The stub harness ran for 4 hrs, its cap on run time; stopped.");
      expect(record?.timedOut).toBe(true);
      expect(record?.stopped).toBe(false);
      const ranFor = Date.now() - startedAt;
      expect(ranFor).toBeGreaterThanOrEqual(4 * 60 * 60_000);
      expect(ranFor).toBeLessThan(5 * 60 * 60_000);
    } finally {
      vi.useRealTimers();
      await h.dispose();
    }
  }, 60_000);

  // FIX-2794.
  it("has no cap when the host turns it off with turnTimeoutMs: 0: a harness still sending events at 5 hours runs to its end", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const h = host({ turnTimeoutMs: 0, steps: { count: 300, everyMs: 60_000 } });
    try {
      let settled = false;
      const startedAt = Date.now();
      const ending = h.turn("s-uncapped", "do the thing").finally(() => {
        settled = true;
      });
      await vi.waitFor(() => expect(h.stub.runs).toHaveLength(1));
      for (let minute = 0; minute < 300 && !settled; minute += 1) await vi.advanceTimersByTimeAsync(60_000);
      const { result, record } = await ending;
      expect(result.error?.message).toBeUndefined();
      expect(Date.now() - startedAt).toBeGreaterThanOrEqual(300 * 60_000);
      expect(record?.timedOut ?? null).toBeNull();
    } finally {
      vi.useRealTimers();
      await h.dispose();
    }
  }, 60_000);

  // FIX-2794.
  it("stops a harness that has sent nothing for 20 minutes when the host sets no window, saying so, as a failure and not a stop", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"], shouldAdvanceTime: true });
    const h = host({});
    try {
      let settled = false;
      const ending = h.turn("s-silent", "do the thing").finally(() => {
        settled = true;
      });
      await vi.waitFor(() => expect(h.stub.runs).toHaveLength(1));
      await vi.advanceTimersByTimeAsync(19 * 60_000);
      expect(settled).toBe(false);
      await vi.advanceTimersByTimeAsync(60_000);
      await vi.waitFor(() => expect(settled).toBe(true));
      const { result, record } = await ending;
      expect(result.error?.message).toBe("No output from the stub harness for 20 mins; stopped.");
      expect(record?.error).toBe("No output from the stub harness for 20 mins; stopped.");
      expect(record?.timedOut).toBe(true);
      // Not a person's stop: a page tells the two apart.
      expect(record?.stopped).toBe(false);
    } finally {
      vi.useRealTimers();
      await h.dispose();
    }
  }, 30_000);

  // FIX-2794.
  it("restarts the silence window at each event: a harness quiet for a while between events goes on", async () => {
    // A 300 ms window, and a harness that pauses 200 ms between six events: 1.2 s in all, never 300 ms silent.
    const h = host({ idleTimeoutMs: 300, steps: { count: 6, everyMs: 200 } });
    try {
      const { result, record } = await h.turn("s-paced", "do the thing");
      expect(result.error).toBeUndefined();
      expect(record?.timedOut ?? null).toBeNull();
    } finally {
      await h.dispose();
    }
  }, 20_000);

  it("is refused at build when it is no deadline a timer honours, rather than stopping every turn at once", () => {
    // `0` is not here: it turns the cap off.
    for (const turnTimeoutMs of [-1, Number.NaN, 2 ** 31]) {
      expect(() => host({ turnTimeoutMs })).toThrow(/turnTimeoutMs must be a positive whole number/);
    }
    for (const idleTimeoutMs of [0, -1, Number.NaN, 2 ** 31]) {
      expect(() => host({ idleTimeoutMs })).toThrow(/idleTimeoutMs must be a positive whole number/);
    }
  });

  it("lets go of its timer when the turn ends first, so finished turns leave no hour-long timer behind", async () => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"], shouldAdvanceTime: true });
    const h = host({ finishes: true });
    try {
      await h.turn("s-warm", "warm the host up");
      const before = vi.getTimerCount();
      const { record } = await h.turn("s-cleared", "do the thing");
      expect(record?.endedAt).not.toBeNull();
      expect(vi.getTimerCount()).toBe(before);
    } finally {
      vi.useRealTimers();
      await h.dispose();
    }
  }, 20_000);

  // FIX-3569.
  it("ends a turn stopped for silence with what its harness last said", async () => {
    const h = host({ idleTimeoutMs: 300, says: "Polling CI in the background." });
    try {
      const { result, record } = await h.turn("s-said", "do the thing");
      const words = "No output from the stub harness for less than a second; stopped. It last said: Polling CI in the background.";
      expect(result.error?.message).toBe(words);
      expect(record?.error).toBe(words);
    } finally {
      await h.dispose();
    }
  }, 20_000);
});
