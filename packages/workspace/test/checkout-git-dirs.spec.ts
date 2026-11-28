/**
 * `checkoutGitDirs`: what a sandboxed run must be able to write for git to
 * work in its worktree checkout, found from the host's side.
 *
 * A Codex run in `workspace-write` could not add, commit or fetch in its
 * checkout: the index, `FETCH_HEAD` and the objects all live in the primary
 * repository's `.git`. These specs pin the set handed to the sandbox, and
 * that it never includes the primary's `config` or `hooks`.
 */
import { mkdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkoutGitDirs } from "../src/checkout-git-dirs";
import { git, tempDir } from "./git-fixtures";

/** A repository with one commit and a linked worktree at `<root>/runs/<name>`. */
function repoWithWorktree(name = "run1") {
  const root = realpathSync(tempDir("git-dirs"));
  const repo = join(root, "primary");
  mkdirSync(repo);
  git(repo, "init", "-q", "-b", "main");
  git(repo, "commit", "-q", "--allow-empty", "-m", "init");
  const checkout = join(root, "runs", name);
  git(repo, "worktree", "add", "-q", "-b", name, checkout);
  return { root, repo, checkout, common: join(repo, ".git") };
}

describe("checkoutGitDirs", () => {
  it("names the worktree's own git dir and the common objects, refs and logs, and never config or hooks", () => {
    const { repo, checkout, common } = repoWithWorktree();
    const dirs = checkoutGitDirs(repo, checkout);
    expect(dirs).toEqual([join(common, "worktrees", "run1"), join(common, "objects"), join(common, "refs"), join(common, "logs")]);
    expect(dirs).not.toContain(common);
    for (const dir of dirs) expect([join(common, "config"), join(common, "hooks")].some((p) => p.startsWith(dir))).toBe(false);
  });

  it("finds a worktree git named apart from its folder, as git does on a clash", () => {
    const { root, repo, common } = repoWithWorktree("run1");
    const other = join(root, "elsewhere", "run1");
    git(repo, "worktree", "add", "-q", "-b", "second", other);
    expect(checkoutGitDirs(repo, other)[0]).toBe(join(common, "worktrees", "run11"));
  });

  it("ignores where the checkout's own `.git` file points, which the run can rewrite", () => {
    const { root, repo, checkout, common } = repoWithWorktree("run1");
    const victim = join(root, "runs", "victim");
    git(repo, "worktree", "add", "-q", "-b", "victim", victim);
    // The run points its `.git` at another run's git dir, then swaps it for a link to that checkout's `.git`.
    writeFileSync(join(checkout, ".git"), `gitdir: ${join(common, "worktrees", "victim")}\n`);
    expect(checkoutGitDirs(repo, checkout)[0]).toBe(join(common, "worktrees", "run1"));
    rmSync(join(checkout, ".git"));
    symlinkSync(join(victim, ".git"), join(checkout, ".git"));
    expect(checkoutGitDirs(repo, checkout)[0]).toBe(join(common, "worktrees", "run1"));
  });

  it("names nothing for a checkout that is not a worktree of the repository", () => {
    const { root, repo } = repoWithWorktree();
    const stray = join(root, "stray");
    mkdirSync(stray);
    expect(checkoutGitDirs(repo, stray)).toEqual([]);
    expect(checkoutGitDirs(join(root, "missing"), stray)).toEqual([]);
  });

  it("resolves the common dir when the repository is itself a linked worktree", () => {
    const { root, repo, checkout, common } = repoWithWorktree("outer");
    const nested = join(root, "nested");
    git(checkout, "worktree", "add", "-q", "-b", "nested", nested);
    expect(checkoutGitDirs(checkout, nested)).toEqual([
      join(common, "worktrees", "nested"),
      join(common, "objects"),
      join(common, "refs"),
      join(common, "logs"),
    ]);
    expect(checkoutGitDirs(repo, nested)[0]).toBe(join(common, "worktrees", "nested"));
  });
});
