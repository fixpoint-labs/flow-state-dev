/**
 * What a worktree run is told of where its commits go. A turn after the
 * task's pull request opened has its commits pushed there for it: told that
 * one is "opened when you finish", a run reported "Nothing is pushed" on a
 * pull request the host then pushed to.
 */
import { describe, expect, it } from "vitest";
import { destinationLead } from "../src/manager";

const worktree = { folder: null, workspacePath: "/runs/r", live: false, branch: "b", landOn: "pull-request" as const, pullRequest: null };

describe("where a worktree run's commits go", () => {
  it("before the task has a pull request: one is opened from its commits, or they go onto one that is open", () => {
    const lead = destinationLead(worktree).join("\n");
    expect(lead).toContain("one is opened from your commits");
    expect(lead).toContain("never that nothing is pushed");
  });

  // Its record is history: the pull request an accept landed on may have merged or closed since, and a new one opens then.
  it("once an accept landed on the task's pull request: pushed there if it is still open, else into a new one", () => {
    const lead = destinationLead(worktree, 7194).join("\n");
    expect(lead).toContain("your commits are pushed for you to this task's pull request #7194 if it is still open, and otherwise one is opened from your commits");
    expect(lead).toContain("never that nothing is pushed");
  });

  // The title a reviewer sees is the run's to write: it knows what changed; the task's words are what was asked.
  it("asks a run whose work may open a pull request for that pull request's title, and says its report is the description", () => {
    const lead = destinationLead(worktree).join("\n");
    expect(lead).toContain("Open your last message with a line `Title: …`");
    expect(lead).toContain("your report becomes its description");
    expect(destinationLead({ ...worktree, landOn: "local-branch" }).join("\n")).not.toContain("Title:");
  });

  it("stays quiet on where they go for a run started on a pull request: its brief names it", () => {
    const lead = destinationLead({ ...worktree, pullRequest: { number: 12 } as never }, 12).join("\n");
    expect(lead).not.toContain("#12");
  });

  it("keeps a local-branch task's commits off any pull request", () => {
    expect(destinationLead({ ...worktree, landOn: "local-branch" }, 7194).join("\n")).toContain("Your commits stay on your branch");
  });
});
