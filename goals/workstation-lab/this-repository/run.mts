/**
 * Goal: this repository runs Workstation on itself from its committed `.flow-state/`, as any
 * repository would, and every way of starting it by hand in a checkout opens that one folder.
 * Run on a clone of this repository at HEAD, under a scratch home, so the developer's own
 * checkout, store and trust record are never touched. See goal.md for the legs and the control.
 *
 * Setup clones and asks fsdev at the root before anything is trusted; leg f grades that beside
 * what fsdev says once leg a has trusted the root. Legs run a, b, f, c.
 *
 *   pnpm tsx goals/workstation-lab/this-repository/run.mts
 *   GOAL_CONTROL=no-folder …     deletes the clone's .flow-state/settings.json (`--list` names its tags)
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, viewRef } from "@flow-state-dev/client";
import { oldLayoutProblem } from "@flow-state-dev/core/flow-state-dir";
import { OLD_LAYOUT } from "../../../packages/workstation/server/kit.ts";
import { freePort, goalTmpDir, intentFreeEnv, REPO_ROOT, startHost, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { serveWorkstationFolder } from "../lab.mts";

const BIN = join(REPO_ROOT, "packages/workstation/bin/flow-state.mjs");
const TSX = join(REPO_ROOT, "node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");
const USER = "u_goal";

const dir = goalTmpDir("workstation-this-repository");
const HOME = join(dir, "home");
mkdirSync(join(HOME, ".flow-state"), { recursive: true });
// Who the page acts as is the person's own setting, never the folder's.
writeFileSync(join(HOME, ".flow-state", "settings.json"), `${JSON.stringify({ workstation: { user: USER } })}\n`);
const ENV = intentFreeEnv(process.env, { HOME, NO_COLOR: "1", GOAL_CONTROL: "", GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200" });
for (const name of Object.keys(ENV)) if (/^WORKSTATION_/.test(name)) delete ENV[name];

const said = (run: { stdout: string; stderr: string }) => `${run.stdout}${run.stderr}`;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd, encoding: "utf8" });

/** A clone of this repository at HEAD: the committed `.flow-state/` and nothing of the checkout's own. */
function clone(name: string): string {
  const to = join(dir, name);
  execFileSync("git", ["clone", "-q", "--local", REPO_ROOT, to]);
  return to;
}

const folderLine = (log: string) => log.split("\n").find((line) => line.trim().startsWith("Folder:"))?.trim();
const storeOf = (root: string) => join(root, ".flow-state", "data", "workstation", "workstation.sqlite");

/** What `fsdev run` prints in `cwd`, with `cwd` written as `<root>`: its key loading, then the missing flow. */
const fsdevSays = (cwd: string) => said(spawnSync(TSX, [FSDEV, "run", "goal-probe", "act"], { cwd, env: ENV, encoding: "utf8", timeout: 120_000 })).replaceAll(cwd, "<root>");

await goal("workstation-lab › this repository runs Workstation on itself", { model: "n/a" })
  // With no committed folder, `start <clone>` refuses it, init writes one, and the root's commands aren't the committed ones.
  .control("no-folder", { mustFail: ["a:opens", "b:commands"], alsoRed: ["a:clean"] })
  .setup(({ control }) => {
    if (!existsSync(join(REPO_ROOT, "packages/workstation/dist-client/index.html"))) throw new Error("setup: build the pages first: pnpm --filter @flow-state-dev/workstation exec vite build");
    const root = clone("clone");
    const committed = JSON.parse(readFileSync(join(root, ".flow-state", "settings.json"), "utf8")) as { workstation: { setup: string; checks: string[] } };
    if (control === "no-folder") rmSync(join(root, ".flow-state", "settings.json"));

    // ---- f, first half: fsdev before the root is trusted (the key file is skipped) ------------------
    writeFileSync(join(root, ".env.local"), "FSD_GOAL_PROBE=1\n");
    const fsdevUntrusted = fsdevSays(root);
    const bare = clone("clone-without-folder");
    git(bare, "rm", "-q", "-r", ".flow-state");
    writeFileSync(join(bare, ".env.local"), "FSD_GOAL_PROBE=1\n");
    const fsdevWithout = fsdevSays(bare);
    return { root, committed, fsdevUntrusted, fsdevWithout };
  })
  .leg("a", "a fresh clone opens with no step first, then init changes nothing", async ({ root, fail, evidence }) => {
    // Run from the scratch parent, not the clone: the folder is opened because it is named.
    const named = await serveWorkstationFolder({ workdir: root, cwd: dir, env: ENV, port: await freePort(), log: join(dir, "a.log") });
    try {
      if (named.exited !== undefined) fail("opens", `flow-state start <clone> exited ${named.exited}: ${named.log().slice(-600)}`);
      else {
        const line = folderLine(named.log());
        if (line !== `Folder: ${root}  (named)`) fail("named", `the banner reads ${JSON.stringify(line)}`);
        if (!existsSync(storeOf(root))) fail("store", `no store at ${storeOf(root)}`);
        evidence(`${line}`);
      }
    } finally {
      stopProcessGroup(named.child);
    }
    const init = spawnSync(process.execPath, [BIN, "init", root, "--trust"], { env: ENV, encoding: "utf8", timeout: 120_000 });
    if (init.status !== 0) fail("init", `exited ${init.status}: ${said(init).slice(-400)}`);
    const dirty = git(root, "status", "--porcelain").trim();
    if (dirty !== "") fail("clean", `init left the tree changed:\n${dirty}`);
    // FIX-3199's R3: the refusal `start` itself runs, with Workstation's own list beside the app kit's.
    const old = oldLayoutProblem(root, OLD_LAYOUT);
    if (old !== undefined) fail("no-old-layout", `${old}`);
    evidence(`init exit ${init.status}, git status ${JSON.stringify(dirty)}`);
  })
  .leg("b", "start at the root with no folder named opens the root, with the committed commands", async ({ root, committed, fail, over, evidence }) => {
    const port = await freePort();
    const here = await startHost({ name: "b: flow-state start at the root", command: process.execPath, args: [BIN, "start", "--port", String(port), "--no-open"], cwd: root, env: ENV, port, ready: "/api/flows" });
    try {
      const line = folderLine(here.log());
      if (line !== `Folder: ${root}  (this folder has .flow-state/settings.json)`) fail("root", `the banner reads ${JSON.stringify(line)}`);
      if (!existsSync(storeOf(root))) fail("store", `no store at ${storeOf(root)}`);
      const me = createClient({ userId: USER, baseUrl: here.origin });
      const v = ((await me.view(viewRef("lab-context", "context"), {})) as { value?: { setup: string | null; checks: string[] } }).value;
      if (v?.setup !== committed.workstation.setup || JSON.stringify(v?.checks) !== JSON.stringify(committed.workstation.checks)) {
        fail("commands", `the app context's setup and checks ${JSON.stringify({ setup: v?.setup, checks: v?.checks })} aren't the committed ${JSON.stringify(committed.workstation)}`);
      }
      over("the app context", [JSON.stringify(v)]);
      evidence(`${line}; setup ${v?.setup}; checks ${v?.checks?.join(", ")}`);
    } finally {
      here.stop();
      await here.exited;
    }
  })
  .leg("f", "fsdev at the root: before trust the same as with no folder, skipping the key file; once trusted, reading it", async ({ root, fsdevUntrusted, fsdevWithout, fail, evidence }) => {
    if (fsdevUntrusted !== fsdevWithout) fail("same", `fsdev at the root says something else with the folder than without it:\n  with: ${fsdevUntrusted}\n  without: ${fsdevWithout}`);
    if (!fsdevUntrusted.includes("skipped <root>/.env.local")) fail("untrusted-skips", `before trust, fsdev doesn't skip the root's .env.local: ${fsdevUntrusted.slice(0, 400)}`);
    const fsdevTrusted = fsdevSays(root);
    if (fsdevTrusted.includes("skipped <root>/.env.local")) fail("trusted-reads", `after flow-state init --trust, fsdev still skips the root's .env.local`);
    evidence(`untrusted ${fsdevUntrusted.includes("skipped") ? "skips" : "reads"} .env.local, same as with no folder: ${fsdevUntrusted === fsdevWithout}; trusted ${fsdevTrusted.includes("skipped") ? "skips" : "reads"} it`);
  })
  .leg("c", "the dev script, as written in the clone, opens the root", async ({ root, fail, evidence }) => {
    // The clone shares the checkout's installed packages through links; the script is the clone's own.
    for (const pkg of [".", "packages/workstation", "packages/fsdev"]) symlinkSync(join(REPO_ROOT, pkg, "node_modules"), join(root, pkg, "node_modules"));
    const devPort = await freePort();
    const dev = await startHost({ name: "c: the dev script", command: "pnpm", args: ["run", "dev", "--port", String(devPort), "--no-open"], cwd: join(root, "packages/workstation"), env: ENV, port: devPort, ready: "/api/flows", timeoutMs: 240_000 });
    try {
      const own = join(root, "packages", "workstation", ".flow-state");
      if (existsSync(own)) fail("no-second-folder", `the dev script made ${own}`);
      const runs = join(root, ".flow-state", "data", "workstation", "runs");
      if (!existsSync(runs)) fail("root", `the dev script's data isn't under the root (no ${runs})`);
      evidence(`dev data under the root ${existsSync(runs)}, under packages/workstation ${existsSync(own)}`);
    } finally {
      dev.stop();
      await dev.exited;
    }
  })
  .run();
