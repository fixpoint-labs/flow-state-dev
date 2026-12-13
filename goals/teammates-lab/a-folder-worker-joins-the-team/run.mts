/**
 * Goal: Teammates' team is its built-in workers plus every worker and enabled plugin in the
 * person's `~/.flow-state/` and in a trusted folder's `.flow-state/`, read at each start; a worker
 * there that claims a built-in's name or privilege stops the start. The real `teammates` command,
 * a temp home, temp repositories, no model. See goal.md for the legs and the controls.
 *
 *   pnpm tsx goals/teammates-lab/a-folder-worker-joins-the-team/run.mts
 *   GOAL_CONTROL=no-folders …   must FAIL on a:folder, b:user and c:plugin
 *   GOAL_CONTROL=no-reserve …   must FAIL on e:reserved
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { assertPatched, describePatches, goalTmpDir, intentFreeEnv, modulePatchEnv, REPO_ROOT, runGoal, sleep, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const BIN = join(REPO_ROOT, "packages/teammates/bin/teammates.mjs");
const TSX = join(REPO_ROOT, "node_modules/.bin/tsx");
const USER = "u_goal";
const GREETING = `hello-${randomInt(1e9)}`;

const CONTROLS: Record<string, ModulePatch[]> = {
  "": [],
  // Today's main: the start hook hands Workforce no folders, so only the built-in team loads.
  "no-folders": [{ module: "packages/teammates/server/app.ts", from: String.raw`    folders,\n    kits: plugins,`, to: "    kits: plugins," }],
  // The reservation skipped: a folder's worker may take a built-in's name or privilege.
  "no-reserve": [{ module: "packages/teammates/server/built-in-team.ts", from: String.raw`if \(claims\.length > 0\) throw`, to: "if (false) throw" }],
};
const CONTROL = process.env.GOAL_CONTROL ?? "";
if (!(CONTROL in CONTROLS)) throw new Error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(CONTROLS).filter(Boolean).join(", ")}`);
const PATCHES = CONTROLS[CONTROL]!;

const dir = goalTmpDir("teammates-a-folder-worker-joins-the-team");
// The host's libraries for the plugin's bundle, as the plugins goal gives its apps (`goals/plugins/pack-and-add`).
// That a plugin bundle resolves the host's libraries without this link is proved by FIX-3175's closure-goal leg (#6422).
symlinkSync(join(REPO_ROOT, "goals/node_modules"), join(dir, "node_modules"));
const HOME = join(dir, "home");
const USER_SCOPE = join(HOME, ".flow-state");
mkdirSync(USER_SCOPE, { recursive: true });
// Who the page acts as, and the plugin's settings as its settings page saves them.
writeFileSync(join(USER_SCOPE, "settings.json"), `${JSON.stringify({ teammates: { user: USER }, plugins: { "team-extras": { greeting: GREETING } } }, null, 2)}\n`);
const mark = join(dir, "patched.txt");
const ENV = intentFreeEnv(process.env, { HOME, NO_COLOR: "1", GOAL_CONTROL: "", GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200", ...(PATCHES.length > 0 ? modulePatchEnv(PATCHES, REPO_ROOT, mark) : {}) });
for (const name of Object.keys(ENV)) if (/^TEAMMATES_|^FSDEV_INTENT_/.test(name)) delete ENV[name];

const teammates = (args: readonly string[]) => spawnSync(process.execPath, [BIN, ...args], { env: ENV, encoding: "utf8", timeout: 120_000 });
const said = (run: ReturnType<typeof teammates>) => `${run.stdout}${run.stderr}`;

/** A repository with one commit. */
function repository(name: string): string {
  const root = join(dir, name);
  mkdirSync(root, { recursive: true });
  writeFileSync(join(root, "README.md"), "# Team\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "Start");
  return root;
}

/** A `WORKER.md` at `path` under a scope's `workforce/`. */
function worker(scope: string, path: string, frontmatter = ""): string {
  const file = join(scope, "workforce", path, "WORKER.md");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, `---\ndescription: A worker the goal added.\n${frontmatter}---\n\nYou help the goal.\n`);
  return file;
}

/** `teammates start <root>`: once it answers, or its exit code and log when it exits first. */
async function started(root: string): Promise<{ child: ChildProcess; origin: string; log: () => string } | { exited: number; log: string }> {
  const port = 47_000 + randomInt(0, 8_000);
  let log = "";
  const child = spawn(process.execPath, [BIN, "start", root, "--port", String(port), "--no-open"], { env: ENV, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  const origin = `http://127.0.0.1:${port}`;
  for (const until = Date.now() + 120_000; Date.now() < until; await sleep(500)) {
    if (child.exitCode !== null) return { exited: child.exitCode, log };
    if (await fetch(`${origin}/api/flows`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false)) return { child, origin, log: () => log };
  }
  stopProcessGroup(child);
  return { exited: -1, log };
}

/** The roster's ids, as the page reads them. */
const roster = async (origin: string) => (await createWorkforceClient(createClient({ userId: USER, baseUrl: origin })).roster()).map((entry) => entry.id).sort();

/** The plugin flow's answer, as any caller reads it. */
async function pluginAnswer(origin: string): Promise<unknown> {
  const me = createClient({ userId: USER, baseUrl: origin });
  const sessionId = oneOffSessionId();
  const sent = await me.flow("team-extras").send("ask", {}, { sessionId });
  const ended = (await sent.wait()) as { id?: string };
  const requests = await me.sessions.requests(sessionId, { limit: 10, includeResultOutput: true });
  return requests.find((request) => request.id === ended.id)?.result?.output;
}

/** Run the fixture driver; its one JSON line. */
function driver(...args: string[]): { ok: boolean; result?: unknown; error?: string } {
  const out = execFileSync(TSX, [join(HERE, "fixture", "driver.mts"), ...args], { env: ENV, encoding: "utf8", cwd: join(HERE, "fixture") });
  return JSON.parse(out.trim().split("\n").at(-1)!) as { ok: boolean; result?: unknown; error?: string };
}

await runGoal(async (failures) => {
  if (PATCHES.length > 0) console.error(describePatches(PATCHES, REPO_ROOT));
  const evidence: string[] = [];
  const a = repository("trusted");
  const init = teammates(["init", a, "--trust"]);
  if (init.status !== 0) throw new Error(`setup: teammates init --trust exited ${init.status}: ${said(init).slice(-400)}`);
  const folderScope = join(a, ".flow-state");

  // The plugin, packed from the fixture and added to the user scope by the real `add`.
  const pluginDir = join(dir, "plugin");
  cpSync(join(HERE, "fixture", "plugin"), pluginDir, { recursive: true });
  const packed = driver("pack", pluginDir, join(dir, "packed"));
  if (!packed.ok) throw new Error(`setup: pack: ${packed.error}`);
  const added = driver("add", (packed.result as { file: string }).file, a, "user");
  if (!added.ok) throw new Error(`setup: add: ${added.error}`);

  // ---- a, b, c · a folder worker, a user worker and a plugin join the team after a restart --------
  worker(folderScope, "teams/teammates/workers/proofreader");
  worker(USER_SCOPE, "org/workers/scribe");
  const serverA = await started(a);
  if ("exited" in serverA) {
    failures.push(`a:folder: teammates start exited ${serverA.exited}: ${serverA.log.slice(-1500)}`);
  } else {
    try {
      const ids = await roster(serverA.origin);
      if (!ids.includes("teammates.proofreader")) failures.push(`a:folder: the folder's worker is not on the roster: ${ids.join(", ")}`);
      else {
        const session = await createWorkforceClient(createClient({ userId: USER, baseUrl: serverA.origin })).ensureWorkerSession({ worker: "teammates.proofreader" });
        if (session.id === undefined) failures.push("a:folder: no session opens on the folder's worker");
      }
      if (!ids.includes("scribe")) failures.push(`b:user: the person's worker is not on the roster: ${ids.join(", ")}`);
      if (!ids.includes("scout")) failures.push(`c:plugin: the plugin's worker is not on the roster: ${ids.join(", ")}`);
      const answer = await pluginAnswer(serverA.origin).catch((error: unknown) => `no answer: ${String(error)}`);
      if ((answer as { greeting?: unknown } | undefined)?.greeting !== GREETING) failures.push(`c:plugin: the plugin's flow answered ${JSON.stringify(answer)}, not its saved greeting`);
      evidence.push(`a,b,c: roster ${ids.join(", ")}; plugin answered ${JSON.stringify(answer)}`);
    } finally {
      stopProcessGroup(serverA.child);
    }
  }

  // ---- d · an untrusted repository: its worker is unread and named in the report ---------------------
  const b = repository("untrusted");
  const initB = teammates(["init", b]);
  if (initB.status !== 0) failures.push(`d:init: exited ${initB.status}: ${said(initB).slice(-400)}`);
  worker(join(b, ".flow-state"), "teams/teammates/workers/intruder");
  const serverB = await started(b);
  if ("exited" in serverB) {
    failures.push(`d:untrusted: teammates start exited ${serverB.exited}: ${serverB.log.slice(-1500)}`);
  } else {
    try {
      const ids = await roster(serverB.origin);
      if (ids.includes("teammates.intruder")) failures.push("d:untrusted: the untrusted folder's worker is on the roster");
      if (CONTROL !== "no-folders" && !ids.includes("scribe")) failures.push(`d:untrusted: the person's worker is missing: ${ids.join(", ")}`);
      if (!serverB.log().includes(`not trusted: ${join(b, ".flow-state")}`)) failures.push("d:report: the install report doesn't name the untrusted folder");
      evidence.push(`d: roster ${ids.join(", ")}`);
    } finally {
      stopProcessGroup(serverB.child);
    }
  }

  // ---- e · a claim on what only the built-in team has stops the start, naming the file ---------------
  const refusals: [string, () => string[], RegExp][] = [
    ["chief-of-staff", () => [worker(folderScope, "teams/teammates/workers/chief-of-staff", "delegates: all\n")], /"teammates\.chief-of-staff" is a built-in worker's name/],
    ["both scopes", () => [worker(USER_SCOPE, "teams/teammates/workers/coder"), worker(folderScope, "teams/teammates/workers/coder")], /"teammates\.coder" is a built-in worker's name/],
    ["reviewers' tool", () => [worker(folderScope, "org/workers/auditor", "capabilities:\n  githubReviewers: [tool]\n")], /declares `capabilities\.githubReviewers`/],
  ];
  for (const [name, plant, pattern] of refusals) {
    const files = plant();
    // The last file planted is in the folder scope; the refusal names it under that scope.
    const named = `"${relative(folderScope, files.at(-1)!)}" in the folder scope (${folderScope})`;
    const run = await started(a);
    if (!("exited" in run)) {
      const ids = await roster(run.origin).catch(() => []);
      stopProcessGroup(run.child);
      failures.push(`e:reserved: ${name}: teammates started (roster ${ids.join(", ")})`);
    } else if (!run.log.includes(named) || !pattern.test(run.log)) {
      failures.push(`e:reserved: ${name}: exited ${run.exited} without naming ${named}: ${run.log.slice(-800)}`);
    } else {
      evidence.push(`e: ${name} refused, naming ${named}`);
    }
    for (const file of files) rmSync(dirname(file), { recursive: true, force: true });
  }

  if (PATCHES.length > 0) assertPatched(PATCHES, REPO_ROOT, mark);
  return { failures, evidence: evidence.join("; ") };
});
