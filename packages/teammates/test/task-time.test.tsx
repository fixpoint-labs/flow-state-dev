// @vitest-environment happy-dom
/**
 * A teammate's tasks carry their time in its panel: a running card times this
 * attempt's run, a run that stopped answering (its lease lapsed, the board's
 * own rule) is idle and its card shows no time, an ended card says how long
 * ago it ended, and a task something still works on more than a day says
 * *Long-running*. While the panel's feed is stale a lapsed lease isn't read
 * as stopped, so nothing ever says *quiet* then. Durations past a day read in days, so
 * a stalled task never reads as a plausible "71h 24m". The screen reads what the signal
 * needs from the coding board view's row: its `state`, its run's start and
 * its lease.
 *
 * Red states produced before this was trusted: the row's words drawn without
 * the signal (the panel case fails), `timeSignalOf` dropping `leaseUntil` (the
 * row and quiet cases fail), the panel passing `stale` as false (the stale
 * case fails).
 */
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import type { SessionConnectionStatus } from "@flow-state-dev/client";
import type { CodingBoardTask } from "@flow-state-dev/harness-manager/browser";
import { rosterEntry } from "./scripted-server";
import { TeammatePanel } from "../src/components/TeammatePanel";
import { elapsedText, isLongRunning, LONG_RUNNING_MS, timeSignalOf } from "../src/lib/task";
import { codingTask, hold, standInFollower, stubServer, TestProvider, type StubData, lookById } from "./stub-server";

afterEach(cleanup);

const MIN = 60_000;
const worker = rosterEntry({ id: "lead", name: "Lead", description: "Runs the team" });

/** A board row as the coding board view answers it. */
const listed = (id: string, status: string, times: { updatedAt: number; startedAt?: number; leaseUntil?: number }): CodingBoardTask =>
  codingTask({
    id,
    title: `Task ${id}`,
    assignee: "researcher",
    status,
    attempts: 1,
    updatedAt: times.updatedAt,
    ...(times.startedAt === undefined ? {} : { run: { sessionId: `run:${id}`, requestId: "q1", attempt: 1, startedAt: times.startedAt } }),
    ...(times.leaseUntil === undefined ? {} : { leaseUntil: times.leaseUntil }),
  });

async function panel(rows: CodingBoardTask[], connection: SessionConnectionStatus = "live", data: StubData = {}) {
  const { client } = stubServer(Object.assign(data, { board: { s1: rows } }));
  // Only the conversation's connection, which a stale feed greys the panel by.
  const { Follower } = standInFollower("s1", { lines: [], running: false, stopping: false, backgroundRunning: 0 }, connection);
  render(
    <TestProvider client={client}>
      <Follower />
      <TeammatePanel worker={worker} sessionId="s1" openTask={undefined} nameOf={(id) => id} lookOf={lookById} isCoding={() => false} onOpen={() => {}} />
    </TestProvider>,
  );
  const shown = screen.getByRole("complementary", { name: "Lead's panel" });
  await within(shown).findByRole("tab", { name: /^Tasks/ });
  return shown;
}

describe("a teammate's tasks and their time", () => {
  it("reads the row's view, its run's start and its lease from the board's row", () => {
    const task = listed("t1", "running", { updatedAt: 5, startedAt: 3, leaseUntil: 120_005 });
    expect(timeSignalOf(task)).toEqual({ view: { status: "running", times: { updatedAt: 5, completedAt: null } }, run: { startedAt: 3, leaseUntil: 120_005 } });
    expect(timeSignalOf(listed("t2", "queued", { updatedAt: 5 })).run).toEqual({ startedAt: null, leaseUntil: null });
  });

  it("times a working run, lists one that stopped answering under Idle with no clock and no activity, and counts only the live one under Running", async () => {
    const now = Date.now();
    const shown = await panel([
      listed("a", "running", { updatedAt: now - 10_000, startedAt: now - (4 * MIN + 12_000), leaseUntil: now + 100_000 }),
      listed("b", "running", { updatedAt: now - 40 * MIN, startedAt: now - 45 * MIN, leaseUntil: now - 38 * MIN }),
    ]);
    await waitFor(() => expect(within(shown).getByRole("button", { name: /^Running\s*\d+$/ }).textContent).toBe("Running1"));
    expect(within(within(shown).getByRole("list", { name: "Idle" })).getByRole("button", { name: "Asked researcher to task b" })).toBeTruthy();
    const card = (id: string) => within(shown).getByRole("button", { name: `Asked researcher to task ${id}` });
    expect(card("a").querySelector("[data-elapsed]")?.textContent).toMatch(/^4m 1[23]s$/);
    // No card draws a bar; the idle one is doing nothing, so it shows no time and no words on how it stands.
    expect(card("a").querySelector("[data-progress]")).toBeNull();
    expect(card("b").querySelector("[data-progress]")).toBeNull();
    expect(card("b").querySelector("[data-elapsed]")).toBeNull();
    expect(card("b").querySelector("[data-status]")).toBeNull();
  });

  it("never says quiet while the panel's feed is stale", async () => {
    const now = Date.now();
    const shown = await panel([listed("b", "running", { updatedAt: now - 40 * MIN, startedAt: now - 45 * MIN, leaseUntil: now - 38 * MIN })], "stopped");
    expect(within(shown).queryByText(/quiet/)).toBeNull();
    expect(shown.querySelector("[data-elapsed]")?.textContent).toMatch(/^45m/);
  });

  it("never says quiet while the board's read fails, though the conversation's feed is live", async () => {
    const now = Date.now();
    const data: StubData = {};
    const shown = await panel([listed("b", "running", { updatedAt: now - 40 * MIN, startedAt: now - 45 * MIN, leaseUntil: now - 38 * MIN })], "live", data);
    // Live, its lapsed lease reads as stopped: it is idle.
    expect(within(within(shown).getByRole("list", { name: "Idle" })).getByRole("button", { name: "Asked researcher to task b" })).toBeTruthy();
    // The board's read fails from now: its last rows stay, stale, and a lease isn't read as lapsed.
    data.boardFails = true;
    await waitFor(() => expect(within(shown).queryByRole("list", { name: "Idle" })).toBeNull(), { timeout: 3000 });
    expect(within(shown).queryByText(/quiet/)).toBeNull();
    expect(shown.querySelector("[data-elapsed]")?.textContent).toMatch(/^45m/);
  });

  it("never times a running task no lease holds (parked, or waiting on its pull request): it is idle, and its card shows no time", async () => {
    const now = Date.now();
    const shown = await panel([listed("p", "running", { updatedAt: now - 3 * 24 * 60 * MIN, startedAt: now - 72 * 60 * MIN })]);
    expect(within(shown).queryByText(/working/)).toBeNull();
    expect(within(shown).queryByRole("list", { name: "Running" })).toBeNull();
    expect(shown.querySelector("[data-elapsed]")).toBeNull();
    expect(shown.querySelector("[data-long-running]")).toBeNull();
  });

  it("says how long ago an ended task ended", async () => {
    const now = Date.now();
    const shown = await panel([listed("c", "cancelled", { updatedAt: now - 12 * MIN })]);
    fireEvent.click(within(shown).getByRole("button", { name: /^Done\s*\d+$/ }));
    expect(within(shown).getByRole("button", { name: "Asked researcher to task c" }).querySelector("[data-elapsed]")?.textContent).toBe("12m ago");
  });

  it("tags a task still open after a day Long-running, in grey: someone should look at it", async () => {
    const now = Date.now();
    const DAY = 24 * 60 * MIN;
    const shown = await panel([
      listed("stuck", "running", { updatedAt: now - 10_000, startedAt: now - (2 * DAY + 23 * 60 * MIN), leaseUntil: now + 100_000 }),
      listed("fresh", "running", { updatedAt: now - 10_000, startedAt: now - 23 * 60 * MIN, leaseUntil: now + 100_000 }),
    ]);
    const stuck = within(shown).getByRole("button", { name: "Asked researcher to task stuck" });
    expect(stuck.querySelector("[data-long-running]")?.textContent).toBe("Long-running");
    expect(stuck.querySelector("[data-elapsed]")?.textContent).toBe("2d 23h");
    // The tag says it; the clock stays running blue, since yellow is only for what waits on a person.
    expect(stuck.querySelector("[data-long-running]")?.className).toContain("text-text-2");
    expect(stuck.querySelector("[data-elapsed]")?.className).toContain("text-brand");
    // Under a day is ordinary work, however long it feels.
    expect(within(shown).getByRole("button", { name: "Asked researcher to task fresh" }).querySelector("[data-long-running]")).toBeNull();
  });
});

describe("the Long-running rule", () => {
  // A run holds it: its lease runs well past any `now` here.
  const at = (status: string, startedAt: number) => codingTask({ id: "t", status, leaseUntil: Date.now() + 60 * MIN, run: { sessionId: "r", requestId: "q", attempt: 1, startedAt } });

  it("is a day of this attempt, and only for a task still active", () => {
    const now = Date.now();
    expect(LONG_RUNNING_MS).toBe(24 * 60 * MIN);
    expect(isLongRunning(at("running", now - LONG_RUNNING_MS - 1), now)).toBe(true);
    expect(isLongRunning(at("running", now - LONG_RUNNING_MS + 1), now)).toBe(false);
    // A task that ended is over, not long-running, however long it took.
    expect(isLongRunning(at("done", now - 3 * LONG_RUNNING_MS), now)).toBe(false);
    // A retry times itself: its earlier attempts don't make it long-running.
    const retried = codingTask({ id: "t", status: "running", leaseUntil: now + MIN, startedAt: now - 3 * LONG_RUNNING_MS, run: { sessionId: "r", requestId: "q", attempt: 2, startedAt: now - MIN } });
    expect(isLongRunning(retried, now)).toBe(false);
  });

  it("tags a task waiting on you past a day, the stall it exists to surface; never one that is idle, which is just waiting", () => {
    // A review that has waited 72h on you is the case that asked for the tag; "active" has to include it.
    const now = Date.now();
    const started = { sessionId: "r", requestId: "q", attempt: 1, startedAt: now - 3 * LONG_RUNNING_MS };
    const waiting = codingTask({ id: "t", status: "running", run: started, asks: [hold("review", "Review the change", { taskId: "t" })] });
    expect(isLongRunning(waiting, now)).toBe(true);
    // Queued, or kept open with no run on it: nothing works on it, so it is idle and no clock or tag says otherwise.
    expect(isLongRunning(codingTask({ id: "t", status: "queued", run: started }), now)).toBe(false);
    expect(isLongRunning(codingTask({ id: "t", status: "in_progress", run: started }), now)).toBe(false);
  });
});

describe("a task card's elapsed time", () => {
  it("keeps two units at most and reads days past a day, never hours in the dozens", () => {
    expect(elapsedText(42_000)).toBe("42s");
    expect(elapsedText(2 * MIN + 23_000)).toBe("2m 23s");
    expect(elapsedText(63 * MIN)).toBe("1h 3m");
    expect(elapsedText(71 * 60 * MIN + 24 * MIN)).toBe("2d 23h");
  });
});
