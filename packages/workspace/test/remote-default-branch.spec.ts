/**
 * `remoteDefaultBranch`: the base a host cuts runs from, never whatever the
 * repository has checked out. With the person's checkout on a preview branch
 * that merges every run in flight, a run cut from the checked-out branch would
 * carry all of them; and a run can repoint or delete `origin/HEAD`, so the
 * answer comes from the remote itself.
 */
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { remoteDefaultBranch } from "../src/merged";
import { createRemote, git, tempDir } from "./git-fixtures";

function clone(): { checkout: string; root: string } {
  const remote = createRemote();
  const checkout = join(tempDir("default-branch"), "repo");
  git(join(checkout, ".."), "clone", "-q", remote.bare, checkout);
  return { checkout, root: tempDir("default-branch-root") };
}

describe("remoteDefaultBranch", () => {
  it("names the remote's default branch while the checkout is on a preview branch", async () => {
    const { checkout, root } = clone();
    git(checkout, "switch", "-q", "--no-track", "-c", "preview/u");
    expect(await remoteDefaultBranch(root, checkout)).toBe("origin/main");
  });

  it("reads the remote, not origin/HEAD, which any worktree can repoint or delete", async () => {
    const { checkout, root } = clone();
    git(checkout, "branch", "-q", "evil");
    git(checkout, "update-ref", "refs/remotes/origin/evil", "HEAD");
    git(checkout, "symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/evil");
    expect(await remoteDefaultBranch(root, checkout)).toBe("origin/main");
    git(checkout, "symbolic-ref", "--delete", "refs/remotes/origin/HEAD");
    expect(await remoteDefaultBranch(root, checkout)).toBe("origin/main");
  });

  it("refuses when the pinned remote doesn't answer, rather than cut from HEAD", async () => {
    const { checkout, root } = clone();
    await remoteDefaultBranch(root, checkout);
    // Pinned on the first read: gone from disk now, so it can't answer.
    git(checkout, "remote", "set-url", "origin", join(checkout, "..", "nowhere.git"));
    const pinned = await remoteDefaultBranch(root, checkout);
    expect(pinned).toBe("origin/main");
    const fresh = tempDir("default-branch-root-2");
    await expect(remoteDefaultBranch(fresh, checkout)).rejects.toThrow(/didn't name its default branch/);
  });

  it("is undefined for a repository with no remote, so the host keeps cutting from HEAD", async () => {
    const repo = tempDir("default-branch-none");
    git(repo, "init", "-q", "-b", "trunk");
    git(repo, "commit", "-q", "--allow-empty", "-m", "first");
    expect(await remoteDefaultBranch(tempDir("default-branch-root"), repo)).toBeUndefined();
  });
});
