/**
 * What an accepted run's pull request is titled. A title is what a reviewer
 * scans a list of pull requests by: it must name the work, not stop partway
 * through the task's instructions.
 */
import { describe, expect, it } from "vitest";
import { pullRequestText } from "../src/pull-request-text";

// The goal of the task that opened flow-state-dev#7194: long, and many sentences.
const LONG_GOAL =
  "The FIX-3516 spec PR #7178 is merged. Now build FIX-3516 to that spec with the issue-lifecycle skill, with tests, and open a PR. " +
  "The build depends on PR #6876 (Artifacts), which is still open.";

const manyCommits = { changes: { subjects: ["feat: one", "feat: two"] }, checks: null };

describe("a pull request's title", () => {
  it("is the task's title when its commits are many, not its goal cut off", () => {
    const { title, body } = pullRequestText({ goal: LONG_GOAL, title: "Build saving for Artifacts app data", branch: "b" }, manyCommits, true);
    expect(title).toBe("Build saving for Artifacts app data");
    // The goal is still what the body says first.
    expect(body.startsWith(LONG_GOAL)).toBe(true);
  });

  it("is the one commit's subject when there is one", () => {
    expect(pullRequestText({ goal: LONG_GOAL, title: "A title", branch: "b" }, { changes: { subjects: ["fix: the one change"] } }, true).title).toBe(
      "fix: the one change",
    );
  });

  // A period ends an abbreviation as often as a sentence: a title stopped there reads as whole, and wrong.
  it("with no title, is the goal cut at a word and marked as cut, never stopped at an abbreviation's period", () => {
    const goal = "Fix the coder flow's handling of stacked work, e.g. a task that names another pull request's branch to build on";
    const { title } = pullRequestText({ goal, title: null, branch: "b" }, manyCommits, true);
    expect(title).toBe("Fix the coder flow's handling of stacked work, e.g. a task that names…");
    expect(pullRequestText({ goal: LONG_GOAL, title: null, branch: "b" }, manyCommits, true).title.endsWith("…")).toBe(true);
  });

  it("with no title and no short sentence, is cut at a word, never mid-word", () => {
    const goal = "Make every one of the settings screens read the same stored value so that a change made in one place shows in every other place";
    const { title } = pullRequestText({ goal, title: null, branch: "b" }, manyCommits, true);
    expect(title.length).toBeLessThanOrEqual(72);
    expect(title.endsWith("…")).toBe(true);
    // What is kept ends on a whole word of the goal.
    expect(goal.startsWith(title.slice(0, -1))).toBe(true);
    expect(goal[title.length - 1]).toBe(" ");
  });

  // A pull request opened with nobody's review must not claim one.
  it("says it was reviewed only when a user accepted the run", () => {
    expect(pullRequestText({ goal: "g", title: null, branch: "b" }, manyCommits, true).body).toContain("a user reviewed and accepted");
    const unreviewed = pullRequestText({ goal: "g", title: null, branch: "b" }, manyCommits, false).body;
    expect(unreviewed).toContain("Nobody reviewed it first.");
    expect(unreviewed).not.toContain("reviewed and accepted");
  });

  it("keeps a short goal whole", () => {
    expect(pullRequestText({ goal: "Fix the typo", title: null, branch: "b" }, manyCommits, true).title).toBe("Fix the typo");
  });
});
