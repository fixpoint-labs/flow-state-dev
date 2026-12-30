/**
 * A teammate's busy dot and its "Idle · …" age, from workforce's views: the
 * worker sessions view names the sessions and whether a turn runs
 * in each, and the session turns view gives the age, from the last turn's end,
 * else its start. Never the session's `updatedAt`: a board dispatch moves it
 * and adds no turn (workforce's `dispatch-not-a-turn`), so the age would reset
 * on every pass while the teammate did nothing.
 */
import { describe, expect, it } from "vitest";
import type { ListedTurn, ListedWorkerSession } from "@flow-state-dev/workforce/browser";
import { activityOf, statusOf } from "../src/lib/status";

const session = (fields: Partial<ListedWorkerSession>): ListedWorkerSession => ({
  id: "wks_lead", title: "Untitled", worker: "lead", updatedAt: 0, running: false, state: {}, isDefault: true, closed: false, ...fields,
});
const turn = (startedAt: number, completedAt: number | null): ListedTurn => ({
  id: `t${startedAt}`, action: "respond", status: completedAt === null ? "in_progress" : "completed", source: "http", startedAt, completedAt, endedAt: completedAt, error: null, historyStart: null, retryable: true,
});
const line = (activity: ReturnType<typeof activityOf>, now: number) =>
  statusOf({ activity, needs: [], lines: [], tasks: [], now }, (id) => id, () => false).text;

describe("whether a teammate is busy, and since when", () => {
  it("ages from the last turn's end, not from a later dispatch that moved the session", () => {
    const MIN = 60_000;
    // The last turn ended at 10 min; a board dispatch moved the session at 50 min.
    const activity = activityOf([session({ updatedAt: 50 * MIN })], "wks_lead", [turn(5 * MIN, 8 * MIN), turn(9 * MIN, 10 * MIN)]);
    expect(activity).toEqual({ running: false, lastActiveAt: 10 * MIN });
    expect(line(activity, 60 * MIN)).toBe("Idle · 50m");
  });

  it("ages a turn still running from its start, and is busy while the session runs one", () => {
    expect(activityOf([session({ running: true, updatedAt: 9_000 })], "wks_lead", [turn(1_000, 2_000), turn(3_000, null)])).toEqual({ running: true, lastActiveAt: 3_000 });
  });

  it("is idle with no age before a first turn, or in a session not listed yet", () => {
    expect(activityOf([session({ updatedAt: 9_000 })], "wks_lead", [])).toEqual({ running: false, lastActiveAt: 0 });
    expect(activityOf([session({ id: "wks_other", isDefault: false, running: true })], "wks_lead", undefined)).toEqual({ running: false, lastActiveAt: 0 });
    expect(activityOf([], "wks_lead", undefined)).toEqual({ running: false, lastActiveAt: 0 });
  });

  it("ages a failed turn from when it failed, not from when it started", () => {
    // A failed turn has no completedAt: it ended at 7 min, after starting at 2.
    const failed: ListedTurn = { ...turn(2 * 60_000, null), status: "failed", endedAt: 7 * 60_000, error: { code: "model", message: "down" } };
    expect(activityOf([session({})], "wks_lead", [failed])).toEqual({ running: false, lastActiveAt: 7 * 60_000 });
  });

  it("says nothing until its reads land", () => {
    expect(activityOf(undefined, "wks_lead", undefined)).toBeUndefined();
    expect(activityOf([session({})], "wks_lead", undefined)).toBeUndefined();
    expect(line(undefined, 0)).toBe("");
  });
});
