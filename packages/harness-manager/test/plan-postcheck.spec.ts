// FIX-2878.
/**
 * The plan-run check's answer when there is no recorded cut to compare with.
 *
 * Why it matters: the check exists for a run whose vendor limit failed. If
 * "no cut" read as "nothing written" in a checkout git tracks, such a run
 * would settle as a clean plan: it must fail like an unreadable checkout.
 * A place with no repository has nothing git could check.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { planRunWrote } from "../src/plan-postcheck";
import { seedRepo } from "./fixtures";

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});
const folder = () => {
  const dir = mkdtempSync(join(tmpdir(), "fsd-plan-postcheck-"));
  dirs.push(dir);
  return dir;
};

describe("the plan-run check with no recorded cut", () => {
  it("fails in a directory git tracks", async () => {
    const dir = folder();
    seedRepo(dir);
    expect(await planRunWrote({ workspacePath: dir, branch: "main", baseCommit: null })).toMatch(/has no recorded cut/);
  });

  it("passes in a directory with no repository", async () => {
    expect(await planRunWrote({ workspacePath: folder(), branch: "main", baseCommit: null })).toBeUndefined();
  });
});
