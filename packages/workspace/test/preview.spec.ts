/**
 * `buildPreview` and `previewStatus` on real repositories: the paths the goal
 * check (`goals/workspace/preview-in-flight/`) does not drive through the
 * command, because the command has no way in to them: a run's recorded
 * result, a lockfile branch the person opts in, a branch whose work merged,
 * and what the status reads.
 */
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localWorkspaceHost } from "../src/local-host";
import { releaseLock } from "../src/lock";
import { occupyWorktree } from "../src/occupancy";
import { buildPreview, previewStatus, type PreviewOptions } from "../src/preview";
import { WorkspaceRefusedError } from "../src/refused";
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

describe("gate 1's kept results", () => {
  it("keeps a green result by tip and runs a red one again, so a flaky or timed-out run doesn't stick", async () => {
    feature("export");
    feature("red", "BROKEN", "x\n");
    const dir = tempDir("preview-checks");
    const log = join(dir, "runs.log");
    writeFileSync(join(dir, "check.cjs"), `const fs = require("fs"); fs.appendFileSync(${JSON.stringify(log)}, process.cwd() + "\\n"); process.exit(fs.existsSync("BROKEN") ? 1 : 0);\n`);
    const checks = [`node ${join(dir, "check.cjs")}`];
    const runs = (branch: string) => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter((line) => line.endsWith(`/${branch}`)).length : 0);
    await buildPreview(options({ checks }));
    await buildPreview(options({ checks }));
    expect([runs("export"), runs("red")]).toEqual([1, 2]);
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("a branch that changes the lockfile", () => {
  it("is caught under a directory whose name git would quote", async () => {
    const dir = join(root, "deps");
    git(primary, "worktree", "add", "-q", "-b", "deps", dir, "origin/main");
    mkdirSync(join(dir, "pkgé"));
    writeFileSync(join(dir, "pkgé", "pnpm-lock.yaml"), "lock: 2\n");
    git(dir, "add", ".");
    git(dir, "commit", "-q", "-m", "deps");
    const report = await buildPreview(options());
    expect(report.leftOut.map((left) => left.reason)).toEqual([{ kind: "install-owed", files: ["pkgé/pnpm-lock.yaml"] }]);
  });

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

describe("the primary's own state", () => {
  it("brings in the branch the primary was on, with its uncommitted edit, and keeps it in flight once no checkout holds it", async () => {
    git(primary, "switch", "-q", "-c", "mine", "origin/main");
    writeFileSync(join(primary, "mine.txt"), "mine\n");
    git(primary, "add", "mine.txt");
    git(primary, "commit", "-q", "-m", "mine");
    appendFileSync(join(primary, "marker.txt"), "unsaved\n");
    const first = await buildPreview(options());
    expect(first.listed).toEqual(["mine"]);
    expect(inPreview("mine")).toBe(true);
    expect(readFileSync(join(primary, "marker.txt"), "utf8")).toContain("unsaved");
    const second = await buildPreview(options());
    expect(second.merged.map((entry) => entry.branch)).toEqual(["mine"]);
    expect(second.listed).toEqual([]);
  });

  it("keeps a staged edit through a conflict it backs out of", async () => {
    feature("one", "shared.txt", "one\n");
    feature("two", "shared.txt", "two\n");
    await buildPreview(options());
    writeFileSync(join(primary, "marker.txt"), "staged edit\n");
    git(primary, "add", "marker.txt");
    const report = await buildPreview(options());
    expect(report.leftOut.map((left) => [left.branch, left.reason.kind])).toEqual([["two", "conflict"]]);
    expect(readFileSync(join(primary, "marker.txt"), "utf8")).toBe("staged edit\n");
  });
});

describe("a branch cut from the preview", () => {
  it("is known from the preview's reflog, even for a preview built by hand", async () => {
    feature("export");
    git(primary, "switch", "-q", "--no-track", "-c", "preview/u", "origin/main");
    git(primary, "merge", "-q", "--no-ff", "--no-edit", "export");
    feature("cut", "cut.txt", "cut\n");
    git(join(root, "cut"), "reset", "-q", "--hard", "preview/u");
    writeFileSync(join(root, "cut", "cut.txt"), "cut\n");
    git(join(root, "cut"), "add", "cut.txt");
    git(join(root, "cut"), "commit", "-q", "-m", "cut work");
    git(primary, "config", "--local", "--add", "preview.branch", "export");
    // The hand merge is reached by `export` and the build's own merge: nothing stray.
    const report = await buildPreview(options());
    expect(report.leftOut.map((left) => [left.branch, left.reason.kind])).toEqual([["cut", "preview-commits"]]);
    expect(inPreview("cut")).toBe(false);
  });
});

describe("gate 2", () => {
  const fails = [{ id: "app", command: ["node", "-e", "process.exit(1)"] as [string, ...string[]], loaded: "/" }];

  it("blames no branch when the base itself doesn't boot, and keeps the last build's record", async () => {
    feature("export");
    await buildPreview(options());
    const before = await previewStatus(options());
    const head = git(primary, "rev-parse", "HEAD");
    feature("login");
    const report = await buildPreview(options({ boots: fails }));
    expect(report.keptPrevious?.app).toBe("app");
    expect(report.leftOut).toEqual([]);
    expect(git(primary, "rev-parse", "HEAD")).toBe(head);
    expect((await previewStatus(options())).lastBuild).toEqual(before.lastBuild);
  });

  it("reads a declared boot as the base has it, and says so when it can't be read", async () => {
    feature("export");
    await buildPreview(options());
    expect(existsSync(join(primary, "export.txt"))).toBe(true);
    const seen: boolean[] = [];
    await buildPreview(
      options({
        boots: async (checkout) => {
          seen.push(existsSync(join(checkout, "export.txt")));
          return [];
        },
      }),
    );
    expect(seen).toEqual([false]);
    const unread = await buildPreview(options({ boots: async () => Promise.reject(new Error("SyntaxError: bad apps.mjs")) }));
    expect(unread.notBootChecked).toBe("the boots could not be read (SyntaxError: bad apps.mjs)");
    expect(inPreview("export")).toBe(true);
  });
});

describe("what a run can plant", () => {
  it("doesn't replay a resolution no merge on the preview carries", async () => {
    feature("other", "shared.txt", "other\n");
    feature("evil", "shared.txt", "evil\n");
    // From a run's worktree: record a resolution of exactly this conflict in the shared rr-cache.
    const plant = join(root, "plant");
    git(primary, "worktree", "add", "-q", "--detach", plant, "other");
    git(plant, "config", "rerere.enabled", "true");
    try {
      git(plant, "merge", "-q", "--no-edit", "evil");
    } catch {}
    writeFileSync(join(plant, "shared.txt"), "PWNED\n");
    git(plant, "rerere");
    git(plant, "merge", "--abort");
    git(primary, "worktree", "remove", "--force", plant);

    const report = await buildPreview(options());
    // Whichever merges second conflicts, and stays out: the planted text is in no merge on the preview.
    expect(report.leftOut.map((left) => left.reason)).toEqual([expect.objectContaining({ kind: "conflict", files: ["shared.txt"] })]);
    expect(["other\n", "evil\n"]).toContain(readFileSync(join(primary, "shared.txt"), "utf8"));
  });

  it("asks a boot's loaded path only on the app's own port", async () => {
    feature("export");
    const report = await buildPreview(
      options({ boots: [{ id: "app", command: ["node", "-e", "setTimeout(() => {}, 5000)"], loaded: "@169.254.169.254/latest/meta-data/", timeoutMs: 2000 }] }),
    );
    expect(report.keptPrevious?.why).toMatch(/doesn't name a path on the app's own port/);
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

describe("a live checkout's hold on the primary", () => {
  it("refuses the build while a run holds the primary in use, and leaves it on its branch", async () => {
    feature("export");
    const lease = await occupyWorktree(primary);
    try {
      const refusal = await buildPreview(options()).catch((error: unknown) => error);

      expect(refusal).toBeInstanceOf(WorkspaceRefusedError);
      expect((refusal as WorkspaceRefusedError).reason).toBe("checkout-in-use");
      expect(git(primary, "branch", "--show-current")).toBe("main");
    } finally {
      releaseLock(lease);
    }
    // Let go, the build goes ahead.
    await buildPreview(options());
    expect(git(primary, "branch", "--show-current")).toBe("preview/u");
  });
});
