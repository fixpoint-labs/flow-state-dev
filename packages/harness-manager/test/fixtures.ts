/**
 * The stand-in source repository the checkout tests cut worktrees from.
 *
 * Owned by this package's tests because three of them need it — `workspace`,
 * `run-record` and `guards` — and it is a *git repository* fixture rather than
 * a board fixture.
 */
import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** A real git repository with one commit, so `worktree add` has something to cut. */
export function seedRepo(dir: string): void {
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: dir, stdio: "pipe", encoding: "utf8" });
  git("init", "--initial-branch=main", ".");
  git("config", "user.email", "conductor@example.test");
  git("config", "user.name", "Conductor Test");
  // **A stand-in repository has tracked content, because a real one does.**
  // These fixtures committed nothing, so every worktree cut from them had zero
  // tracked files — which makes a half-populated checkout indistinguishable from
  // a complete one (`git ls-files --deleted` is empty either way), and that
  // distinction is what the provisioning marker is now corroborated against.
  // Another fixture that had drifted from the thing it stands for.
  writeFileSync(join(dir, "tracked.txt"), "content the checkout should carry\n");
  // **A stand-in source repository ignores nothing, because a real one needn't.**
  // The host writes the run files' rule into the repository's info/exclude
  // before it provisions (epic FIX-3165 D6), so a fixture carrying the rule in
  // its own .gitignore would pass whether or not the host wrote it.
  git("add", "tracked.txt");
  git("commit", "-m", "root");
  // **A stand-in source repository has an `origin`, because a real one does.**
  // The implement phase's completion probe reads it, and `conductorFlow` now
  // refuses a source repo without one — a guard that exists because the failure
  // otherwise lands after a paid agent run, once per retry. These fixtures had
  // no remote at all, so every flow built here was one the probe could not have
  // run against; the specs passed only because the probe is stubbed. Nothing
  // resolves this URL: the phase's `gh` call is replaced in every test that
  // reaches it.
  git("remote", "add", "origin", "https://github.com/fixpoint-labs/conductor-fixture.git");
}

/**
 * The folders a test app hands `createFlowState` to read `tree`, a folder
 * named `workforce`: its parent, as the app's own folder scope, trusted here.
 */
export function workforceFolders(tree: string): { scopes: { path: string; scope: "folder" }[]; trusted: (root: string) => boolean } {
  if (basename(tree) !== "workforce") throw new Error(`workforceFolders: "${tree}" is not a folder named workforce`);
  const app = dirname(tree);
  return { scopes: [{ path: app, scope: "folder" }], trusted: (root) => root === app };
}
