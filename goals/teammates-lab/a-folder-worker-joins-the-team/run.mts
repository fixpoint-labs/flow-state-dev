/**
 * Goal: Teammates' team is its built-in workers plus every worker and enabled plugin in the
 * person's `~/.flow-state/` and in a trusted folder's `.flow-state/`, read at each start; a worker
 * there that claims a built-in's name or privilege stops the start. The real `teammates` command,
 * a temp home, temp repositories, no model. See goal.md for the legs and the controls.
 *
 *   pnpm tsx goals/teammates-lab/a-folder-worker-joins-the-team/run.mts
 *   GOAL_CONTROL=no-folders …   must FAIL on a:folder, b:user and c:plugin
 *   GOAL_CONTROL=no-reserve …   must FAIL on e:reserved
 *
 * Setup trusts a repository, adds the plugin and plants a folder and a user worker, then starts
 * Teammates over it once for legs a to c; legs d and e each start it again.
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { oneOffSessionId } from "@flow-state-dev/core/helpers";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { goalTmpDir, intentFreeEnv, REPO_ROOT, sleep, stopProcessGroup } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const BIN = join(REPO_ROOT, "packages/teammates/bin/teammates.mjs");
const TSX = join(REPO_ROOT, "node_modules/.bin/tsx");
const USER = "u_goal";
const GREETING = `hello-${randomInt(1e9)}`;

const dir = goalTmpDir("teammates-a-folder-worker-joins-the-team");
const HOME = join(dir, "home");
const USER_SCOPE = join(HOME, ".flow-state");
mkdirSync(USER_SCOPE, { recursive: true });
// Who the page acts as, and the plugin's settings as its settings page saves them.
writeFileSync(join(USER_SCOPE, "settings.json"), `${JSON.stringify({ teammates: { user: USER }, plugins: { "team-extras": { greeting: GREETING } } }, null, 2)}\n`);
// A control's patch is in this process's environment (the DSL re-runs this file under it), so every `teammates` below loads it.
const ENV = intentFreeEnv(process.env, { HOME, NO_COLOR: "1", GOAL_CONTROL: "", GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200" });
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

await goal("teammates-lab › a folder worker joins the team", { model: "n/a" })
  // Today's main: the start hook hands Workforce no folders, so only the built-in team loads.
  .control("no-folders", {
    patches: [{ module: "packages/teammates/server/app.ts", from: String.raw`    folders,\n    kits: plugins,`, to: "    kits: plugins," }],
    mustFail: ["a:folder", "b:user", "c:plugin"],
    // With no folder read, nothing reports the untrusted one or meets the folder's claims.
    alsoRed: ["d:report", "e:reserved"],
  })
  // The reservation skipped: a folder's worker may take a built-in's name or privilege.
  .control("no-reserve", {
    patches: [{ module: "packages/teammates/server/built-in-team.ts", from: String.raw`if \(claims\.length > 0\) throw`, to: "if (false) throw" }],
    mustFail: ["e:reserved"],
  })
  .setup(async ({ defer }) => {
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

    // A folder worker and a user worker, then a restart that reads them.
    worker(folderScope, "teams/teammates/workers/proofreader");
    worker(USER_SCOPE, "org/workers/scribe");
    const serverA = await started(a);
    /** Stop the server legs a to c read: leg e starts the same folder again. */
    const release = () => ("exited" in serverA ? undefined : stopProcessGroup(serverA.child));
    defer(release);
    return { a, folderScope, serverA, release };
  })
  .leg("a", "a trusted folder's worker joins the team after a restart", async ({ serverA, fail, evidence }) => {
    if ("exited" in serverA) return void fail("folder", `teammates start exited ${serverA.exited}: ${serverA.log.slice(-1500)}`);
    const ids = await roster(serverA.origin);
    if (!ids.includes("teammates.proofreader")) fail("folder", `the folder's worker is not on the roster: ${ids.join(", ")}`);
    else {
      const session = await createWorkforceClient(createClient({ userId: USER, baseUrl: serverA.origin })).ensureWorkerSession({ worker: "teammates.proofreader" });
      if (session.id === undefined) fail("folder", "no session opens on the folder's worker");
    }
    evidence(`roster ${ids.join(", ")}`);
  })
  .leg("b", "the person's own worker joins the team", async ({ serverA, check }) => {
    if ("exited" in serverA) return;
    const ids = await roster(serverA.origin);
    check("user", ids.includes("scribe"), `the person's worker is not on the roster: ${ids.join(", ")}`);
  })
  .leg("c", "an enabled plugin's worker joins, and its flow reads its saved settings", async ({ serverA, release, fail, check, evidence }) => {
    if ("exited" in serverA) return;
    const ids = await roster(serverA.origin);
    if (!ids.includes("scout")) fail("plugin", `the plugin's worker is not on the roster: ${ids.join(", ")}`);
    const answer = await pluginAnswer(serverA.origin).catch((error: unknown) => `no answer: ${String(error)}`);
    check("plugin", (answer as { greeting?: unknown } | undefined)?.greeting === GREETING, `the plugin's flow answered ${JSON.stringify(answer)}, not its saved greeting`);
    evidence(`plugin answered ${JSON.stringify(answer)}`);
    release();
  })
  .leg("d", "an untrusted repository's worker is unread and named in the report", async ({ control, fail, evidence }) => {
    const b = repository("untrusted");
    const initB = teammates(["init", b]);
    if (initB.status !== 0) fail("init", `exited ${initB.status}: ${said(initB).slice(-400)}`);
    worker(join(b, ".flow-state"), "teams/teammates/workers/intruder");
    const serverB = await started(b);
    if ("exited" in serverB) return void fail("untrusted", `teammates start exited ${serverB.exited}: ${serverB.log.slice(-1500)}`);
    try {
      const ids = await roster(serverB.origin);
      if (ids.includes("teammates.intruder")) fail("untrusted", "the untrusted folder's worker is on the roster");
      if (control !== "no-folders" && !ids.includes("scribe")) fail("untrusted", `the person's worker is missing: ${ids.join(", ")}`);
      if (!serverB.log().includes(`not trusted: ${join(b, ".flow-state")}`)) fail("report", "the install report doesn't name the untrusted folder");
      evidence(`roster ${ids.join(", ")}`);
    } finally {
      stopProcessGroup(serverB.child);
    }
  })
  .leg("e", "a claim on what only the built-in team has stops the start, naming the file", async ({ a, folderScope, release, fail, evidence }) => {
    release();
    const refusals: [string, () => string[], RegExp][] = [
      ["chief-of-staff", () => [worker(folderScope, "teams/teammates/workers/chief-of-staff", "delegates: all\n")], /"teammates\.chief-of-staff" is a built-in worker's name/],
      ["both scopes", () => [worker(USER_SCOPE, "teams/teammates/workers/coder"), worker(folderScope, "teams/teammates/workers/coder")], /"teammates\.coder" is a built-in worker's name/],
      ["reviewers' tool", () => [worker(folderScope, "org/workers/auditor", "mixins:\n  githubReviewers: [tool]\n")], /declares `mixins\.githubReviewers`/],
    ];
    for (const [name, plant, pattern] of refusals) {
      const files = plant();
      // The last file planted is in the folder scope; the refusal names it under that scope.
      const named = `"${relative(folderScope, files.at(-1)!)}" in the folder scope (${folderScope})`;
      const run = await started(a);
      if (!("exited" in run)) {
        const ids = await roster(run.origin).catch(() => []);
        stopProcessGroup(run.child);
        fail("reserved", `${name}: teammates started (roster ${ids.join(", ")})`);
      } else if (!run.log.includes(named) || !pattern.test(run.log)) {
        fail("reserved", `${name}: exited ${run.exited} without naming ${named}: ${run.log.slice(-800)}`);
      } else {
        evidence(`${name} refused, naming ${named}`);
      }
      for (const file of files) rmSync(dirname(file), { recursive: true, force: true });
    }
  })
  .run();
