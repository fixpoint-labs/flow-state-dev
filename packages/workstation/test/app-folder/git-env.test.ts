/**
 * The start hook's git reads only the folder it opened (the workspace's host git, whose environment
 * is an allowlist): a `GIT_DIR` in the environment Workstation was started with points it nowhere else,
 * so a folder no repository holds still has coding off. (A folder another user owns: the app kit's
 * `repositoryTop`, tested with its CLI.)
 */
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { codingState } from "../../server/coding-state.ts";
import { resolveSettings } from "../../server/kit.ts";

const roots: string[] = [];
afterEach(() => {
  delete process.env.GIT_DIR;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const temp = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), `workstation-git-env-${name}-`));
  roots.push(dir);
  return dir;
};

describe("the git Workstation runs", () => {
  it("ignores a GIT_DIR in its environment: a folder no repository holds still has coding off", async () => {
    const elsewhere = temp("elsewhere");
    execFileSync("git", ["init", "-q", elsewhere]);
    const folder = temp("folder");
    process.env.GIT_DIR = join(elsewhere, ".git");
    expect(await codingState(folder, resolveSettings({}, {}))).toMatchObject({ on: false, repository: null, reason: `no git repository holds ${folder}` });
  }, 60_000);
});
