/**
 * The one button on a task's sheet, for every state a task can be in: what it
 * says and what a press sends. Two buttons that mean the same thing, or one
 * that means something else for the next task, is what this guards: whoever
 * opens a finished task has to know what the one press will do.
 *
 * *Accept* never merges or pushes anything on a branch the work was meant to
 * stay on, a pull request nobody wants pushed to is always asked about by its
 * number, and words typed are never dropped for a press that ignores them.
 */
import type { CodingBoardTask, ReviewDetail } from "@flow-state-dev/harness-manager/browser";
import { describe, expect, it } from "vitest";
import { pullRequestsOf } from "../src/lib/pull-requests";
import { placeRefusal, taskButton } from "../src/lib/task-button";
import { codingTask, hold } from "./stub-server";

const PR = { number: 12, url: "https://github.com/acme/app/pull/12" };
const review = (over: Partial<ReviewDetail> = {}): ReviewDetail => ({ branch: "workstation/t1/x", commits: 1, subjects: [], checks: null, lands: [], ...over });
const LOCAL = { workIn: "worktree", landOn: "local-branch", pullRequest: null } as const;
const TO_PR = { workIn: "worktree", landOn: "pull-request", pullRequest: null } as const;
const task = (over: Partial<CodingBoardTask> = {}) => codingTask({ id: "t1", status: "running", run: { sessionId: "run-1", requestId: "q1", attempt: 1 }, ...over });
const inReview = (over: Partial<CodingBoardTask> = {}) => task({ asks: [hold("review", "1 commit")], ...over });
const KEEP = { do: "verdict", answer: { verdict: "accepted", close: true } };
const APPROVAL = { ...hold("question", "May this work in your current branch?"), ask: { kind: "approval", prompt: "May this work in your current branch?" } } as never;

const foot = (t: CodingBoardTask, words = "", more: { review?: ReviewDetail; loading?: boolean; stuck?: boolean } = {}) => {
  const state = taskButton(t, { words, ...more });
  return { says: state.button?.label ?? null, off: state.button?.off ?? false, press: state.button?.press, other: state.other?.label, box: state.box !== null, hint: state.hint };
};

describe("the one button, by the task's state", () => {
  it.each<[string, CodingBoardTask]>([
    ["queued", task({ status: "queued", run: undefined })],
    ["running", task()],
    ["waiting on work it filed", task({ status: "waiting" })],
  ])("%s: Send, off until there are words", (_, t) => {
    expect(foot(t)).toMatchObject({ says: "Send", off: true, box: true });
    expect(foot(t, "   ")).toMatchObject({ says: "Send", off: true });
    expect(foot(t, "Keep it short.")).toMatchObject({ says: "Send", off: false, press: { do: "steer" } });
  });

  it("asking a question: Answer, off until there are words, even with a pull request open", () => {
    const asking = task({ asks: [hold("question", "Which one?")], pullRequests: [12] });
    expect(foot(asking)).toMatchObject({ says: "Answer", off: true });
    expect(foot(asking, "The first.")).toMatchObject({ says: "Answer", off: false, press: { do: "answer" } });
  });

  it("a question nothing here can answer: no button, and where to answer it", () => {
    expect(foot(task({ asks: [hold("question", "Which one?", { unanswerable: "Answer it in the terminal." })] }))).toMatchObject({ says: null, box: false, hint: "Answer it in the terminal." });
  });

  it("finished on a branch: Accept ends it and pushes nothing; words make it Ask for changes", () => {
    for (const lands of [[], ["merge"]] as const) {
      const shown = { review: review({ lands: [...lands] }) };
      expect(foot(inReview({ destination: LOCAL }), "", shown)).toMatchObject({ says: "Accept", press: KEEP, other: undefined });
      expect(foot(inReview({ destination: LOCAL }), " Shorter. ", shown)).toMatchObject({ says: "Ask for changes", press: { do: "verdict", answer: { verdict: "revise", words: "Shorter." } } });
    }
  });

  it("finished with a pull request open: View PR opens it and sends nothing; words ask for changes", () => {
    const open = task({ status: "waiting", pullRequests: [12] });
    expect(foot(open)).toMatchObject({ says: "View PR #12", press: { do: "open" } });
    expect(foot(open, "Rename it.")).toMatchObject({ says: "Ask for changes", press: { do: "steer" } });
    // With no link on record there is nothing to open.
    expect(foot(open).off).toBe(true);
  });

  it.each<[string, Partial<ReviewDetail>, unknown]>([
    ["its push failed", { lands: ["pull-request"], landFailed: { land: "pull-request", message: "GitHub refused the push." } }, { verdict: "accepted", land: "pull-request" }],
    ["GitHub couldn't say whether one is open", { lands: ["pull-request"], openPullRequest: null }, { verdict: "accepted", land: "pull-request" }],
    ["the pull request's branch moved", { lands: [], openPullRequest: PR, openPullRequestTip: "diverged" }, { verdict: "revise", words: expect.stringMatching(/#12 has new commits/) }],
  ])("the place refused it, %s: Try again, with Keep it on its branch beside it", (_, over, answer) => {
    const shown = { review: review(over) };
    expect(placeRefusal(inReview({ destination: TO_PR }), shown.review)).not.toBeNull();
    expect(foot(inReview({ destination: TO_PR }), "", shown)).toMatchObject({ says: "Try again", press: { do: "verdict", answer }, other: "Keep it on its branch" });
    // Words are what a press sends, so nothing beside it could drop them.
    expect(foot(inReview({ destination: TO_PR }), "Rebase it.", shown)).toMatchObject({ says: "Ask for changes", other: undefined });
  });

  it("someone else's pull request is open from its branch: asks by its number before pushing, or keeps the branch", () => {
    const state = taskButton(inReview({ destination: LOCAL }), { words: "", review: review({ lands: ["pull-request"], openPullRequest: PR, openPullRequestTip: "ahead" }) });
    expect(state.button).toEqual({ label: "Push to PR #12", press: { do: "verdict", answer: { verdict: "accepted", land: "pull-request" } } });
    expect(state.other).toEqual({ label: "Keep it on its branch", press: KEEP });
  });

  it("a review it can't read: Accept ends a branch task, and never one whose pull request may still be waiting", () => {
    expect(foot(inReview({ destination: LOCAL }))).toMatchObject({ says: "Accept", press: KEEP });
    expect(foot(inReview({ destination: TO_PR }))).toMatchObject({ says: "Accept", press: { do: "verdict", answer: { verdict: "accepted" } } });
    expect(foot(inReview({ destination: TO_PR })).press).not.toEqual(KEEP);
  });

  it("its pull request takes no push from here: Accept leaves the task waiting for the merge, and says so", () => {
    const shown = { review: review({ pullRequest: { ...PR, state: "open" }, awaitsPullRequests: true }) };
    expect(foot(inReview({ destination: TO_PR }), "", shown)).toMatchObject({ says: "Accept", press: { do: "verdict", answer: { verdict: "accepted" } }, hint: "The task then waits for PR #12 to merge." });
  });

  it("waits on a pull request its run opened from another branch, whose details GitHub couldn't give: Accept never ends the task over it", () => {
    const shown = { review: review({ pullRequest: null, openPullRequest: null, pullRequests: [PR], awaitsPullRequests: true }) };
    expect(foot(inReview({ destination: TO_PR }), "", shown)).toMatchObject({ says: "Accept", press: { do: "verdict", answer: { verdict: "accepted" } }, hint: "The task then waits for PR #12 to merge." });
    expect(foot(inReview({ destination: TO_PR }), "", shown).press).not.toEqual(KEEP);
  });

  it("no verdict while the review is still being read", () => {
    expect(foot(inReview(), "", { loading: true })).toMatchObject({ says: "Accept", off: true });
    expect(foot(inReview(), "Shorter.", { loading: true })).toMatchObject({ says: "Ask for changes", off: true });
  });

  it.each(["failed", "cancelled"] as const)("%s: Try again, with the words given to the run it starts", (status) => {
    expect(foot(task({ status }))).toMatchObject({ says: "Try again", off: false, press: { do: "retry", words: "after" } });
  });

  it("stopped partway: Try again, its words kept first, since the board still holds the task open", () => {
    expect(foot(task(), "", { stuck: true })).toMatchObject({ says: "Try again", off: false, press: { do: "retry", words: "before" } });
  });

  it("held until you let it start: Let it start and no box, whichever hold it is", () => {
    const release = { id: "release", actor: "user", openedAt: 1, source: { kind: "board" }, ask: { kind: "release", prompt: "Held until you release it." } } as never;
    expect(foot(task({ status: "waiting", run: undefined, holds: [release] }))).toMatchObject({ says: "Let it start", box: false, press: { do: "start" } });
    expect(foot(task({ status: "waiting", run: undefined, asks: [APPROVAL] }))).toMatchObject({ says: "Let it start", box: false, press: { do: "start" } });
  });

  it("done: nothing to press and nowhere to type", () => {
    expect(foot(task({ status: "done" }))).toMatchObject({ says: null, box: false });
  });
});

describe("the pull request the button opens", () => {
  const recorded = { ...PR, title: "X", host: "github.com", repository: "acme/app", state: "open" as const };
  it("is the one the task waits on, by its run's record, never another one the run touched", () => {
    const other = { ...recorded, number: 9, url: "https://github.com/acme/app/pull/9" };
    expect(pullRequestsOf(task({ pullRequests: [12], recordedPullRequests: [other, recorded] }))).toEqual([expect.objectContaining(PR)]);
  });

  it("has no link when none is on record, or when the recorded one isn't on github.com: an agent can steer it", () => {
    expect(pullRequestsOf(task({ pullRequests: [12] }))).toEqual([{ number: 12, url: null }]);
    expect(pullRequestsOf(task({ pullRequests: [12], recordedPullRequests: [{ ...recorded, url: "https://evil.example/pull/12" }] }))).toEqual([expect.objectContaining({ number: 12, url: null })]);
    expect(pullRequestsOf(task())).toEqual([]);
  });
});
