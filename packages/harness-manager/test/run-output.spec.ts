/**
 * What a completed run hands back: the run's answer, its branch and how many
 * commits it made, beside the issue, phase and session it always returned.
 *
 * A task a conversation filed is read off its row's output by the
 * conversation, so the answer is the result. It is cut at a fixed size, so
 * a run that writes a book does not put one on the row. The fields are
 * additive: a feature row's output keeps every field it had.
 */
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { afterAll, describe, expect, it } from "vitest";
import { runTopic } from "../src";
import { runTaskBoardSegment } from "../src/workspace";
import { CONVERSATIONS, FIXED_BOARD, PHASE, claimHost, cleanUpHosts, messageOf } from "./claim-host";

afterAll(cleanUpHosts);

describe("a completed run's output", () => {
  it("carries the answer, the branch and the commits the run made", async () => {
    const lab = claimHost({ mode: "claim", script: [{ answer: "the repo has two packages", commits: 2 }] });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "look at the repo", input: {} });

    const { result } = await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(result.error, messageOf(result.error)).toBeUndefined();

    const record = await lab.record(runTopic(runTaskBoardSegment(CONVERSATIONS, "conv-a"), "t1", PHASE));
    const row = await lab.row(CONVERSATIONS, "t1", "conv-a");
    expect(row.status).toBe("done");
    expect(row.output).toMatchObject({
      issue: "t1",
      phase: PHASE,
      sessionId: "sess_1",
      answer: "the repo has two packages",
      branch: record!.branch,
      commits: 2,
    });
    // The phase's own check reads the answer too.
    expect(lab.answersSeen).toEqual(["the repo has two packages"]);
  }, 60_000);

  it("names the base and the checkout, so `git log <base>..<branch>` there lists exactly the run's commits", async () => {
    const lab = claimHost({ mode: "claim", script: [{ answer: "done", commits: 2 }] });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "change the repo", input: {} });

    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");

    const output = (await lab.row(CONVERSATIONS, "t1", "conv-a")).output as { branch: string; commits: number; baseCommit: string; path: string; commitsVerified: boolean };
    expect(output.baseCommit).toMatch(/^[0-9a-f]{40}$/);
    expect(output.commitsVerified).toBe(true);
    expect(existsSync(output.path)).toBe(true);
    const git = (...args: string[]) => execFileSync("git", args, { cwd: output.path, encoding: "utf8" }).trim();
    expect(git("rev-parse", "--abbrev-ref", "HEAD")).toBe(output.branch);
    expect(git("log", "--format=%s", `${output.baseCommit}..${output.branch}`).split("\n")).toHaveLength(output.commits);
  }, 60_000);

  // FIX-3511.
  it("carries a long answer whole, and counts no commits for a run that made none", async () => {
    const long = "x".repeat(9_000);
    const lab = claimHost({ mode: "claim", script: [{ answer: long }] });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "look at the repo", input: {} });

    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");

    const output = (await lab.row(CONVERSATIONS, "t1", "conv-a")).output as { answer: string; commits: number };
    // Past the old 8,000-character cut: a reader pages it (getTask's outputFrom), so none of it is dropped here.
    expect(output.answer).toBe(long);
    expect(output.commits).toBe(0);
  }, 60_000);

  it("keeps a feature row's fields, and adds the new ones", async () => {
    const lab = claimHost({ mode: "fixed", script: [{ answer: "implemented", commits: 1 }] });
    await lab.seed({ ledgerId: FIXED_BOARD, id: "fix-1--implement", goal: "the feature", input: { issue: "FIX-1", phase: PHASE } });

    await lab.runAttempt(FIXED_BOARD, "fix-1--implement");

    const record = await lab.record(runTopic(FIXED_BOARD, "FIX-1", PHASE));
    expect((await lab.row(FIXED_BOARD, "fix-1--implement")).output).toEqual({
      issue: "FIX-1",
      phase: PHASE,
      sessionId: "sess_1",
      answer: "implemented",
      branch: record!.branch,
      commits: 1,
      commitsVerified: true,
      baseCommit: record!.baseCommit,
      path: expect.any(String),
      // No review was asked: a manager built without `reviewChanges`.
      review: null,
      // So nothing was landed (FIX-2543).
      landed: null,
      // And no pull request was waited on: a manager built without `awaitPullRequests` (FIX-2578).
      pullRequests: null,
    });
  }, 60_000);
});
