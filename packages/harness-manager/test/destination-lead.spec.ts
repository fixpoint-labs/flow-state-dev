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
  it("before the task has a pull request: one is opened from its commits", () => {
    expect(destinationLead(worktree).join("\n")).toContain("one is opened from your commits when you finish");
  });

  it("once an accept opened the task's pull request: its commits are pushed there, and it says so", () => {
    const lead = destinationLead(worktree, [7194]).join("\n");
    expect(lead).toContain("your commits are pushed for you to this task's pull request #7194");
    expect(lead).toContain("never that nothing is pushed");
    expect(lead).not.toContain("one is opened");
  });

  it("stays quiet on where they go for a run started on a pull request: its brief names it", () => {
    const lead = destinationLead({ ...worktree, pullRequest: { number: 12 } as never }, [12]).join("\n");
    expect(lead).not.toContain("#12");
  });

  it("keeps a local-branch task's commits off any pull request", () => {
    expect(destinationLead({ ...worktree, landOn: "local-branch" }, [7194]).join("\n")).toContain("Your commits stay on your branch");
  });
});
