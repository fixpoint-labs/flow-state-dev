// FIX-2878.
/**
 * The plan-run check's answer when it has nothing to compare against.
 *
 * Why it matters: the check exists for a run whose vendor limit failed. If
 * "nothing recorded" read as "nothing written", such a run in a repository
 * whose cut or git settings were never recorded would settle as a clean plan:
 * a missing baseline must fail like an unreadable checkout, not pass.
 */
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gitSettingsDigest, ignoredInventory, planRunWrote, remadeWorktreeBaseline } from "../src/plan-postcheck";
import { seedRepo } from "./fixtures";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const repo = () => {
  const dir = mkdtempSync(join(tmpdir(), "fsd-plan-postcheck-"));
  dirs.push(dir);
  seedRepo(dir);
  return dir;
};

describe("the plan-run check with no baseline", () => {
  it("fails a run with no recorded cut in a directory git tracks", async () => {
    const dir = repo();
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: null }, {}, await gitSettingsDigest(dir))).toMatch(
      /has no recorded cut/,
    );
  });

  it("passes a run with no recorded cut in a directory with no repository: a files place has no git to check", async () => {
    const dir = mkdtempSync(join(tmpdir(), "fsd-plan-postcheck-files-"));
    dirs.push(dir);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: null }, null, null)).toBeUndefined();
  });

  it("fails a run whose git settings were never recorded when it started", async () => {
    const dir = repo();
    const { execFileSync } = await import("node:child_process");
    const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: base }, {}, null)).toMatch(/git settings unrecorded/);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: base }, {}, await gitSettingsDigest(dir))).toBeUndefined();
  });
});

// A FIFO in a settings path blocks any reader that opens it: the check must name it, at once, not wait on it.
describe("the plan-run check on a settings file swapped for a FIFO", () => {
  it("fails, naming the file, without opening it", async () => {
    const dir = repo();
    const { execFileSync } = await import("node:child_process");
    const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    const before = await gitSettingsDigest(dir);
    rmSync(join(dir, ".git", "info", "exclude"), { force: true });
    execFileSync("mkfifo", [join(dir, ".git", "info", "exclude")]);
    const started = Date.now();
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: base }, {}, before)).toBe(
      "changed its repository's git settings (info/exclude)",
    );
    expect(Date.now() - started).toBeLessThan(2_000);
  }, 15_000);

  // The config entries are parsed from a copy; git run in the checkout would still open its config.
  it("parses a regular config.worktree beside a FIFO config without waiting on the FIFO", async () => {
    const dir = repo();
    const { execFileSync } = await import("node:child_process");
    const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    writeFileSync(join(dir, ".git", "config.worktree"), "[core]\n\tbare = false\n");
    const before = await gitSettingsDigest(dir);
    rmSync(join(dir, ".git", "config"), { force: true });
    execFileSync("mkfifo", [join(dir, ".git", "config")]);
    const started = Date.now();
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: base }, {}, before)).toBe("changed its repository's git settings (config)");
    expect(Date.now() - started).toBeLessThan(2_000);
  }, 15_000);
});

describe("the plan-run check on what a run could forge", () => {
  // A size and a modification time are the run's to set; only the bytes say what changed.
  it("fails on a large hook rewritten to the same size with its modification time put back", async () => {
    const dir = repo();
    const { execFileSync } = await import("node:child_process");
    const { utimesSync } = await import("node:fs");
    const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
    const hook = join(dir, ".git", "hooks", "big");
    writeFileSync(hook, Buffer.alloc(5 * 1024 * 1024, 0x61));
    utimesSync(hook, 1_700_000_000, 1_700_000_000);
    const before = await gitSettingsDigest(dir);
    // A whole-second time, so putting it back is exact.
    const bytes = Buffer.alloc(5 * 1024 * 1024, 0x61);
    bytes[3 * 1024 * 1024] = 0x62;
    writeFileSync(hook, bytes);
    utimesSync(hook, 1_700_000_000, 1_700_000_000);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: base }, {}, before)).toBe("changed its repository's git settings (hooks/big)");
  });

  // A checkout pointed at a clean copy of its git directory would read as clean while the original changed.
  it("fails when the checkout's .git is repointed at a copy of its git directory", async () => {
    const dir = repo();
    const { execFileSync } = await import("node:child_process");
    const { cpSync } = await import("node:fs");
    const tree = join(dir, "..", `${dir.split("/").at(-1)}-wt`);
    dirs.push(tree);
    execFileSync("git", ["worktree", "add", "-q", "-b", "plan", tree], { cwd: dir });
    const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: tree, encoding: "utf8" }).trim();
    const before = await gitSettingsDigest(tree);
    const copy = `${dir}-copy`;
    dirs.push(copy);
    cpSync(join(dir, ".git"), copy, { recursive: true });
    execFileSync("git", ["config", "filter.x.clean", "/bin/cat"], { cwd: dir });
    writeFileSync(join(tree, ".git"), `gitdir: ${join(copy, "worktrees", tree.split("/").at(-1)!)}\n`);
    expect(await planRunWrote({ workspacePath: tree, branch: "plan", baseCommit: base }, {}, before)).toMatch(/repointed its checkout at another git directory/);
  });
});

describe("the plan-run check on what it can't vouch for", () => {
  const head = async (dir: string) => (await import("node:child_process")).execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

  // A config over 4 MB is hashed whole, so the host's own exempt keys would read as the run's: closed, not passed.
  it("fails closed on a config over 4 MB, naming it", async () => {
    const dir = repo();
    const { appendFileSync } = await import("node:fs");
    appendFileSync(join(dir, ".git", "config"), `[x]\n\tpad = ${"a".repeat(5 * 1024 * 1024)}\n`);
    const before = await gitSettingsDigest(dir);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: await head(dir) }, {}, before)).toMatch(/too large to check \(config\)/);
  });

  // Hooks past the inventory's cap are unread: a constant for them would pass a change among them.
  it("fails closed on more hooks than it reads, naming the folder", async () => {
    const dir = repo();
    for (let n = 0; n < 1_001; n++) writeFileSync(join(dir, ".git", "hooks", `h${String(n).padStart(4, "0")}`), "#!/bin/sh\n");
    const before = await gitSettingsDigest(dir);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: await head(dir) }, {}, before)).toMatch(/too large to check \(hooks/);
  });
});

describe("a baseline for a checkout made again", () => {
  // A shared clone deleted and cloned again is the same repository under a new inode: not a repoint.
  it("takes the new git directory's identity, so a fresh clone of the same repository passes", async () => {
    const { execFileSync } = await import("node:child_process");
    const source = repo();
    const clone = `${source}-clone`;
    dirs.push(clone);
    execFileSync("git", ["clone", "-q", source, clone]);
    const recorded = { ignored: {}, settings: await gitSettingsDigest(clone) };
    // The same repository cloned again where another host keeps its clones: another path and inode.
    const again = `${source}-again`;
    dirs.push(again);
    execFileSync("git", ["clone", "-q", source, again]);
    const remade = remadeWorktreeBaseline(recorded, { ignored: {}, settings: await gitSettingsDigest(again) });
    const base = execFileSync("git", ["rev-parse", "HEAD"], { cwd: again, encoding: "utf8" }).trim();
    expect(await planRunWrote({ workspacePath: again, branch: "main", baseCommit: base }, {}, remade.settings)).toBeUndefined();
  });
});

describe("the plan-run check on what a write changes besides bytes", () => {
  const head = async (dir: string) => (await import("node:child_process")).execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();

  // An executable bit is a write: a file made runnable can run where it couldn't.
  it("fails when a tracked file was made executable, naming it", async () => {
    const dir = repo();
    const { chmodSync } = await import("node:fs");
    const before = await gitSettingsDigest(dir);
    chmodSync(join(dir, "tracked.txt"), 0o755);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: await head(dir) }, {}, before)).toMatch(/^wrote tracked\.txt in its worktree/);
  });

  // The run-end read that decides whether a run changed anything sees a mode change too, in the worktree and the index.
  it("reads an executable bit as a change in the working tree, made in the worktree or staged", async () => {
    const { workingTreeChanged } = await import("@flow-state-dev/workspace/internal");
    const { chmodSync } = await import("node:fs");
    const { execFileSync } = await import("node:child_process");
    const dir = repo();
    expect(await workingTreeChanged(dir)).toBe(false);
    chmodSync(join(dir, "tracked.txt"), 0o755);
    expect(await workingTreeChanged(dir)).toBe(true);
    chmodSync(join(dir, "tracked.txt"), 0o644);
    execFileSync("git", ["update-index", "--chmod=+x", "tracked.txt"], { cwd: dir });
    expect(await workingTreeChanged(dir)).toBe(true);
  });

  // A size and a modification time are the run's to set; an ignored file's bytes say what changed.
  it("fails when an ignored file was rewritten at the same size with its modification time put back, naming it", async () => {
    const dir = repo();
    const { appendFileSync, utimesSync } = await import("node:fs");
    const { execFileSync } = await import("node:child_process");
    appendFileSync(join(dir, ".gitignore"), ".env\n");
    execFileSync("git", ["commit", "-qam", "ignore .env"], { cwd: dir });
    writeFileSync(join(dir, ".env"), "TOKEN=1\n");
    utimesSync(join(dir, ".env"), 1_700_000_000, 1_700_000_000);
    const settings = await gitSettingsDigest(dir);
    const ignored = await ignoredInventory(dir);
    writeFileSync(join(dir, ".env"), "TOKEN=2\n");
    utimesSync(join(dir, ".env"), 1_700_000_000, 1_700_000_000);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: await head(dir) }, ignored, settings)).toBe(
      "changed .env, which git ignores, in its worktree",
    );
  });

  // Where git keeps no executable bit (`core.fileMode` false: WSL, vfat, some shares), every file can look
  // executable: reading that as a change would fail every run there.
  it("reads no executable bit as a change in a checkout whose git keeps none", async () => {
    const { workingTreeChanged } = await import("@flow-state-dev/workspace/internal");
    const { chmodSync } = await import("node:fs");
    const { execFileSync } = await import("node:child_process");
    const dir = repo();
    execFileSync("git", ["config", "core.fileMode", "false"], { cwd: dir });
    const settings = await gitSettingsDigest(dir);
    for (const file of ["tracked.txt", ".gitignore"]) chmodSync(join(dir, file), 0o755);
    expect(await workingTreeChanged(dir)).toBe(false);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: await head(dir) }, {}, settings)).toBeUndefined();
  });
});

// Where git checks links out as plain files (`core.symlinks` false: Windows, some mounts), a link's file
// holding its target is how git left it: reading that as a change would fail every run there.
describe("a committed symlink in a checkout", () => {
  const head = async (dir: string) => (await import("node:child_process")).execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  /** A repository with `link` committed as a symlink to `tracked.txt`, then on disk as a plain file holding that target. */
  const linkAsFile = async () => {
    const { rmSync: remove, symlinkSync } = await import("node:fs");
    const { execFileSync } = await import("node:child_process");
    const dir = repo();
    symlinkSync("tracked.txt", join(dir, "link"));
    execFileSync("git", ["add", "link"], { cwd: dir });
    execFileSync("git", ["commit", "-qm", "link"], { cwd: dir });
    remove(join(dir, "link"));
    writeFileSync(join(dir, "link"), "tracked.txt");
    return { dir, git: (...args: string[]) => execFileSync("git", args, { cwd: dir }) };
  };

  it("reads as unchanged when checked out as a plain file where git keeps no links", async () => {
    const { workingTreeChanged } = await import("@flow-state-dev/workspace/internal");
    const { dir, git } = await linkAsFile();
    git("config", "core.symlinks", "false");
    const settings = await gitSettingsDigest(dir);
    expect(await workingTreeChanged(dir)).toBe(false);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: await head(dir) }, {}, settings)).toBeUndefined();
  });

  it("reads as changed when replaced by a file where git keeps links", async () => {
    const { workingTreeChanged } = await import("@flow-state-dev/workspace/internal");
    const { dir } = await linkAsFile();
    expect(await workingTreeChanged(dir)).toBe(true);
  });
});

describe("the ignored inventory's limits", () => {
  const head = async (dir: string) => (await import("node:child_process")).execFileSync("git", ["rev-parse", "HEAD"], { cwd: dir, encoding: "utf8" }).trim();
  /** A repository that ignores `*.bin` and `*.env`, with those files written as `files` gives them (a size, sparse). */
  const ignoring = async (files: Record<string, number>) => {
    const { appendFileSync, truncateSync } = await import("node:fs");
    const { execFileSync } = await import("node:child_process");
    const dir = repo();
    appendFileSync(join(dir, ".gitignore"), "*.bin\n*.env\n");
    execFileSync("git", ["commit", "-qam", "ignore"], { cwd: dir });
    for (const [name, size] of Object.entries(files)) {
      writeFileSync(join(dir, name), "");
      truncateSync(join(dir, name), size);
    }
    return dir;
  };

  // A file too large to hash is still the setup's, not the run's: only a change to it fails.
  it("passes over an unchanged ignored file too large to hash, and fails when its size changes", async () => {
    const { truncateSync } = await import("node:fs");
    const dir = await ignoring({ "build.bin": 300 * 1024 * 1024 });
    const settings = await gitSettingsDigest(dir);
    const ignored = await ignoredInventory(dir);
    const check = async () => planRunWrote({ workspacePath: dir, branch: "main", baseCommit: await head(dir) }, ignored, settings);
    expect(await check()).toBeUndefined();
    truncateSync(join(dir, "build.bin"), 301 * 1024 * 1024);
    expect(await check()).toBe("changed build.bin, which git ignores, in its worktree");
  });

  // Past the inventory's hashing budget, a file is known by its size and time: a change to them still fails.
  it("fails when a file past the hashing budget changes size, naming it", async () => {
    const dir = await ignoring({ "a.bin": 70 * 1024 * 1024, "b.env": 8 });
    const settings = await gitSettingsDigest(dir);
    const ignored = await ignoredInventory(dir);
    expect(ignored!["b.env"]).toMatch(/^size:8:/);
    writeFileSync(join(dir, "b.env"), "TOKEN=12\n");
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: await head(dir) }, ignored, settings)).toBe(
      "changed b.env, which git ignores, in its worktree",
    );
  });
});
