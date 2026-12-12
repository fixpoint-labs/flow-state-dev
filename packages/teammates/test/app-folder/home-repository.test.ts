/**
 * A home directory kept under git (dotfiles) holds every folder below it. `teammates init` and the
 * start hook refuse a folder whose enclosing repository's top is `$HOME` or above it, naming that
 * repository and the `git init` that gives the folder its own, so the team never writes or commits
 * into the person's dotfiles; `init` refuses before it writes anything.
 * A folder inside an ordinary repository below `$HOME` (a monorepo package) still works in it.
 * Paths are compared real, so a symlinked `$HOME` doesn't get past the check.
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { openAppFolder } from "@flow-state-dev/app/host";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { teammatesApp } from "../../server/app.ts";
import { teammatesKit } from "../../server/kit.ts";

const BIN = fileURLToPath(new URL("../../bin/teammates.mjs", import.meta.url));
const HOME = process.env.HOME;
const roots: string[] = [];
afterEach(() => {
  process.env.HOME = HOME;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const temp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "teammates-home-repo-")));
  roots.push(dir);
  return dir;
};

/** A Teammates folder at `folder`, started as `teammates start` would start it. */
async function start(folder: string) {
  mkdirSync(join(folder, ".flow-state"), { recursive: true });
  writeFileSync(join(folder, ".flow-state", "settings.json"), "{}\n");
  const opened = await openAppFolder({ app: "teammates", kit: teammatesKit, workingRoot: folder, principals: "single", write: () => {} });
  return teammatesApp(opened, { modelResolver: scriptedModels({}) as never });
}

describe("a repository at or above $HOME", () => {
  it("teammates init refuses before writing anything into it", () => {
    const home = temp();
    execFileSync("git", ["init", "-q", home]);
    const folder = join(home, "Teammates");
    const ran = spawnSync(process.execPath, [BIN, "init", folder, "--trust"], { encoding: "utf8", env: { ...process.env, HOME: home } });
    expect(ran.status, ran.stdout + ran.stderr).toBe(1);
    expect(ran.stdout).toContain(`inside the git repository at ${home}`);
    expect(ran.stdout).toContain(`git init ${folder}`);
    expect(existsSync(join(folder, ".flow-state"))).toBe(false);
    expect(existsSync(join(folder, ".gitignore"))).toBe(false);
  }, 60_000);

  it("refuses a folder in a repository whose top is $HOME, naming it and the git init fix", async () => {
    const home = temp();
    execFileSync("git", ["init", "-q", home]);
    process.env.HOME = home;
    const folder = join(home, "Teammates");
    const refused = start(folder);
    await expect(refused).rejects.toThrow(home);
    await expect(refused).rejects.toThrow(`git init ${folder}`);
  }, 60_000);

  it("refuses a folder in a repository whose top is above $HOME", async () => {
    const top = temp();
    execFileSync("git", ["init", "-q", top]);
    const home = join(top, "home", "someone");
    mkdirSync(home, { recursive: true });
    process.env.HOME = home;
    await expect(start(join(home, "Teammates"))).rejects.toThrow(top);
  }, 60_000);

  it("refuses through a symlinked $HOME: paths are compared real", async () => {
    const real = temp();
    execFileSync("git", ["init", "-q", real]);
    const link = join(temp(), "home");
    symlinkSync(real, link);
    process.env.HOME = link;
    await expect(start(join(real, "Teammates"))).rejects.toThrow(/git init/);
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
