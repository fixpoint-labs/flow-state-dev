/**
 * The browser reader of a review stop's data. A card draws whatever this
 * returns, so a record it can't read must come back as "nothing readable"
 * (null fields, or null for not-a-review), never as a throw or a made-up
 * value: a wrong commit count or verdict would be read as the run's.
 */
import { describe, expect, it } from "vitest";
import { reviewDetail } from "../src/browser";

/** The fields a review stop's data had none of before the card showed what a person decides on (FIX-2782). */
const NONE_OF_THE_DECISION = { log: null, goal: null, answer: null, report: null, pullRequests: [], openPullRequest: null, openPullRequestTip: null, pullRequest: null, awaitsPullRequests: false, round: null, files: null, fileCount: null, added: null, removed: null };

describe("reviewDetail", () => {
  it("reads a full review's data", () => {
    const judge = { verdict: "done", confidence: 0.9, reason: "tests pass" };
    expect(reviewDetail({ branch: "fix-1/implement", commits: 2, subjects: ["B", "A"], judge })).toEqual({
      branch: "fix-1/implement",
      commits: 2,
      subjects: ["B", "A"],
      judge,
      lands: [],
      landFailed: null,
      landAttempts: [],
      checks: null,
      screenshots: null,
      ...NONE_OF_THE_DECISION,
    });
  });

  it("reads the ways an accept can land, and the last landing that failed, dropping what it can't read", () => {
    const failed = { land: "merge", message: "Merging conflicts in a.txt." };
    expect(reviewDetail({ branch: "b", lands: ["pull-request", "merge", "deploy", 3], landFailed: failed })).toMatchObject({
      lands: ["pull-request", "merge"],
      landFailed: failed,
    });
    expect(reviewDetail({ branch: "b", lands: "merge", landFailed: { land: "deploy", message: "x" } })).toMatchObject({
      lands: [],
      landFailed: null,
    });
    // Each try of the last landing, oldest first, dropping what isn't one.
    expect(reviewDetail({ branch: "b", landAttempts: [failed, { land: "deploy", message: "x" }, "y"] })?.landAttempts).toEqual([failed]);
  });

  it("is null for data that is no review", () => {
    for (const data of [undefined, null, "x", 3, [], { question: "which?" }]) expect(reviewDetail(data)).toBeNull();
  });

  it("is null when none of a review's fields is readable, so the card shows the stop's prompt", () => {
    for (const data of [{ judge: null }, { commits: -1 }, { branch: null, commits: null, subjects: [], judge: null }])
      expect(reviewDetail(data)).toBeNull();
  });

  it("drops each field it can't read instead of guessing", () => {
    expect(reviewDetail({ branch: 4, commits: 1.5, subjects: ["ok", 7], judge: { verdict: "done" } })).toEqual({
      branch: null,
      commits: null,
      subjects: ["ok"],
      judge: null,
      lands: [],
      landFailed: null,
      landAttempts: [],
      checks: null,
      screenshots: null,
      ...NONE_OF_THE_DECISION,
    });
    expect(reviewDetail({ branch: "b", commits: -1 })?.commits).toBeNull();
    expect(reviewDetail({ commits: null, judge: { verdict: "not_done", confidence: 0.4 } })).toEqual({
      branch: null,
      commits: null,
      subjects: [],
      judge: { verdict: "not_done", confidence: 0.4, reason: "" },
      lands: [],
      landFailed: null,
      landAttempts: [],
      checks: null,
      screenshots: null,
      ...NONE_OF_THE_DECISION,
    });
  });

  it("reads the checks the phase ran, red ones included, so the card can say which command failed", () => {
    const red = { command: "pnpm test", exitCode: 1, timedOut: false, skipped: false, durationMs: 900, tail: "1 failed" };
    const green = { command: "pnpm typecheck", exitCode: 0, timedOut: false, skipped: false, durationMs: 1200, tail: "" };
    expect(reviewDetail({ branch: "b", checks: [green, red] })?.checks).toEqual([green, red]);
    // A review with nothing but checks is still a review.
    expect(reviewDetail({ checks: [red] })?.checks).toEqual([red]);
  });

  it("drops a check it can't read, and is null when none ran", () => {
    const ok = { command: "pnpm test", exitCode: null, timedOut: true, skipped: false, durationMs: 5, tail: "" };
    expect(reviewDetail({ branch: "b", checks: [ok, { command: 4 }, "x", { command: "c", exitCode: "0", timedOut: false, skipped: false }] })?.checks).toEqual([ok]);
    for (const checks of [undefined, null, [], "pnpm test", [{ exitCode: 0 }]]) expect(reviewDetail({ branch: "b", checks })?.checks).toBeNull();
  });
});

describe("reviewDetail: the screenshots", () => {
  it("reads the screens before and after, the problem and how many were left out", () => {
    const changed = { name: "sidebar", change: "changed", before: "fsd-blob:b_1", after: "fsd-blob:b_2" };
    const added = { name: "popup", change: "added", before: null, after: "fsd-blob:b_3" };
    expect(reviewDetail({ branch: "b", screenshots: { screens: [changed, added], leftOut: 2, problem: null } })?.screenshots).toEqual({ screens: [changed, added], leftOut: 2, problem: null });
    expect(reviewDetail({ branch: "b", screenshots: { screens: [], leftOut: 0, problem: "`pnpm screenshots` exited 1 at the head" } })?.screenshots).toEqual({
      screens: [],
      leftOut: 0,
      problem: "`pnpm screenshots` exited 1 at the head",
    });
  });

  it("drops a screen it can't read, and reads a review kept before screenshots existed as none", () => {
    const ok = { name: "a", change: "unchanged", before: "fsd-blob:b_1", after: "fsd-blob:b_1" };
    const read = reviewDetail({ branch: "b", screenshots: { screens: [ok, { name: "b", change: "moved", before: "x", after: "y" }, { name: "c", change: "changed", before: null, after: null }, 3] } });
    expect(read?.screenshots).toEqual({ screens: [ok], leftOut: 0, problem: null });
    for (const screenshots of [undefined, null, "x", { screens: "x" }]) expect(reviewDetail({ branch: "b", screenshots })?.screenshots).toBeNull();
  });
});

// FIX-2782: what a person decides on, beside the commits: the ask, the run's summary, where to look, and this round alone.
describe("reviewDetail: what the review card needs to decide on", () => {
  it("reads the goal, the run's summary, the pull requests, this round's commits and the changed files", () => {
    const pr = { number: 41, url: "https://github.com/acme/widgets/pull/41" };
    const file = { path: "a.ts", added: 3, removed: 1 };
    expect(
      reviewDetail({
        branch: "b",
        goal: "Address the review feedback",
        answer: "Moved the button.\n\nReplied to: https://github.com/acme/widgets/pull/41#discussion_r1",
        pullRequests: [pr],
        round: { commits: 1, subjects: ["Move the button"] },
        files: [file],
        fileCount: 1,
        added: 3,
        removed: 1,
      }),
    ).toMatchObject({
      goal: "Address the review feedback",
      answer: "Moved the button.\n\nReplied to: https://github.com/acme/widgets/pull/41#discussion_r1",
      pullRequests: [pr],
      round: { commits: 1, subjects: ["Move the button"] },
      files: [file],
      fileCount: 1,
      added: 3,
      removed: 1,
    });
  });

  it("reads each of them it can't read as null, dropping a pull request or file it can't read", () => {
    const detail = reviewDetail({
      branch: "b",
      goal: 3,
      answer: { text: "x" },
      pullRequests: [{ number: "41", url: "u" }, { number: 7, url: "https://x/pull/7" }, { number: 8, url: "javascript:alert(1)" }, "y"],
      round: { commits: -1, subjects: [] },
      files: [{ path: 1 }, { path: "bin.png", added: null, removed: null }],
      fileCount: "2",
    });
    expect(detail).toMatchObject({
      goal: null,
      answer: null,
      pullRequests: [{ number: 7, url: "https://x/pull/7" }],
      round: null,
      files: [{ path: "bin.png", added: null, removed: null }],
      fileCount: null,
      added: null,
      removed: null,
    });
    // Data from before these fields: none of them, and the files unread.
    expect(reviewDetail({ branch: "b" })).toMatchObject({ goal: null, answer: null, pullRequests: [], round: null, files: null });
  });

  // FIX-2920: a card that can't tell a pull request is already open from the branch offers to open a second one.
  it("reads the pull request open from the branch, and anything that isn't one as none", () => {
    const pr = { number: 5661, url: "https://github.com/acme/widgets/pull/5661" };
    expect(reviewDetail({ branch: "b", openPullRequest: pr })?.openPullRequest).toEqual(pr);
    expect(reviewDetail({ branch: "b", openPullRequest: { number: 5661, url: "javascript:alert(1)" } })?.openPullRequest).toBeNull();
    // Data from before the field: none open.
    expect(reviewDetail({ branch: "b" })?.openPullRequest).toBeNull();
  });

  // A card that can't tell the pull request already holds the work offers a push that would do nothing.
  it("reads how the branch's tip stands against that pull request, and anything else as unknown", () => {
    for (const tip of ["pushed", "ahead", "diverged"]) expect(reviewDetail({ branch: "b", openPullRequestTip: tip })?.openPullRequestTip).toBe(tip);
    expect(reviewDetail({ branch: "b", openPullRequestTip: "same" })?.openPullRequestTip).toBeNull();
    expect(reviewDetail({ branch: "b" })?.openPullRequestTip).toBeNull();
  });

  it("reads the pull request the work is already on, with its state, and anything it can't read as unknown", () => {
    const pr = { number: 5659, url: "https://github.com/acme/widgets/pull/5659" };
    expect(reviewDetail({ branch: "b", pullRequest: { ...pr, state: "merged" } })?.pullRequest).toEqual({ ...pr, state: "merged" });
    expect(reviewDetail({ branch: "b", pullRequest: { ...pr, state: "draft" } })?.pullRequest).toEqual({ ...pr, state: null });
    expect(reviewDetail({ branch: "b", pullRequest: { number: 5659, url: "javascript:alert(1)", state: "open" } })?.pullRequest).toBeNull();
    // Data from before the field: none.
    expect(reviewDetail({ branch: "b" })?.pullRequest).toBeNull();
  });
});

describe("reviewDetail: the commit log", () => {
  const entry = { sha: "a".repeat(40), subject: "fix: it", author: "Coder", at: "2026-11-27T10:00:00Z", merge: false };

  it("reads each commit of the branch and of the round, dropping one it can't read", () => {
    const detail = reviewDetail({
      branch: "b",
      commits: 2,
      subjects: ["fix: it", "Merge branch 'main'"],
      log: [entry, { ...entry, sha: "b".repeat(40), subject: "Merge branch 'main'", merge: true }, { subject: 7 }, null],
      round: { commits: 1, subjects: ["fix: it"], log: [entry] },
    });
    expect(detail?.log).toEqual([entry, { ...entry, sha: "b".repeat(40), subject: "Merge branch 'main'", merge: true }]);
    expect(detail?.round?.log).toEqual([entry]);
  });

  it("is null on a review recorded before commits carried a log, which keeps its subjects", () => {
    const detail = reviewDetail({ branch: "b", commits: 1, subjects: ["fix: it"], round: { commits: 1, subjects: ["fix: it"] } });
    expect(detail?.log).toBeNull();
    expect(detail?.round?.log).toBeNull();
    expect(detail?.subjects).toEqual(["fix: it"]);
  });
});

// FIX-3019: the run's summary is read as its report here, so no card parses the answer.
describe("reviewDetail: the run's report", () => {
  const answer = "I renamed the flag.\n\n## What changed\nThe flag is renamed.\n\n## Checks\n- failed: pnpm test — 2 failing\n\n## Next steps\nRemove the old flag.";

  it("reads the answer as the run's report, lead and other sections included", () => {
    expect(reviewDetail({ branch: "b", answer })?.report).toEqual({
      lead: "I renamed the flag.",
      changed: "The flag is renamed.",
      checks: [{ status: "failed", text: "pnpm test — 2 failing" }],
      notes: [],
      extra: [{ heading: "Next steps", text: "Remove the old flag." }],
    });
  });

  it("reads a report from a review stored before the report was, and none from an answer without one", () => {
    // A stop written before this field: the same data, with no `report`, still gets one on read.
    const stored = { branch: "b", commits: 1, subjects: ["Rename the flag"], judge: null, checks: null, goal: "Rename it", answer };
    expect(reviewDetail(stored)?.report?.changed).toBe("The flag is renamed.");
    expect(reviewDetail({ branch: "b", answer: "Renamed it." })?.report).toBeNull();
    expect(reviewDetail({ branch: "b", answer: { text: "x" } })?.report).toBeNull();
  });
});
