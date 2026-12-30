/**
 * `checkoutGitDirs`: what a sandboxed run must be able to write for git to
 * work in its worktree checkout, found from the host's side.
 *
 * A Codex run in `workspace-write` could not add, commit or fetch in its
 * checkout: the index, `FETCH_HEAD`, the objects and the refs all live in the
 * primary repository's git dir. These specs pin the set handed to the
 * sandbox: enough for the run's own branch, and never the primary's `config`,
 * `hooks`, or a branch outside the run's folder such as `main`.
 */
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkoutGitDirs } from "../src/checkout-git-dirs";
import { git, tempDir } from "./git-fixtures";

/** A repository with one commit, an `origin` it has fetched, and a linked worktree at `<root>/runs/<name>` on `workstation/<name>`. */
function repoWithWorktree(name = "run1") {
  const root = realpathSync(tempDir("git-dirs"));
  const repo = join(root, "primary");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "init");
  git(root, "init", "-q", "--bare", "remote.git");
  git(repo, "remote", "add", "origin", join(root, "remote.git"));
  git(repo, "push", "-q", "origin", "main");
  git(repo, "fetch", "-q", "origin");
  const checkout = join(root, "runs", name);
  const branch = `workstation/${name}`;
  git(repo, "worktree", "add", "-q", "-b", branch, checkout);
  return { root, repo, checkout, branch, common: join(repo, ".git") };
}

/** What a run on a `workstation/` branch is handed, past its own administrative directory. */
const shared = (common: string) => [
  join(common, "objects"),
  join(common, "refs", "heads", "workstation"),
  join(common, "logs", "refs", "heads", "workstation"),
  join(common, "refs", "remotes", "origin"),
  join(common, "logs", "refs", "remotes", "origin"),
];

describe("checkoutGitDirs", () => {
  it("names the worktree's own git dir, objects, the branch's folder and origin's tracking refs, never config, hooks or main", () => {
    const { repo, checkout, branch, common } = repoWithWorktree();
    const dirs = checkoutGitDirs({ repository: repo, checkout, branch });
    expect(dirs).toEqual([join(common, "worktrees", "run1"), ...shared(common)]);
    const unwritable = [common, join(common, "config"), join(common, "hooks"), join(common, "refs"), join(common, "refs", "heads", "main"), join(common, "refs", "stash")];
    for (const path of unwritable) expect(dirs.some((dir) => path === dir || path.startsWith(`${dir}/`))).toBe(false);
  });

  it("names no branch folder for a branch with none, since that folder is every branch", () => {
    const { repo, root, common } = repoWithWorktree();
    const plain = join(root, "runs", "plain");
    git(repo, "worktree", "add", "-q", "-b", "plain", plain);
    const dirs = checkoutGitDirs({ repository: repo, checkout: plain, branch: "plain" });
    expect(dirs).not.toContain(join(common, "refs", "heads"));
    expect(dirs).toEqual([join(common, "worktrees", "plain"), join(common, "objects"), join(common, "refs", "remotes", "origin"), join(common, "logs", "refs", "remotes", "origin")]);
  });

  it("refuses a branch name that would climb out of refs/heads", () => {
    const { repo, checkout, common } = repoWithWorktree();
    const dirs = checkoutGitDirs({ repository: repo, checkout, branch: "../../hooks/x" });
    expect(dirs.some((dir) => dir.includes("hooks"))).toBe(false);
    expect(dirs[0]).toBe(join(common, "worktrees", "run1"));
  });

  it("finds a worktree git dir named apart from its folder, as git does on a clash", () => {
    const { root, repo, common } = repoWithWorktree("run1");
    const other = join(root, "elsewhere", "run1");
    git(repo, "worktree", "add", "-q", "-b", "workstation/second", other);
    expect(checkoutGitDirs({ repository: repo, checkout: other, branch: "workstation/second" })[0]).toBe(join(common, "worktrees", "run11"));
  });

  it("ignores where the checkout's own `.git` file points, which the run can rewrite", () => {
    const { root, repo, checkout, branch, common } = repoWithWorktree("run1");
    const victim = join(root, "runs", "victim");
    git(repo, "worktree", "add", "-q", "-b", "workstation/victim", victim);
    // The run points its `.git` at another run's git dir, then swaps it for a link to that checkout's `.git`.
    writeFileSync(join(checkout, ".git"), `gitdir: ${join(common, "worktrees", "victim")}\n`);
    expect(checkoutGitDirs({ repository: repo, checkout, branch })[0]).toBe(join(common, "worktrees", "run1"));
    rmSync(join(checkout, ".git"));
    symlinkSync(join(victim, ".git"), join(checkout, ".git"));
    expect(checkoutGitDirs({ repository: repo, checkout, branch })[0]).toBe(join(common, "worktrees", "run1"));
  });

  it("names nothing for a checkout that is not a worktree of the repository", () => {
    const { root, repo, branch } = repoWithWorktree();
    const stray = join(root, "stray");
    mkdirSync(stray);
    expect(checkoutGitDirs({ repository: repo, checkout: stray, branch })).toEqual([]);
    expect(checkoutGitDirs({ repository: join(root, "missing"), checkout: stray, branch })).toEqual([]);
  });

  it("resolves the common dir when the repository is itself a linked worktree", () => {
    const { root, checkout, common } = repoWithWorktree("outer");
    const nested = join(root, "nested");
    git(checkout, "worktree", "add", "-q", "-b", "workstation/nested", nested);
    expect(checkoutGitDirs({ repository: checkout, checkout: nested, branch: "workstation/nested" })).toEqual([
      join(common, "worktrees", "nested"),
      ...shared(common),
    ]);
  });
  // Git deletes a loose ref's folder once its refs are packed (`gc`, `pack-refs --all`).
  it("makes the branch folder and the remote's tracking refs when packing removed them, so the next run still commits", () => {
    const { repo, checkout, branch, common } = repoWithWorktree();
    git(repo, "pack-refs", "--all");
    rmSync(join(common, "refs", "heads", "workstation"), { recursive: true, force: true });
    rmSync(join(common, "logs", "refs", "heads", "workstation"), { recursive: true, force: true });
    rmSync(join(common, "refs", "remotes"), { recursive: true, force: true });
    rmSync(join(common, "logs", "refs", "remotes"), { recursive: true, force: true });

    expect(checkoutGitDirs({ repository: repo, checkout, branch })).toEqual([join(common, "worktrees", "run1"), ...shared(common)]);
  });

  it("finds the remote in the repository's config when its tracking refs are all packed", () => {
    const { repo, checkout, branch, common } = repoWithWorktree();
    git(repo, "remote", "rename", "origin", "upstream");
    git(repo, "pack-refs", "--all");
    rmSync(join(common, "refs", "remotes"), { recursive: true, force: true });

    const dirs = checkoutGitDirs({ repository: repo, checkout, branch });
    expect(dirs).toContain(join(common, "refs", "remotes", "upstream"));
    expect(dirs).toContain(join(common, "logs", "refs", "remotes", "upstream"));
  });

  it("names no directory reached through a link, and makes none through one", () => {
    const { root, repo, checkout, branch, common } = repoWithWorktree();
    const outside = join(root, "outside");
    mkdirSync(join(outside, "heads", "workstation"), { recursive: true });
    rmSync(join(common, "logs", "refs"), { recursive: true, force: true });
    symlinkSync(outside, join(common, "logs", "refs"));

    const dirs = checkoutGitDirs({ repository: repo, checkout, branch });
    expect(dirs.some((dir) => dir.startsWith(join(common, "logs")))).toBe(false);
    // `logs/refs/remotes/origin` is missing behind the link: nothing is made there.
    expect(() => realpathSync(join(outside, "remotes"))).toThrow();
  });
});
