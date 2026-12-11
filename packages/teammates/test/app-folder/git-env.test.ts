/**
 * The git Teammates runs reads only the folder it opened: `GIT_DIR` and the other names that point
 * git at another repository, or load code into it, are dropped from its environment, so a folder
 * no repository holds is refused even when the environment Teammates was started with names one.
 */
import { execFileSync } from "node:child_process";
import { chownSync } from "node:fs";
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

// A folder another uid owns (a host bind mount): git refuses it, and the start says why and what to do,
// never that it isn't a repository. Needs root to give the folder away.
describe("a folder another user owns", () => {
  it.runIf(process.getuid?.() === 0)("is refused naming its owner, and how to run as them or take it over", async () => {
    const folder = temp("owned");
    execFileSync("git", ["init", "-q", folder]);
    mkdirSync(join(folder, ".flow-state"));
    writeFileSync(join(folder, ".flow-state", "settings.json"), "{}\n");
    const opened = await openAppFolder({ app: "teammates", kit: teammatesKit, workingRoot: folder, principals: "single", write: () => {} });
    chownSync(folder, 12345, 12345);
    chownSync(join(folder, ".git"), 12345, 12345);
    const started = teammatesApp(opened, { modelResolver: scriptedModels({}) as never });
    await expect(started).rejects.toThrow(new RegExp(`${folder}.*uid 12345`));
    await expect(started).rejects.toThrow(/--user 12345:12345/);
    await expect(started).rejects.toThrow(/chown/);
  }, 60_000);
});

