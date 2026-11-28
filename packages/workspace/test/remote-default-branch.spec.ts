/**
 * `remoteDefaultBranch`: the base a host cuts runs from, never whatever the
 * repository has checked out. With the person's checkout on a preview branch
 * that merges every run in flight, a run cut from the checked-out branch would
 * carry all of them.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { remoteDefaultBranch } from "../src/repository";
import { createRemote, git, tempDir } from "./git-fixtures";

describe("remoteDefaultBranch", () => {
  it("names the remote's default branch while the checkout is on a preview branch", () => {
    const remote = createRemote();
    const checkout = join(tempDir("default-branch"), "repo");
    git(join(checkout, ".."), "clone", "-q", remote.bare, checkout);
    git(checkout, "switch", "-q", "--no-track", "-c", "preview/u");
    expect(remoteDefaultBranch(checkout)).toBe("main");
  });

  it("is undefined for a clone whose origin/HEAD is unset, so the host keeps cutting from HEAD", () => {
    const remote = createRemote();
    const checkout = join(tempDir("default-branch-unset"), "repo");
    git(join(checkout, ".."), "clone", "-q", remote.bare, checkout);
    git(checkout, "remote", "set-head", "origin", "--delete");
    expect(remoteDefaultBranch(checkout)).toBeUndefined();
  });

  it("is undefined for a repository that names no default, so the host keeps its checked-out branch", () => {
    const repo = tempDir("default-branch-none");
    git(repo, "init", "-q", "-b", "trunk");
    git(repo, "commit", "-q", "--allow-empty", "-m", "first");
    expect(remoteDefaultBranch(repo)).toBeUndefined();
  });
});
