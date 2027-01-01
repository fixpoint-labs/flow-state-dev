/**
 * A coding task whose run opened a pull request is done when that pull
 * request merges (FIX-2578), with `awaitPullRequests` on.
 *
 * Driven through the claim gate on a board read from the claim (`./claim-host`):
 * a real board, real fenced settlement and a real git checkout. The harness is
 * the host's scripted stub, and `gh` is a stub on `PATH` that answers from a
 * state the test sets: the branch check finds pull request 7 on the run's
 * branch, so it lands on the session's record stamped with the run's request,
 * and a read of `repos/acme/app/pulls/7` says what the test says its state is.
 *
 * What a person relies on: while the pull request is open the task stays
 * open, waiting on it, and takes their line as one more run on the same
 * session; once it merges the task completes, and once it is closed unmerged
 * it cancels, with no run when only the pull request's own news woke it; a
 * line a person sent is always answered by a run first (FIX-2884), never taken
 * and dropped; and while GitHub can't be read nothing settles it either way.
 */
import { execFileSync } from "node:child_process";
import { chmodSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { OBSERVED_PULL_REQUESTS, pullRequestKey, writePullRequests, type PullRequestCollection } from "@flow-state-dev/core/harness";
import { keepBytesForUser } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { untakenSteers } from "@flow-state-dev/orchestration/internal";
import { openHolds, type Task } from "@flow-state-dev/orchestration/tasks";
import { CLOSED_WITHOUT_MERGING, pullRequestWait, runTopic } from "../src";
import { runTaskBoardSegment } from "../src/workspace";
import { CONVERSATIONS, PHASE, claimHost, cleanUpHosts, messageOf, type HarnessStep } from "./claim-host";

const PR_7 = pullRequestKey({ host: "github.com", owner: "acme", name: "app", number: 7 });

/** What the stub `gh` answers: which pull requests the branch has, each one's state, and whether reads fail. */
interface GhState {
  listed: number[];
  states: Record<number, "open" | "merged" | "closed">;
  fail?: boolean;
  /** A file the stub waits for before it answers a pull request's read: the read is in flight until the test writes it. */
  gate?: string;
}

const PATH = process.env.PATH;
let bin: string;
let ghState: string;
let ghLog: string;

const setGh = (state: GhState) => writeFileSync(ghState, JSON.stringify(state));
/** The reads of one pull request the stub answered (not the branch listings). */
const prReads = () =>
  readFileSync(ghLog, "utf8")
    .split("\n")
    .filter((line) => /\/pulls\/\d+$/.test(line));

beforeAll(() => {
  bin = mkdtempSync(join(tmpdir(), "harness-manager-await-prs-"));
  ghState = join(bin, "state.json");
  ghLog = join(bin, "calls.log");
  writeFileSync(ghLog, "");
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env node
const fs = require("node:fs");
const path = process.argv[process.argv.length - 1];
fs.appendFileSync(${JSON.stringify(ghLog)}, path + "\\n");
const state = JSON.parse(fs.readFileSync(${JSON.stringify(ghState)}, "utf8"));
const url = (n) => "https://github.com/acme/app/pull/" + n;
if (path.includes("/pulls?")) {
  process.stdout.write(JSON.stringify(state.listed.map((n) => ({
    number: n, html_url: url(n), title: "Pull request " + n, state: "open", draft: false, merged_at: null,
    created_at: new Date().toISOString(), head: { ref: "b" },
  }))));
  process.exit(0);
}
const read = /pulls\\/(\\d+)$/.exec(path);
if (read !== null) {
  if (state.gate) while (!fs.existsSync(state.gate)) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  if (state.fail) { process.stderr.write("gh: not logged in\\n"); process.exit(1); }
  const n = Number(read[1]);
  const s = state.states[n] ?? "open";
  process.stdout.write(JSON.stringify({
    number: n, html_url: url(n), title: "Pull request " + n,
    state: s === "open" ? "open" : "closed", merged: s === "merged",
    merged_at: s === "merged" ? "2026-11-07T00:00:00Z" : null,
    head: { ref: "b", sha: "abc", repo: { full_name: "acme/app" } }, base: { repo: { full_name: "acme/app" } },
  }));
  process.exit(0);
}
process.stderr.write("unexpected gh call: " + path + "\\n");
process.exit(1);
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  process.env.PATH = `${bin}${delimiter}${PATH ?? ""}`;
});

afterEach(() => writeFileSync(ghLog, ""));

afterAll(() => {
  process.env.PATH = PATH;
  rmSync(bin, { recursive: true, force: true });
  cleanUpHosts();
});

const AT = { ledgerId: CONVERSATIONS, partition: "conv-a" } as const;

type Lab = ReturnType<typeof claimHost>;

/** A host whose manager waits on pull requests, with task t1 filed. */
async function waitingLab(options: { manager?: Record<string, unknown> } = {}): Promise<Lab> {
  const lab = claimHost({ mode: "claim", manager: { awaitPullRequests: true, ...options.manager } });
  await lab.seed({ ...AT, id: "t1", goal: "fix the bug", input: {} });
  return lab;
}

const run = async (lab: Lab) => {
  const attempt = await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
  expect(attempt.result.error, messageOf(attempt.result.error)).toBeUndefined();
  return attempt.result as { output?: unknown; items?: Array<{ type?: string; content?: unknown; message?: unknown }> };
};
const row = (lab: Lab) => lab.row(CONVERSATIONS, "t1", "conv-a");
/** A person's line typed in the task's session. */
const line = (lab: Lab, message: string) => lab.act("line", { ...AT, id: "t1", message });
/** The pull request's own news reaching the task's wait from outside, as a followed pull request's close does. */
const deliver = (lab: Lab, message: string) => lab.act("deliver", { ...AT, id: "t1", message });
/** The task's run record: the coding session it confirmed is what a later message to the task resumes. */
const record = (lab: Lab) => lab.record(runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t1", PHASE));
const statusText = (result: { items?: unknown[] }) => JSON.stringify(result.items ?? []);
/** The wait's pull requests, as a screen reads them. */
const waitedOn = (task: Task) => pullRequestWait(task)?.pullRequests.map((pr) => pr.number);

describe("a coding task whose run opened a pull request", () => {
  it("waits on the pull request instead of completing, on one external hold naming it", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = claimHost({ mode: "claim", manager: { awaitPullRequests: true } });
    await lab.seed({ ...AT, id: "t1", goal: "fix the bug", input: {} });

    const first = await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(first.result.error, messageOf(first.result.error)).toBeUndefined();

    const row = await lab.row(CONVERSATIONS, "t1", "conv-a");
    // Not done: the work is a pull request nobody merged yet.
    expect(row.status).toBe("waiting");
    expect(row.leaseUntil ?? undefined).toBeUndefined();
    const holds = openHolds(row);
    expect(holds).toHaveLength(1);
    expect(holds[0]).toMatchObject({
      actor: "system",
      ask: { kind: "external" },
      source: { kind: "task", closedBy: [{ by: "event", event: "pull-request", key: PR_7 }] },
    });
    expect(holds[0]).not.toHaveProperty("midway");
    // A screen reads the wait back as one line: the pull request it waits on.
    expect(waitedOn(row)).toEqual([7]);
  }, 60_000);

  it("with the option off, completes as it does today: the control", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = claimHost({ mode: "claim" });
    await lab.seed({ ...AT, id: "t1", goal: "fix the bug", input: {} });
    await run(lab);
    const done = await row(lab);
    expect(done.status).toBe("done");
    expect(openHolds(done)).toEqual([]);
    // Nothing asked GitHub about the pull request itself.
    expect(prReads()).toEqual([]);
  }, 60_000);

  it("a run that opened no pull request settles as today, with the option on", async () => {
    setGh({ listed: [], states: {} });
    const lab = await waitingLab();
    await run(lab);
    expect((await row(lab)).status).toBe("done");
    expect(prReads()).toEqual([]);
  }, 60_000);

  it("a line while the pull request is open is one more run on the same attempt and session, and the task waits again", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);

    expect(await line(lab, "fix the lint")).toMatchObject({ output: null });
    const woken = await row(lab);
    // The line ended the wait and owes the same attempt a turn: nothing else moved.
    expect(openHolds(woken)).toEqual([]);
    expect(woken).toMatchObject({ status: "queued", attempts: 1, turnOwed: true });

    await run(lab);
    expect(lab.seen).toHaveLength(2);
    // The same coding session and checkout, the line reaching the run as news on its pull request.
    expect(lab.seen[1]!.resume).toBe("sess_1");
    expect(lab.seen[1]!.cwd).toBe(lab.seen[0]!.cwd);
    expect(lab.seen[1]!.prompt).toContain("News on your pull request");
    expect(lab.seen[1]!.prompt).toContain("fix the lint");
    // Not shown as a question answered: nothing asked it.
    expect(lab.seen[1]!.prompt).not.toContain("ANSWERED:");
    const again = await row(lab);
    expect(again).toMatchObject({ status: "waiting", attempts: 1 });
    expect(openHolds(again).map((hold) => hold.ask.kind)).toEqual(["external"]);
    expect(waitedOn(again)).toEqual([7]);
    expect(untakenSteers(again)).toEqual([]);
  }, 60_000);

  it("a steer from the board while the pull request is open wakes the wait as a line does: one more run on the same session", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);

    expect((await lab.act("steer", { ...AT, id: "t1", message: "fix the lint" })).output).toMatchObject({ outcome: "recorded" });
    const woken = await row(lab);
    // Never left behind a wait only an event ends, untaken.
    expect(openHolds(woken)).toEqual([]);
    expect(woken).toMatchObject({ status: "queued", attempts: 1, turnOwed: true });

    await run(lab);
    expect(lab.seen).toHaveLength(2);
    expect(lab.seen[1]!.resume).toBe("sess_1");
    expect(lab.seen[1]!.prompt).toContain("fix the lint");
    expect(untakenSteers(await row(lab))).toEqual([]);
  }, 60_000);

  it("merged: the pull request's own news completes the task with the pull request on its output, and no harness run", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);

    setGh({ listed: [7], states: { 7: "merged" } });
    expect((await deliver(lab, "Pull request #7 was merged.")).output).toMatchObject({ outcome: "recorded" });
    const result = await run(lab);

    expect(lab.seen).toHaveLength(1);
    const done = await row(lab);
    expect(done.status).toBe("done");
    expect(done.attempts).toBe(1);
    expect(done.output).toMatchObject({
      sessionId: "sess_1",
      answer: "done",
      pullRequests: [{ number: 7, state: "merged", url: "https://github.com/acme/app/pull/7" }],
    });
    expect(result.output).toMatchObject({ pullRequests: [{ number: 7, state: "merged" }] });
    // The wake's news is taken with it: nothing is left owed on the finished task.
    expect(untakenSteers(done)).toEqual([]);
    // The coding session the run confirmed stays on its record, so a later message to the finished task can resume it.
    expect((await record(lab))?.sessionId).toBe("sess_1");
  }, 60_000);

  it("merged: a person's line is answered by one more run, told the pull request merged, and then the task completes", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);

    setGh({ listed: [7], states: { 7: "merged" } });
    await line(lab, "Is the PR still open?");
    await run(lab);

    // Never taken and dropped: the words reach the same session, which is told what became of the pull request.
    expect(lab.seen).toHaveLength(2);
    expect(lab.seen[1]!.resume).toBe("sess_1");
    expect(lab.seen[1]!.prompt).toContain("Is the PR still open?");
    expect(lab.seen[1]!.prompt).toContain("Pull request #7 has merged.");
    expect(lab.seen[1]!.prompt).not.toContain("which is still open");
    const done = await row(lab);
    expect(done.status).toBe("done");
    expect(done.attempts).toBe(1);
    expect(done.output).toMatchObject({ pullRequests: [{ number: 7, state: "merged" }] });
    expect(untakenSteers(done)).toEqual([]);
  }, 60_000);

  it("merged: a steer from the task's Steer box is answered by a run too, as a line is", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);

    setGh({ listed: [7], states: { 7: "merged" } });
    expect((await lab.act("steer", { ...AT, id: "t1", message: "did it land?" })).output).toMatchObject({ outcome: "recorded" });
    await run(lab);

    expect(lab.seen).toHaveLength(2);
    expect(lab.seen[1]!.prompt).toContain("did it land?");
    expect((await row(lab)).status).toBe("done");
  }, 60_000);

  it("closed without merging: the pull request's own news cancels the task with the reason, and no harness run", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);

    setGh({ listed: [7], states: { 7: "closed" } });
    await deliver(lab, "Pull request #7 was closed.");
    await run(lab);

    expect(lab.seen).toHaveLength(1);
    const ended = await row(lab);
    // Not completed: the filer would read that as the work delivered (D2).
    expect(ended.status).toBe("cancelled");
    expect(JSON.stringify(ended)).toContain(CLOSED_WITHOUT_MERGING);
    expect(openHolds(ended)).toEqual([]);
    expect((await record(lab))?.sessionId).toBe("sess_1");
  }, 60_000);

  it("closed without merging: a person's line is answered by a run, told it was closed, and then the task cancels", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);

    setGh({ listed: [7], states: { 7: "closed" } });
    await line(lab, "closed it, why?");
    await run(lab);

    expect(lab.seen).toHaveLength(2);
    expect(lab.seen[1]!.prompt).toContain("closed it, why?");
    expect(lab.seen[1]!.prompt).toContain("Pull request #7 was closed without merging.");
    const ended = await row(lab);
    expect(ended.status).toBe("cancelled");
    expect(JSON.stringify(ended)).toContain(CLOSED_WITHOUT_MERGING);
  }, 60_000);

  it("a line typed while the settle reads the pull request is not lost: it wakes the wait, and runs", async () => {
    const gate = join(bin, "gate");
    rmSync(gate, { force: true });
    setGh({ listed: [7], states: { 7: "open" }, gate });
    const lab = await waitingLab();
    const first = lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    // The settle's read of pull request 7 is in flight: the steer checks before the settle have run.
    while (prReads().length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
    expect(await line(lab, "also fix the lint")).toMatchObject({ output: null });
    writeFileSync(gate, "");
    const settled = await first;
    expect(settled.result.error, messageOf(settled.result.error)).toBeUndefined();

    // The wait the settle opened is already answered by the line, so the same attempt is owed a turn.
    const owed = await row(lab);
    expect(openHolds(owed)).toEqual([]);
    expect(owed).toMatchObject({ status: "queued", attempts: 1, turnOwed: true });

    setGh({ listed: [7], states: { 7: "open" } });
    await run(lab);
    expect(lab.seen).toHaveLength(2);
    expect(lab.seen[1]!.resume).toBe("sess_1");
    expect(lab.seen[1]!.prompt).toContain("also fix the lint");
    const again = await row(lab);
    expect(openHolds(again).map((hold) => hold.ask.kind)).toEqual(["external"]);
    expect(untakenSteers(again)).toEqual([]);
  }, 60_000);

  it("merged: a line typed while the wake reads the pull request is answered by a run, never taken with the settle", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);

    // The merge's own news wakes the wait; while the wake reads #7 from GitHub, the person asks about it.
    const gate = join(bin, "gate");
    rmSync(gate, { force: true });
    setGh({ listed: [7], states: { 7: "merged" }, gate });
    await deliver(lab, "Pull request #7 was merged.");
    const woken = lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    while (prReads().length === 0) await new Promise((resolve) => setTimeout(resolve, 20));
    await line(lab, "did it merge cleanly?");
    writeFileSync(gate, "");
    const result = await woken;
    expect(result.result.error, messageOf(result.result.error)).toBeUndefined();

    expect(lab.seen).toHaveLength(2);
    expect(lab.seen[1]!.prompt).toContain("did it merge cleanly?");
    expect(lab.seen[1]!.prompt).toContain("Pull request #7 has merged.");
    const done = await row(lab);
    expect(done.status).toBe("done");
    expect(untakenSteers(done)).toEqual([]);
  }, 60_000);

  it("merged, with reviewChanges on: the answer turn completes the task, and asks for no review of the merged work", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = claimHost({
      mode: "claim",
      // The answer turn leaves a commit on the branch: with the pull request merged there is nothing left to review it on.
      script: [{ answer: "Opened PR #7." }, { commits: 1, answer: "Yes, #7 merged." }],
      manager: { awaitPullRequests: true, reviewChanges: true },
      durable: true,
    });
    await lab.seed({ ...AT, id: "t1", goal: "fix the bug", input: {} });
    await run(lab);
    // The task waits on its pull request.
    const first = await row(lab);
    expect(openHolds(first).map((hold) => hold.ask.kind)).toEqual(["external"]);

    setGh({ listed: [7], states: { 7: "merged" } });
    await line(lab, "Is the PR still open?");
    await run(lab);

    expect(lab.seen).toHaveLength(2);
    const done = await row(lab);
    // Not held on a review: the work is the merged pull request, and the turn only answered the person.
    expect(openHolds(done)).toEqual([]);
    expect(done.status).toBe("done");
    expect(done.output).toMatchObject({ pullRequests: [{ number: 7, state: "merged" }] });
  }, 60_000);

  it("one merged and one closed: completes, the closed one noted on the output", async () => {
    setGh({ listed: [7, 8], states: { 7: "open", 8: "open" } });
    const lab = await waitingLab();
    await run(lab);
    expect(waitedOn(await row(lab))).toEqual([7, 8]);

    setGh({ listed: [7, 8], states: { 7: "merged", 8: "closed" } });
    await deliver(lab, "merged one, dropped the other");
    await run(lab);

    expect(lab.seen).toHaveLength(1);
    const done = await row(lab);
    // Some work landed, so it is done; the dropped one is said, not hidden.
    expect(done.status).toBe("done");
    expect((done.output as { pullRequests: unknown[] }).pullRequests).toEqual([
      expect.objectContaining({ number: 7, state: "merged" }),
      expect.objectContaining({ number: 8, state: "closed" }),
    ]);
  }, 60_000);

  it("one still open beside a merged one: the line runs, and the task waits again", async () => {
    setGh({ listed: [7, 8], states: { 7: "open", 8: "open" } });
    const lab = await waitingLab();
    await run(lab);
    setGh({ listed: [7, 8], states: { 7: "merged", 8: "open" } });
    await line(lab, "one is in");
    await run(lab);
    expect(lab.seen).toHaveLength(2);
    expect((await row(lab)).status).toBe("waiting");
    const first = await row(lab);
    expect(openHolds(first).map((hold) => hold.ask.kind)).toEqual(["external"]);
  }, 60_000);

  it("unreadable (gh signed out): the line runs, the task waits again with a status note, and nothing settles it", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);

    setGh({ listed: [7], states: { 7: "merged" }, fail: true });
    await line(lab, "is it in?");
    const result = await run(lab);

    // Neither merged nor closed is believed without a read.
    expect(lab.seen).toHaveLength(2);
    const still = await row(lab);
    expect(still.status).toBe("waiting");
    expect(openHolds(still).map((hold) => hold.ask.kind)).toEqual(["external"]);
    expect(statusText(result)).toContain("couldn't be read from GitHub");
    expect(statusText(result)).toContain("not logged in");
  }, 60_000);

  it("the first settle decides over the task's closed pull requests too: all closed before the run ended cancels it", async () => {
    setGh({ listed: [7], states: { 7: "closed" } });
    const lab = await waitingLab();
    await run(lab);
    const ended = await row(lab);
    expect(ended.status).toBe("cancelled");
    expect(JSON.stringify(ended)).toContain(CLOSED_WITHOUT_MERGING);
  }, 60_000);

  it("the first settle completes a task whose pull request already merged, with it on the output", async () => {
    setGh({ listed: [7], states: { 7: "merged" } });
    const lab = await waitingLab();
    await run(lab);
    const done = await row(lab);
    expect(done.status).toBe("done");
    expect(done.output).toMatchObject({ pullRequests: [{ number: 7, state: "merged" }] });
  }, 60_000);

  it("survives a restart: the wait and its pull request are persisted, and a merge then completes it on the new host", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const before = await waitingLab();
    await run(before);

    // A new engine and manager over the same stores and checkouts: nothing in memory carries over.
    const after = claimHost({ mode: "claim", manager: { awaitPullRequests: true }, restartOf: { dir: before.dir, stores: before.stores } });
    const kept = await row(after);
    expect(openHolds(kept).map((hold) => [hold.actor, hold.ask.kind])).toEqual([["system", "external"]]);
    expect(waitedOn(kept)).toEqual([7]);

    setGh({ listed: [7], states: { 7: "merged" } });
    await deliver(after, "Pull request #7 was merged.");
    await run(after);
    expect(after.seen).toHaveLength(0);
    expect((await row(after)).status).toBe("done");
  }, 60_000);

  it("a cancel while it waits leaves nothing open, and no run starts", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);
    await lab.act("cancel", { ...AT, id: "t1" });
    const cancelled = await row(lab);
    expect(cancelled.status).toBe("cancelled");
    expect(openHolds(cancelled)).toEqual([]);
    expect(pullRequestWait(cancelled)).toBeNull();
    await expect(lab.runAttempt(CONVERSATIONS, "t1", "conv-a")).rejects.toThrow(/not claimable/);
    expect(lab.seen).toHaveLength(1);
  }, 60_000);
});

// FIX-2579.
describe("a run that opened its own pull request", () => {
  /**
   * The run opens pull request 9 itself, from a branch it named after a push
   * under the run's own branch was refused: the session's record holds it,
   * stamped with this request, as the recorder writes an agent's own create call.
   */
  const opensItsOwnPullRequest = async (ctx: BlockContext) => {
    const record = (ctx.resources as Record<string, unknown>)[OBSERVED_PULL_REQUESTS] as PullRequestCollection;
    await writePullRequests(
      record,
      [{ host: "github.com", owner: "acme", name: "app", number: 9, url: "https://github.com/acme/app/pull/9", branch: "feat/renamed", state: "open" }],
      { source: "tool", requestId: ctx.request.identity.id },
    );
  };

  it("waits on its pull request: the pull request is the outcome, not the run's last message", async () => {
    // The branch check finds nothing on the run's own branch: only the run's own create call recorded it.
    setGh({ listed: [], states: { 9: "open" } });
    const lab = claimHost({
      mode: "claim",
      script: [{ commits: 1, answer: "Pushed under feat/renamed and opened PR #9.", during: opensItsOwnPullRequest }],
      manager: { awaitPullRequests: true },
    });
    await lab.seed({ ...AT, id: "t1", goal: "align the task info to the flyout", input: {} });
    await run(lab);

    const waiting = await row(lab);
    // Not Failed, and not on a person: the task waits on its pull request.
    expect(waiting.status).toBe("waiting");
    expect(waiting.feedback ?? undefined).toBeUndefined();
    expect(openHolds(waiting).map((hold) => [hold.actor, hold.ask.kind])).toEqual([["system", "external"]]);
    expect(waitedOn(waiting)).toEqual([9]);
  }, 60_000);
});

// FIX-3444.
describe("a coding task started on a pull request that is already open", () => {
  const BRANCH = "feat/earlier";
  const PR_9 = { number: 9, url: "https://github.com/acme/app/pull/9", branch: BRANCH, baseRef: `origin/${BRANCH}` };

  /** Task t1 names pull request 9; `step` is its run, handed its checkout's git, which may push there itself as its brief says. */
  async function startedLab(step: Omit<HarnessStep, "during"> & { during?: (git: (...args: string[]) => string, ctx: BlockContext) => unknown }, reviewed = true): Promise<Lab> {
    // The run's own branch has no pull request, so the branch check finds none.
    setGh({ listed: [], states: { 9: "open" } });
    const { during, ...rest } = step;
    const lab: Lab = claimHost({
      mode: "claim",
      upstream: true,
      durable: true,
      script: [{ ...rest, ...(during === undefined ? {} : { during: async (ctx) => await during(gitIn(lab.seen.at(-1)!.cwd), ctx) }) }],
      manager: {
        awaitPullRequests: true,
        reviewChanges: reviewed,
        pullRequestOf: (input: unknown) => (input as { pullRequest?: number }).pullRequest,
      },
      workspace: (host) => ({
        ...host,
        pullRequestStart: async (at) => {
          gitIn(at)("push", "-q", "origin", `HEAD:refs/heads/${BRANCH}`);
          gitIn(at)("fetch", "-q", "origin");
          return PR_9;
        },
        landWays: async () => ["pull-request"],
        existingPullRequest: async () => ({ url: PR_9.url, number: 9, branch: BRANCH, tip: "pushed" }),
      }),
    });
    await lab.seed({ ...AT, id: "t1", goal: "finish #9", input: { pullRequest: 9 } });
    return lab;
  }

  const gitIn = (cwd: string) => (...args: string[]) =>
    execFileSync("git", ["-c", "user.email=me@example.test", "-c", "user.name=Me", ...args], { cwd, encoding: "utf8", stdio: "pipe" }).trim();
  const push = (git: (...args: string[]) => string, what = "HEAD") => git("push", "-q", "origin", `${what}:refs/heads/${BRANCH}`);

  it("waits on that pull request when the run pushed there itself, rather than completing while it is open", async () => {
    const lab = await startedLab({ commits: 1, during: (git) => push(git) });
    await run(lab);
    const waiting = await row(lab);
    expect(waiting.status, waiting.feedback ?? undefined).toBe("waiting");
    expect(waitedOn(waiting)).toEqual([9]);
  }, 60_000);

  it("waits on it when an earlier task of the session recorded it first", async () => {
    const lab = await startedLab({
      commits: 1,
      during: async (git, ctx) => {
        push(git);
        const recorded = (ctx.resources as Record<string, unknown>)[OBSERVED_PULL_REQUESTS] as PullRequestCollection;
        await writePullRequests(recorded, [{ host: "github.com", owner: "acme", name: "app", number: 9, url: PR_9.url, state: "open" }], {
          source: "tool",
          requestId: "req_an_earlier_task",
        });
      },
    });
    await run(lab);
    expect(waitedOn(await row(lab))).toEqual([9]);
  }, 60_000);

  it("waits on it when only some of the run's commits were pushed", async () => {
    const lab = await startedLab({ commits: 2, during: (git) => push(git, "HEAD~1") }, false);
    await run(lab);
    expect(waitedOn(await row(lab))).toEqual([9]);
  }, 60_000);

  it("completes when none of its commits reached the pull request, even one that moved on: its merge would not be this task's work", async () => {
    const lab = await startedLab(
      { commits: 1, during: (git) => push(git, git("commit-tree", "HEAD~1^{tree}", "-p", "HEAD~1", "-m", "Someone else's")) },
      false,
    );
    await run(lab);
    const done = await row(lab);
    expect(done.status, JSON.stringify(done.holds)).toBe("done");
    expect(done.output).toMatchObject({ commits: 1, pullRequests: null });
  }, 60_000);

  it("completes when the run changed nothing: a question about a pull request doesn't wait for its merge", async () => {
    const lab = await startedLab({ answer: "The check fails on a missing import." });
    await run(lab);
    expect((await row(lab)).status).toBe("done");
  }, 60_000);
});

// FIX-2900, FIX-2997.
/**
 * A message on a task whose pull request merged or closed is answered read-only:
 * the manager feeds the harness `access: "read-only"`, on that wake and on a
 * retry of it, and runs no harness that doesn't list it can hold a run there.
 * Every other turn, an unreadable wake included, asks `"full"`, which narrows
 * nothing: on a place that sets no level, the harness is fed nothing.
 */
describe("the access a coding run is fed", () => {
  it("a first turn is fed nothing on a place that sets no level", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);
    expect(lab.seen.map((seen) => seen.access)).toEqual([undefined]);
  }, 60_000);

  it("merged: the run that answers a message is fed read-only", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);
    setGh({ listed: [7], states: { 7: "merged" } });
    await line(lab, "Add a line to the README and push it.");
    await run(lab);
    expect(lab.seen.map((seen) => seen.access)).toEqual([undefined, "read-only"]);
    // The run is told why it can't change anything, so it explains instead of trying.
    expect(lab.seen[1]!.prompt).toContain("read-only");
    expect((await row(lab)).status).toBe("done");
  }, 60_000);

  it("closed without merging: the run that answers a message is fed read-only", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);
    setGh({ listed: [7], states: { 7: "closed" } });
    await line(lab, "closed it, why?");
    await run(lab);
    expect(lab.seen.map((seen) => seen.access)).toEqual([undefined, "read-only"]);
  }, 60_000);

  it("open: a line's run is fed nothing, as before", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);
    await line(lab, "also fix the lint");
    await run(lab);
    expect(lab.seen.map((seen) => seen.access)).toEqual([undefined, undefined]);
  }, 60_000);

  it("unreadable: a line's run is fed nothing, as before", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = await waitingLab();
    await run(lab);
    setGh({ listed: [7], states: { 7: "merged" }, fail: true });
    await line(lab, "is it in?");
    await run(lab);
    expect(lab.seen.map((seen) => seen.access)).toEqual([undefined, undefined]);
    expect((await record(lab))?.wakeNews).toBeNull();
  }, 60_000);

  it("merged: a retry of the answer turn after its run failed is read-only too, the message still under the settled lead", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = claimHost({
      mode: "claim",
      script: [{ answer: "Opened PR #7." }, { throws: "the answer turn's run failed" }, { answer: "It merged; a change needs a new task." }],
      manager: { awaitPullRequests: true },
    });
    await lab.seed({ ...AT, id: "t1", goal: "fix the bug", input: {} });
    await run(lab);
    setGh({ listed: [7], states: { 7: "merged" } });
    await line(lab, "Add a line to the README and push it.");
    // The wake's run throws: the try fails, and the task goes back for a retry.
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect((await row(lab)).status).toBe("queued");
    await run(lab);

    expect(lab.seen.map((seen) => seen.access)).toEqual([undefined, "read-only", "read-only"]);
    // Not under "follow them": the retry shows the words under the lead that says the pull request merged.
    expect(lab.seen[2]!.prompt).toContain("Pull request #7 has merged.");
    expect(lab.seen[2]!.prompt).not.toContain("They are part of the task: follow them.");
    const done = await row(lab);
    expect(done.status).toBe("done");
    expect(done.output).toMatchObject({ pullRequests: [{ number: 7, state: "merged" }] });
  }, 60_000);

  it("a harness that doesn't list read-only gets no run on a merged pull request, and the task completes with a note", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = claimHost({ mode: "claim", enforcesAccess: [], manager: { awaitPullRequests: true } });
    await lab.seed({ ...AT, id: "t1", goal: "fix the bug", input: {} });
    await run(lab);
    setGh({ listed: [7], states: { 7: "merged" } });
    await line(lab, "Add a line to the README and push it.");
    const result = await run(lab);

    expect(lab.seen).toHaveLength(1);
    const done = await row(lab);
    expect(done.status).toBe("done");
    expect(done.output).toMatchObject({ pullRequests: [{ number: 7, state: "merged" }] });
    expect(untakenSteers(done)).toEqual([]);
    expect(statusText(result)).toContain("start a new task");
  }, 60_000);

  it("a harness that lists no level still runs on an open pull request, fed nothing", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = claimHost({ mode: "claim", enforcesAccess: [], manager: { awaitPullRequests: true } });
    await lab.seed({ ...AT, id: "t1", goal: "fix the bug", input: {} });
    await run(lab);
    await line(lab, "also fix the lint");
    await run(lab);
    expect(lab.seen.map((seen) => seen.access)).toEqual([undefined, undefined]);
  }, 60_000);
});

// FIX-3461 D3. While a pull request is open, this copy is the only place its task's words, checks and screenshots can be read.
describe("a task's result, kept until its next run finishes", () => {
  const CHECK = { command: "pnpm test", exitCode: 0, timedOut: false, skipped: false, durationMs: 5, tail: "ok" };
  /** A manager whose every finished run reports a check and one new screenshot, over a scripted harness. */
  const shootingLab = (script: HarnessStep[]) => {
    let shot = 0;
    return claimHost({
      mode: "claim",
      script,
      manager: {
        awaitPullRequests: true,
        mode: {
          name: PHASE,
          instructions: (run: { task: { goal: string } }) => run.task.goal,
          doneWhen: {
            check: async (run: { ctx: object }) => {
              const [file] = await keepBytesForUser(run.ctx, [{ bytes: new TextEncoder().encode(`shot ${++shot}`), mediaType: "image/png" }]);
              return { done: true, checks: [CHECK], screenshots: { screens: [{ name: "page", change: "added", before: null, after: file!.data }], leftOut: 0, problem: null } };
            },
          },
        },
      },
    });
  };
  const seed = (lab: Lab, id: string, more: Record<string, unknown> = {}) => lab.seed({ ...AT, id, goal: "fix the bug", input: {}, ...more });
  const turn = async (lab: Lab, id = "t1") => (await lab.runAttempt(CONVERSATIONS, id, "conv-a")).result;
  const result = (lab: Lab, id = "t1") => lab.result(CONVERSATIONS, id, "conv-a");
  const shotOf = (kept: Awaited<ReturnType<typeof result>>) => kept!.screenshots!.screens[0]!.after!;

  it("shows the run's words, checks and screenshots while the pull request is open, and drops the images alone when it merges", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = shootingLab([{ answer: "Fixed the total." }]);
    await seed(lab, "t1");
    await turn(lab);

    const open = await result(lab);
    expect(open).toMatchObject({ answer: "Fixed the total.", checks: [CHECK] });
    expect(await lab.holdsFiles([shotOf(open)])).toEqual([true]);

    setGh({ listed: [7], states: { 7: "merged" } });
    await deliver(lab, "Pull request #7 was merged.");
    await turn(lab);
    expect((await row(lab)).status).toBe("done");
    expect(await result(lab)).toMatchObject({ answer: "Fixed the total.", checks: [CHECK], screenshots: null });
    expect(await lab.holdsFiles([shotOf(open)])).toEqual([false]);
  }, 60_000);

  it("drops them when the pull request closes unmerged, which cancels the task", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = shootingLab([]);
    await seed(lab, "t1");
    await turn(lab);
    const shot = shotOf(await result(lab));
    setGh({ listed: [7], states: { 7: "closed" } });
    await deliver(lab, "Pull request #7 was closed.");
    await turn(lab);
    expect((await row(lab)).status).toBe("cancelled");
    expect(await lab.holdsFiles([shot])).toEqual([false]);
  }, 60_000);

  // A teammate's own cancel is told to nobody, so nothing else would ever delete that task's images.
  it("drops those of a task cancelled with nobody told, when the board's next run finishes, and no open task's", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = shootingLab([]);
    for (const id of ["t1", "t2", "t3"]) await seed(lab, id);
    await turn(lab, "t1");
    await turn(lab, "t2");
    const [cancelled, open] = [shotOf(await result(lab, "t1")), shotOf(await result(lab, "t2"))];
    await lab.act("cancel", { ...AT, id: "t1" });
    expect(await lab.holdsFiles([cancelled, open])).toEqual([true, true]);
    await turn(lab, "t3");
    expect(await lab.holdsFiles([cancelled, open])).toEqual([false, true]);
    expect((await result(lab, "t1"))!.answer).not.toBeNull();
  }, 60_000);

  it("replaces them with the next finished run's, and a run that fails leaves the last finished one's", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = shootingLab([{ answer: "First." }, { answer: "Second." }, { throws: "the harness failed" }]);
    await seed(lab, "t1");
    await turn(lab);
    const first = shotOf(await result(lab));
    await line(lab, "change the label");
    await turn(lab);
    const second = await result(lab);
    expect(second).toMatchObject({ answer: "Second." });
    // One run's set is kept, never two.
    expect(await lab.holdsFiles([first, shotOf(second)])).toEqual([false, true]);

    await line(lab, "and the colour");
    await turn(lab);
    expect(lab.seen).toHaveLength(3);
    expect(await row(lab)).toMatchObject({ status: "queued", feedback: expect.stringContaining("the harness failed") });
    expect(await result(lab)).toEqual(second);
    expect(await lab.holdsFiles([shotOf(second)])).toEqual([true]);
  }, 60_000);

  it("belongs to one task: a follow-up shares the run record and leaves its first task's words", async () => {
    setGh({ listed: [7], states: { 7: "merged" } });
    const lab = shootingLab([{ answer: "The first task." }, { answer: "The follow-up." }]);
    await seed(lab, "t1");
    await turn(lab);
    await seed(lab, "t2", { followUpOf: "t1" });
    await turn(lab, "t2");
    expect([(await result(lab))?.answer, (await result(lab, "t2"))?.answer]).toEqual(["The first task.", "The follow-up."]);
  }, 60_000);

  it("ending one task never deletes another's screenshots", async () => {
    setGh({ listed: [7], states: { 7: "open" } });
    const lab = shootingLab([]);
    await seed(lab, "t1");
    await seed(lab, "t2");
    await turn(lab);
    await turn(lab, "t2");
    const shots = [shotOf(await result(lab)), shotOf(await result(lab, "t2"))];
    setGh({ listed: [7], states: { 7: "closed" } });
    await lab.act("deliver", { ...AT, id: "t2", message: "Pull request #7 was closed." });
    await turn(lab, "t2");
    expect(await lab.holdsFiles(shots)).toEqual([true, false]);
  }, 60_000);
});
