/**
 * The rollup a person reads across many workstreams: where the open ones stand, and which went
 * quiet. Quiet is the reason the rollup exists. A workstream nobody has moved for a week is the one
 * a person needs to look at, and a finished one must never be raised as needing a look.
 */
import { describe, expect, it } from "vitest";
import { QUIET_AFTER_MS, rollupWorkstreams, type WorkstreamProgress } from "../src/index";

const NOW = Date.parse("2026-12-21T12:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;
const ago = (ms: number) => new Date(NOW - ms).toISOString();

function entry(over: Partial<WorkstreamProgress>): WorkstreamProgress {
  return {
    workstream: "pull-request",
    key: "acme/app#1",
    title: "PR 1",
    milestone: "review",
    status: "open",
    history: [],
    question: null,
    endedBecause: null,
    updatedAt: ago(DAY),
    ...over,
  };
}

describe("rollupWorkstreams", () => {
  it("raises an open workstream nobody moved for the threshold as quiet, oldest first", () => {
    const fresh = entry({ key: "fresh", updatedAt: ago(DAY) });
    const week = entry({ key: "week", updatedAt: ago(QUIET_AFTER_MS) });
    const month = entry({ key: "month", updatedAt: ago(30 * DAY) });
    const rollup = rollupWorkstreams([fresh, week, month], { now: NOW });
    expect(rollup.quiet.map((e) => e.key)).toEqual(["month", "week"]);
  });

  it("never raises a done or ended workstream as quiet, however old", () => {
    const done = entry({ key: "done", status: "done", updatedAt: ago(90 * DAY) });
    const ended = entry({ key: "ended", status: "ended", endedBecause: "closed", updatedAt: ago(90 * DAY) });
    expect(rollupWorkstreams([done, ended], { now: NOW }).quiet).toEqual([]);
  });

  it("raises one waiting on a person as quiet too, since that person is who to chase", () => {
    const waiting = entry({ key: "asked", question: "Merge anyway?", updatedAt: ago(10 * DAY) });
    expect(rollupWorkstreams([waiting], { now: NOW }).quiet.map((e) => e.key)).toEqual(["asked"]);
  });

  it("takes the caller's threshold", () => {
    const twoDays = entry({ updatedAt: ago(2 * DAY) });
    expect(rollupWorkstreams([twoDays], { now: NOW }).quiet).toEqual([]);
    expect(rollupWorkstreams([twoDays], { now: NOW, quietAfterMs: DAY }).quiet).toHaveLength(1);
  });

  it("counts match the entries given: every status, the waiting ones, and open ones by milestone", () => {
    const entries = [
      entry({ key: "a", milestone: "review" }),
      entry({ key: "b", milestone: "review", question: "Is this right?" }),
      entry({ key: "c", milestone: "merge" }),
      entry({ key: "d", milestone: "merge", status: "done" }),
      entry({ key: "e", milestone: "review", status: "ended", endedBecause: "closed" }),
    ];
    const rollup = rollupWorkstreams(entries, { now: NOW });
    expect(rollup.workstreams).toBe(5);
    expect(rollup.byStatus).toEqual({ open: 3, done: 1, ended: 1 });
    expect(rollup.waiting).toBe(1);
    // Finished work is not "at" a milestone a person would act on: only open ones count there.
    expect(rollup.byMilestone).toEqual({ review: 2, merge: 1 });
  });

  it("counts a milestone named like an object property as written", () => {
    const rollup = rollupWorkstreams([entry({ milestone: "__proto__" }), entry({ milestone: "constructor" })], { now: NOW });
    expect(rollup.byMilestone["__proto__"]).toBe(1);
    expect(rollup.byMilestone["constructor"]).toBe(1);
  });

  it("returns the caller's own entries, so a storage key it attached comes back with them", () => {
    const keyed = { ...entry({ updatedAt: ago(30 * DAY) }), storageKey: "workstream-progress/alice/s1" };
    expect(rollupWorkstreams([keyed], { now: NOW }).quiet[0]).toBe(keyed);
  });

  it("is empty over no entries", () => {
    expect(rollupWorkstreams([], { now: NOW })).toEqual({
      workstreams: 0,
      byStatus: { open: 0, done: 0, ended: 0 },
      waiting: 0,
      byMilestone: {},
      quiet: [],
    });
  });
});
