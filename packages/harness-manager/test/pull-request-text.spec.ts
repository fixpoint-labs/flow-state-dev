/**
 * What an accepted run's pull request is titled. A title is what a reviewer
 * scans a list of pull requests by: it must name the work, not stop partway
 * through the task's instructions.
 */
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { pullRequestText, readPullRequestTemplate } from "../src/pull-request-text";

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

// Of 29 pull requests Workstation opened, 25 had no issue key in the title and the tracker linked only two:
// the key a task names must reach the pull request, and survive the title's cut.
describe("the issue a task names, on its pull request", () => {
  const task = { goal: "Do the work.", title: null, branch: "b" };

  it("keeps the key on a long title, at the end where the cut never reaches it", () => {
    const long = "Make every one of the settings screens read the same stored value so a change shows everywhere";
    const { title } = pullRequestText({ ...task, title: long, trackerIssue: "FIX-3541" }, manyCommits, true);
    expect(title.length).toBeLessThanOrEqual(72);
    expect(title.endsWith("… (FIX-3541)")).toBe(true);
  });

  it("refers to it in the body without saying it closes it, and doesn't name it twice in a title that has it", () => {
    const { title, body } = pullRequestText({ ...task, title: "fix(core): FIX-3541 a short title", trackerIssue: "FIX-3541" }, manyCommits, true);
    expect(title).toBe("fix(core): FIX-3541 a short title");
    expect(body).toContain("Refs FIX-3541");
    expect(body).not.toMatch(/\b(fix(es|ed)?|close[sd]?|resolve[sd]?)\s+FIX-3541/i);
  });

  it("names a bare issue number as a GitHub issue", () => {
    expect(pullRequestText({ ...task, trackerIssue: "123" }, manyCommits, true).body).toContain("Refs #123");
  });

  // Only the issue the task was filed for counts: the goal mentioning others says nothing about what this closes or is for.
  it("names no issue the goal only mentions", () => {
    const { title, body } = pullRequestText({ goal: LONG_GOAL, title: "Build it", branch: "b" }, manyCommits, true);
    expect(title).toBe("Build it");
    expect(body).not.toContain("Refs");
  });

  it("with no issue, no tracker and no report, is the task as asked, its commits and where it came from", () => {
    const { body } = pullRequestText({ goal: "Fix the typo", title: null, branch: "b" }, { ...manyCommits, checks: null }, false);
    expect(body).toBe("Fix the typo\n\nCommits:\n- feat: one\n- feat: two\n\nOpened from a coding run. Nobody reviewed it first.");
  });
});

// The run writes for a reviewer; the repository says how a pull request reads. Both survive the landing.
describe("what the run says, in the repository's format", () => {
  const ANSWER = [
    "Title: Keep the issue key on a coding run's pull request",
    "",
    "## What changed",
    "The key the task names now reaches the title and body.",
    "",
    "## Checks",
    "- passed: pnpm typecheck — no errors",
    "- not done: the browser run, no display here",
    "",
    "## Worth knowing",
    "- Preflight is filed separately.",
  ].join("\n");
  const TEMPLATE = [
    "## Summary",
    "<!-- What does this change? -->",
    "Describe your change here.",
    "",
    "## Why",
    "",
    "## How was this tested?",
    "- [x] I added tests",
    "",
    "## Screenshots",
    "Add screenshots for UI changes.",
    "",
    "## Related issues",
  ].join("\n");
  const task = { goal: "Keep issue links on pull requests.", title: "A filer's title", branch: "b", trackerIssue: "FIX-3541" };

  it("fills each template section the run's report answers, and leaves the rest as the repository wrote it", () => {
    const { title, body } = pullRequestText(task, manyCommits, true, { answer: ANSWER, template: TEMPLATE });
    // The run's own title, not the filer's, with the key kept.
    expect(title).toBe("Keep the issue key on a coding run's pull request (FIX-3541)");
    const section = (heading: string) => body.split(`## ${heading}\n`)[1]!.split("\n## ")[0]!;
    expect(section("Summary")).toContain("The key the task names now reaches the title and body.");
    expect(section("Summary")).not.toContain("Describe your change here.");
    expect(section("Summary")).toContain("<!-- What does this change? -->");
    expect(section("Why")).toContain("Keep issue links on pull requests.");
    expect(section("How was this tested?")).toContain("- passed: pnpm typecheck — no errors");
    expect(section("How was this tested?")).toContain("- not done: the browser run, no display here");
    // The repository's checklist stays, and nothing ticks it for the run.
    expect(section("How was this tested?")).toContain("- [ ] I added tests");
    expect(section("Screenshots")).toContain("Add screenshots for UI changes.");
    expect(section("Related issues")).toContain("Refs FIX-3541");
    // What no template heading asked for still comes after it.
    expect(body).toContain("## Worth knowing\n\n- Preflight is filed separately.");
    expect(body).not.toContain("Title:");
  });

  it("with no template, puts the report under plain headings", () => {
    const { body } = pullRequestText(task, manyCommits, true, { answer: ANSWER });
    expect(body.startsWith("The key the task names now reaches the title and body.")).toBe(true);
    expect(body).toContain("## Why\n\nKeep issue links on pull requests.");
    expect(body).toContain("## Checks\n\n- passed: pnpm typecheck — no errors");
    expect(body).toContain("## Worth knowing\n\n- Preflight is filed separately.");
    expect(body).toContain("Refs FIX-3541");
  });

  it("with an agent that gave no title, falls back to the filer's", () => {
    const answer = ANSWER.split("\n").slice(2).join("\n");
    expect(pullRequestText(task, manyCommits, true, { answer }).title).toBe("A filer's title (FIX-3541)");
  });
});

describe("the repository's pull request template", () => {
  const made: string[] = [];
  const checkout = () => {
    const dir = mkdtempSync(join(tmpdir(), "pr-template-"));
    made.push(dir);
    return dir;
  };
  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  it("is read where GitHub finds it, in any case", async () => {
    const dir = checkout();
    mkdirSync(join(dir, ".github"));
    writeFileSync(join(dir, ".github", "PULL_REQUEST_TEMPLATE.md"), "## Summary\n");
    expect(await readPullRequestTemplate(dir)).toBe("## Summary");
  });

  it("is none when there is none", async () => {
    expect(await readPullRequestTemplate(checkout())).toBeNull();
  });

  // The checkout is the run's: a link could put any file the host can read into a public description.
  it("is never read through a link out of the checkout", async () => {
    const dir = checkout();
    const outside = checkout();
    writeFileSync(join(outside, "secret.md"), "not the repository's");
    mkdirSync(join(dir, ".github"));
    symlinkSync(join(outside, "secret.md"), join(dir, ".github", "pull_request_template.md"));
    symlinkSync(outside, join(dir, "docs"));
    writeFileSync(join(outside, "pull_request_template.md"), "not the repository's either");
    expect(await readPullRequestTemplate(dir)).toBeNull();
  });
});
