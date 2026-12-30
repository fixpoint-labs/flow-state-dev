/**
 * A home directory kept under git (dotfiles) holds every folder below it. The start hook refuses a
 * folder whose enclosing repository's top is `$HOME`, naming that repository and the `git init` that
 * gives the folder its own; a folder inside an ordinary repository below `$HOME` (a monorepo package)
 * still works in it. The check is the app kit's `workingRepositoryTop`: `init`'s refusal, a top
 * above `$HOME` and a symlinked `$HOME` are tested with its CLI.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openAppFolder } from "@flow-state-dev/app/host";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { workstationApp } from "../../server/app.ts";
import { workstation } from "../../kit.mts";

const HOME = process.env.HOME;
const roots: string[] = [];
afterEach(() => {
  process.env.HOME = HOME;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const temp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "workstation-home-repo-")));
  roots.push(dir);
  return dir;
};

/** A Workstation folder at `folder`, started as `flow-state start` would start it. */
async function start(folder: string) {
  mkdirSync(join(folder, ".flow-state"), { recursive: true });
  writeFileSync(join(folder, ".flow-state", "settings.json"), "{}\n");
  const opened = await openAppFolder({ app: "workstation", kit: workstation, workingRoot: folder, principals: "single", write: () => {} });
  // The scripted coding agents: a real one's readiness check runs the machine's `claude`, which writes
  // into the temp $HOME this test deletes. Stopping the app ends that check (FIX-3236).
  return workstationApp(opened, { modelResolver: scriptedModels({}) as never, scriptedHarnessStepMs: 50 });
}

describe("a repository at or above $HOME", () => {
  it("refuses a folder in a repository whose top is $HOME, naming it and the git init fix", async () => {
    const home = temp();
    execFileSync("git", ["init", "-q", home]);
    process.env.HOME = home;
    const folder = join(home, "Workstation");
    const refused = start(folder);
    await expect(refused).rejects.toThrow(home);
    await expect(refused).rejects.toThrow(`git init ${folder}`);
  }, 60_000);

  it("still works in a monorepo below $HOME from a package folder inside it", async () => {
    const home = temp();
    process.env.HOME = home;
    const mono = join(home, "mono");
    mkdirSync(mono);
    execFileSync("git", ["init", "-q", mono]);
    const state = await start(join(mono, "packages", "app"));
    await state.dispose().catch(() => {});
  }, 60_000);
});
