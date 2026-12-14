/**
 * A home directory kept under git (dotfiles) holds every folder below it. The start hook refuses a
 * folder whose enclosing repository's top is `$HOME`, naming that repository and the `git init` that
 * gives the folder its own; a folder inside an ordinary repository below `$HOME` (a monorepo package)
 * still works in it. The check is the app kit's `workingRepositoryTop`: `init`'s refusal, a top
 * above `$HOME` and a symlinked `$HOME` are tested with its CLI.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { openAppFolder } from "@flow-state-dev/app/host";
import { scriptedModels } from "../../../../labs/test-support/contract";
import { teammatesApp } from "../../server/app.ts";
import { teammates } from "../../kit.mts";

const HOME = process.env.HOME;
const roots: string[] = [];
afterEach(async () => {
  await codingAgentChecksExited();
  process.env.HOME = HOME;
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

/**
 * A start logs each coding agent's readiness without waiting for it (`logReadiness`), and Claude
 * Code's check runs `claude`, which writes `~/.claude` under the test's `$HOME` after `dispose()`
 * returns. Wait for those processes to exit, so the folder is deleted after the last write. Reads
 * Linux's /proc; elsewhere it doesn't wait.
 */
async function codingAgentChecksExited(): Promise<void> {
  if (!existsSync("/proc/self/stat")) return;
  const running = () =>
    readdirSync("/proc").some((entry) => {
      if (!/^\d+$/.test(entry)) return false;
      try {
        // The parent pid is the 4th field, after the command name in parentheses.
        const parent = Number(readFileSync(`/proc/${entry}/stat`, "utf8").replace(/^.*\) /s, "").split(" ")[1]);
        return parent === process.pid && readFileSync(`/proc/${entry}/cmdline`, "utf8").includes("claude-agent-sdk");
      } catch {
        return false;
      }
    });
  for (const until = Date.now() + 30_000; running() && Date.now() < until; ) await new Promise((resolve) => setTimeout(resolve, 100));
}

const temp = () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "teammates-home-repo-")));
  roots.push(dir);
  return dir;
};

/** A Teammates folder at `folder`, started as `teammates start` would start it. */
async function start(folder: string) {
  mkdirSync(join(folder, ".flow-state"), { recursive: true });
  writeFileSync(join(folder, ".flow-state", "settings.json"), "{}\n");
  const opened = await openAppFolder({ app: "teammates", kit: teammates, workingRoot: folder, principals: "single", write: () => {} });
  return teammatesApp(opened, { modelResolver: scriptedModels({}) as never });
}

describe("a repository at or above $HOME", () => {
  it("refuses a folder in a repository whose top is $HOME, naming it and the git init fix", async () => {
    const home = temp();
    execFileSync("git", ["init", "-q", home]);
    process.env.HOME = home;
    const folder = join(home, "Teammates");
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
