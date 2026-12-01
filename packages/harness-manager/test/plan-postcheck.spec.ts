// FIX-2878.
/**
 * The plan-run check's answer when it has nothing to compare against.
 *
 * Why it matters: the check exists for a run whose vendor limit failed. If
 * "nothing recorded" read as "nothing written", such a run in a repository
 * whose cut or git settings were never recorded would settle as a clean plan:
 * a missing baseline must fail like an unreadable checkout, not pass.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { gitSettingsDigest, planRunWrote } from "../src/plan-postcheck";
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
