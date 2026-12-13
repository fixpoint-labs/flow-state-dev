/**
 * Goal: this repository runs Teammates on itself from its committed `.flow-state/`, as any
 * repository would, and every way of starting it by hand in a checkout opens that one folder.
 * Run on a clone of this repository at HEAD, under a scratch home, so the developer's own
 * checkout, store and trust record are never touched. See goal.md for the legs and the control.
 *
 *   pnpm tsx goals/teammates-lab/this-repository/run.mts
 *   GOAL_CONTROL=no-folder …     deletes the clone's .flow-state/settings.json: must FAIL on a and b
 */
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, viewRef } from "@flow-state-dev/client";
import { oldLayoutProblem } from "@flow-state-dev/core/flow-state-dir";
import { OLD_LAYOUT } from "../../../packages/teammates/server/kit.ts";
import { freePort, goalTmpDir, intentFreeEnv, REPO_ROOT, runGoal, startHost, stopProcessGroup } from "../../lib/index.mts";
import { serveTeammatesFolder } from "../lab.mts";

const BIN = join(REPO_ROOT, "packages/teammates/bin/teammates.mjs");
const TSX = join(REPO_ROOT, "node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");
const CONTROL = process.env.GOAL_CONTROL ?? "";
if (!["", "no-folder"].includes(CONTROL)) throw new Error(`unknown GOAL_CONTROL "${CONTROL}"`);
const USER = "u_goal";

const dir = goalTmpDir("teammates-this-repository");
const HOME = join(dir, "home");
mkdirSync(join(HOME, ".flow-state"), { recursive: true });
// Who the page acts as is the person's own setting, never the folder's.
writeFileSync(join(HOME, ".flow-state", "settings.json"), `${JSON.stringify({ teammates: { user: USER } })}\n`);
const ENV = intentFreeEnv(process.env, { HOME, NO_COLOR: "1", GOAL_CONTROL: "", GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200" });
for (const name of Object.keys(ENV)) if (/^TEAMMATES_/.test(name)) delete ENV[name];

const said = (run: { stdout: string; stderr: string }) => `${run.stdout}${run.stderr}`;
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd, encoding: "utf8" });

/** A clone of this repository at HEAD: the committed `.flow-state/` and nothing of the checkout's own. */
function clone(name: string): string {
  const to = join(dir, name);
  execFileSync("git", ["clone", "-q", "--local", REPO_ROOT, to]);
  return to;
}

const folderLine = (log: string) => log.split("\n").find((line) => line.trim().startsWith("Folder:"))?.trim();
const storeOf = (root: string) => join(root, ".flow-state", "data", "teammates", "teammates.sqlite");

/** What `fsdev run` prints in `cwd`, with `cwd` written as `<root>`: its key loading, then the missing flow. */
const fsdevSays = (cwd: string) => said(spawnSync(TSX, [FSDEV, "run", "goal-probe", "act"], { cwd, env: ENV, encoding: "utf8", timeout: 120_000 })).replaceAll(cwd, "<root>");

await runGoal(async (failures, tell) => {
  const evidence: string[] = [];
  if (!existsSync(join(REPO_ROOT, "packages/teammates/dist-client/index.html"))) throw new Error("setup: build the pages first: pnpm --filter @flow-state-dev/teammates exec vite build");
  const root = clone("clone");
  const committed = JSON.parse(readFileSync(join(root, ".flow-state", "settings.json"), "utf8")) as { teammates: { setup: string; checks: string[] } };
  if (CONTROL === "no-folder") rmSync(join(root, ".flow-state", "settings.json"));

  // ---- f, first half: fsdev before the root is trusted (the key file is skipped) ------------------
  writeFileSync(join(root, ".env.local"), "FSD_GOAL_PROBE=1\n");
  const fsdevUntrusted = fsdevSays(root);
  const bare = clone("clone-without-folder");
  git(bare, "rm", "-q", "-r", ".flow-state");
  writeFileSync(join(bare, ".env.local"), "FSD_GOAL_PROBE=1\n");
  const fsdevWithout = fsdevSays(bare);
  if (fsdevUntrusted !== fsdevWithout) failures.push(`f:same: fsdev at the root says something else with the folder than without it:\n  with: ${fsdevUntrusted}\n  without: ${fsdevWithout}`);
  if (!fsdevUntrusted.includes("skipped <root>/.env.local")) failures.push(`f:untrusted-skips: before trust, fsdev doesn't skip the root's .env.local: ${fsdevUntrusted.slice(0, 400)}`);

  // ---- a · a fresh clone opens with no step first, then init changes nothing ---------------------
  // Run from the scratch parent, not the clone: the folder is opened because it is named.
  const named = await serveTeammatesFolder({ workdir: root, cwd: dir, env: ENV, port: await freePort(), log: join(dir, "a.log") });
  try {
    if (named.exited !== undefined) failures.push(`a:opens: teammates start <clone> exited ${named.exited}: ${named.log().slice(-600)}`);
    else {
      const line = folderLine(named.log());
      if (line !== `Folder: ${root}  (named)`) failures.push(`a:named: the banner reads ${JSON.stringify(line)}`);
      if (!existsSync(storeOf(root))) failures.push(`a:store: no store at ${storeOf(root)}`);
      evidence.push(`a: ${line}`);
    }
  } finally {
    stopProcessGroup(named.child);
  }
  const init = spawnSync(process.execPath, [BIN, "init", root, "--trust"], { env: ENV, encoding: "utf8", timeout: 120_000 });
  if (init.status !== 0) failures.push(`a:init: exited ${init.status}: ${said(init).slice(-400)}`);
  const dirty = git(root, "status", "--porcelain").trim();
  if (dirty !== "") failures.push(`a:clean: init left the tree changed:\n${dirty}`);
  // FIX-3199's R3: the refusal `start` itself runs, with Teammates' own list beside the app kit's.
  const old = oldLayoutProblem(root, OLD_LAYOUT);
  if (old !== undefined) failures.push(`a:no-old-layout: ${old}`);
  evidence.push(`a: init exit ${init.status}, git status ${JSON.stringify(dirty)}`);

  // ---- b · start at the root with no folder named opens the root, with the committed commands ----
  const port = await freePort();
  const here = await startHost({ name: "b: teammates start at the root", command: process.execPath, args: [BIN, "start", "--port", String(port), "--no-open"], cwd: root, env: ENV, port, ready: "/api/flows" });
  try {
    const line = folderLine(here.log());
    if (line !== `Folder: ${root}  (this folder has .flow-state/settings.json)`) failures.push(`b:root: the banner reads ${JSON.stringify(line)}`);
    if (!existsSync(storeOf(root))) failures.push(`b:store: no store at ${storeOf(root)}`);
    const me = createClient({ userId: USER, baseUrl: here.origin });
    const v = ((await me.view(viewRef("lab-context", "context"), {})) as { value?: { setup: string | null; checks: string[] } }).value;
    if (v?.setup !== committed.teammates.setup || JSON.stringify(v?.checks) !== JSON.stringify(committed.teammates.checks)) {
      failures.push(`b:commands: the app context's setup and checks ${JSON.stringify({ setup: v?.setup, checks: v?.checks })} aren't the committed ${JSON.stringify(committed.teammates)}`);
    }
    tell.over("b: the app context", [JSON.stringify(v)]);
    evidence.push(`b: ${line}; setup ${v?.setup}; checks ${v?.checks?.join(", ")}`);
  } finally {
    here.stop();
    await here.exited;
  }

  // ---- f, second half: once trusted, fsdev reads the root's key file -----------------------------
  const fsdevTrusted = fsdevSays(root);
  if (fsdevTrusted.includes("skipped <root>/.env.local")) failures.push(`f:trusted-reads: after teammates init --trust, fsdev still skips the root's .env.local`);
  evidence.push(`f: untrusted ${fsdevUntrusted.includes("skipped") ? "skips" : "reads"} .env.local, same as with no folder: ${fsdevUntrusted === fsdevWithout}; trusted ${fsdevTrusted.includes("skipped") ? "skips" : "reads"} it`);

  // ---- c · the dev script, as written in the clone, opens the root ----------------------------------
  // The clone shares the checkout's installed packages through links; the script is the clone's own.
  for (const pkg of [".", "packages/teammates", "packages/fsdev"]) symlinkSync(join(REPO_ROOT, pkg, "node_modules"), join(root, pkg, "node_modules"));
  const devPort = await freePort();
  const dev = await startHost({ name: "c: the dev script", command: "pnpm", args: ["run", "dev", "--port", String(devPort), "--no-open"], cwd: join(root, "packages/teammates"), env: ENV, port: devPort, ready: "/api/flows", timeoutMs: 240_000 });
  try {
    const own = join(root, "packages", "teammates", ".flow-state");
    if (existsSync(own)) failures.push(`c:no-second-folder: the dev script made ${own}`);
    const runs = join(root, ".flow-state", "data", "teammates", "runs");
    if (!existsSync(runs)) failures.push(`c:root: the dev script's data isn't under the root (no ${runs})`);
    evidence.push(`c: dev data under the root ${existsSync(runs)}, under packages/teammates ${existsSync(own)}`);
  } finally {
    dev.stop();
    await dev.exited;
  }

  return { failures, evidence: evidence.join("; ") };
});
