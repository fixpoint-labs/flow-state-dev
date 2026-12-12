/**
 * The start hook's git reads only the folder it opened (the workspace's host git, whose environment
 * is an allowlist): a `GIT_DIR` in the environment Teammates was started with points it nowhere else,
 * so a folder no repository holds is refused. (A folder another user owns: the app kit's
 * `repositoryTop`, tested with its CLI.)
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openAppFolder } from "@flow-state-dev/app/host";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { teammatesApp } from "../../server/app.ts";
import { teammatesKit } from "../../server/kit.ts";

const roots: string[] = [];
afterEach(() => {
  delete process.env.GIT_DIR;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const temp = (name: string) => {
  const dir = mkdtempSync(join(tmpdir(), `teammates-git-env-${name}-`));
  roots.push(dir);
  return dir;
};

describe("the git Teammates runs", () => {
  it("ignores a GIT_DIR in its environment: a folder no repository holds is still refused", async () => {
    const elsewhere = temp("elsewhere");
    execFileSync("git", ["init", "-q", elsewhere]);
    const folder = temp("folder");
    mkdirSync(join(folder, ".flow-state"));
    writeFileSync(join(folder, ".flow-state", "settings.json"), "{}\n");
    process.env.GIT_DIR = join(elsewhere, ".git");
    const opened = await openAppFolder({ app: "teammates", kit: teammatesKit, workingRoot: folder, principals: "single", write: () => {} });
    await expect(teammatesApp(opened, { modelResolver: scriptedModels({}) as never })).rejects.toThrow(/is not in a git repository/);
  }, 60_000);
});

