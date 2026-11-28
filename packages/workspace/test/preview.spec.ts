/**
 * `buildPreview` and `previewStatus` on real repositories: the paths the goal
 * check (`goals/workspace/preview-in-flight/`) does not drive through the
 * command, because the command has no way in to them: a run's recorded
 * result, a lockfile branch the person opts in, a branch whose work merged,
 * and what the status reads.
 */
import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localWorkspaceHost } from "../src/local-host";
import { buildPreview, previewStatus, type PreviewOptions } from "../src/preview";
import { createRemote, git, tempDir } from "./git-fixtures";

let root: string;
let primary: string;

/** A worktree under the host's root on a new branch from origin/main, with one commit adding `file`. */
function feature(branch: string, file = `${branch}.txt`, content = `${branch}\n`): string {
  const dir = join(root, branch);
  git(primary, "worktree", "add", "-q", "-b", branch, dir, "origin/main");
  writeFileSync(join(dir, file), content);
  git(dir, "add", file);
  git(dir, "commit", "-q", "-m", `${branch} work`);
  return git(dir, "rev-parse", "HEAD");
}

function options(extra: Partial<PreviewOptions> = {}): PreviewOptions {
  const host = localWorkspaceHost({
    root,
    remotes: { allow: [] },
    localRepositories: [primary],
    source: () => ({ kind: "refused", reason: "listing-only", message: "none" }),
  });
  return { host, primary, user: "u", ...extra };
}

const inPreview = (branch: string) => {
  try {
    git(primary, "merge-base", "--is-ancestor", `refs/heads/${branch}`, "HEAD");
    return true;
  } catch {
    return false;
  }
};

beforeEach(() => {
  root = tempDir("preview-runs");
  const remote = createRemote("marker A");
  primary = join(tempDir("preview-primary"), "repo");
  git(join(primary, ".."), "clone", "-q", remote.bare, primary);
  git(primary, "config", "--local", "user.email", "test@example.com");
  git(primary, "config", "--local", "user.name", "test");
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("the preview's gate 1", () => {
  it("reads a run's recorded result for exactly the tip it judges, and runs no check then", async () => {
    const tip = feature("export");
    const asked: string[] = [];
    // A check that would fail if it ran: the recorded green result must stand instead.
    const report = await buildPreview(
      options({
        checks: ["node -e process.exit(1)"],
        recorded: async (branch, at) => {
          asked.push(`${branch}@${at}`);
          return at === tip ? true : undefined;
        },
      }),
    );
    expect(asked).toEqual([`export@${tip}`]);
    expect(inPreview("export")).toBe(true);
    expect(report.leftOut).toEqual([]);
  });

  it("runs the checks when the record is for another tip, and leaves a red branch out", async () => {
    feature("export");
    const report = await buildPreview(options({ checks: ["node -e process.exit(1)"], recorded: async () => undefined }));
    expect(inPreview("export")).toBe(false);
    expect(report.leftOut.map((left) => [left.branch, left.reason.kind])).toEqual([["export", "checks-red"]]);
  });
});

describe("a branch that changes the lockfile", () => {
  it("is left out as install owed, unless the person opts it in; then it merges and the build says it was not boot-checked", async () => {
    feature("deps", "pnpm-lock.yaml", "lock: 2\n");
    const boots = [{ id: "app", command: ["node", "-e", "process.exit(1)"] as [string, ...string[]], loaded: "/" }];
    const skipped = await buildPreview(options({ boots }));
    expect(inPreview("deps")).toBe(false);
    expect(skipped.leftOut[0]?.reason).toEqual({ kind: "install-owed", files: ["pnpm-lock.yaml"] });

    // A boot that would fail: an opted-in build must not run it, since the install it needs is owed.
    const opted = await buildPreview(options({ boots, optIn: ["deps"] }));
    expect(inPreview("deps")).toBe(true);
    expect(opted.installOwed).toEqual(["deps"]);
    expect(opted.notBootChecked).toBe("not boot-checked until installed");
  });
});

describe("in flight", () => {
  it("leaves out a branch whose work merged, and names a listed branch that doesn't exist", async () => {
    feature("export");
    feature("landed");
    git(primary, "config", "--local", "--add", "preview.branch", "gone");
    const report = await buildPreview(options({ merged: async (branch) => branch === "landed" }));
    expect(report.landed).toEqual(["landed"]);
    expect(inPreview("landed")).toBe(false);
    expect(inPreview("export")).toBe(true);
    expect(report.leftOut).toEqual([{ branch: "gone", tip: null, reason: { kind: "missing" } }]);
  });

  it("names a worktree with uncommitted work as not fully shown, and still merges its commits", async () => {
    feature("export");
    writeFileSync(join(root, "export", "wip.txt"), "unsaved\n");
    const report = await buildPreview(options());
    expect(inPreview("export")).toBe(true);
    expect(existsSync(join(primary, "wip.txt"))).toBe(false);
    expect(report.notFullyShown.map((entry) => [entry.branch, entry.why])).toEqual([["export", "uncommitted changes"]]);
  });
});

describe("the status", () => {
  it("reads the last build against the branches now: a moved tip, a branch the build never saw, a hand commit", async () => {
    expect((await previewStatus(options())).lastBuild).toBeNull();
    feature("export");
    await buildPreview(options());
    expect(await previewStatus(options())).toMatchObject({ on: true, moved: [], unseen: [], handled: false });

    writeFileSync(join(root, "export", "more.txt"), "more\n");
    git(join(root, "export"), "add", "more.txt");
    git(join(root, "export"), "commit", "-q", "-m", "more");
    feature("login");
    writeFileSync(join(primary, "hand.txt"), "mine\n");
    git(primary, "add", "hand.txt");
    git(primary, "commit", "-q", "-m", "hand");
    expect(await previewStatus(options())).toMatchObject({ moved: ["export"], unseen: ["login"], handled: true });
  });
});
