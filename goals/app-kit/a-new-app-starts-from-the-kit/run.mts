/**
 * Goal check: a new app gets `init`, `start` and `doctor` from the app kit
 * alone, served by the one host under the one restart parent, and fsdev and
 * Shift Manager serve through that same host (FIX-3181).
 *
 * Model-free. Runs the fixture app's own command (`fixture/note-app/bin.mts`,
 * built only on `createAppCli`) and `fsdev dev --app` as real processes against
 * a temp home and working root, and reads the running servers, the trust record
 * and the disk, never the CLI's return value.
 *
 * Run: pnpm tsx goals/app-kit/a-new-app-starts-from-the-kit/run.mts
 * Controls: GOAL_CONTROL=init-trusts-unasked (see goal.md)
 */
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { goalTmpDir, REPO_ROOT, runGoal, runPatchedGoal, type ModulePatch } from "../../lib/index.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const APP_DIR = join(HERE, "fixture", "note-app");
const BIN = join(APP_DIR, "bin.mts");
const TSX = join(REPO_ROOT, "packages/fsdev/node_modules/.bin/tsx");
const FSDEV = join(REPO_ROOT, "packages/fsdev/bin/fsdev.ts");
const CONFIRM = "packages/app/src/host/cli/confirm-trust.ts";

/** init grants trust without anyone confirming: the side effect A1 forbids. */
const CONTROLS: Record<string, ModulePatch[]> = {
  "init-trusts-unasked": [{ module: CONFIRM, from: "let yes = o\\.trust;", to: "let yes = true;" }],
};

const control = process.env.GOAL_CONTROL;
if (control !== undefined && CONTROLS[control] === undefined) {
  console.error(`setup: unknown GOAL_CONTROL "${control}"; known: ${Object.keys(CONTROLS).join(", ")}`);
  process.exit(2);
}
const TMP = process.env.GOAL_SCRATCH ?? goalTmpDir("app-kit-new-app");
if (control !== undefined && process.env.GOAL_MODULE_PATCH === undefined) {
  process.exit(runPatchedGoal({ patches: CONTROLS[control]!, scratch: TMP, label: `control ${control}:`, env: { GOAL_SCRATCH: TMP } }).status);
}

const HOME = join(TMP, "home");
const ROOT = join(TMP, "work", "notes");
mkdirSync(HOME, { recursive: true });
mkdirSync(ROOT, { recursive: true });
/** The environment every process gets: the goal's home, no shell keys or fsdev flags. */
const ENV: Record<string, string> = {};
for (const [key, value] of Object.entries(process.env)) if (value !== undefined && !key.startsWith("FSDEV_")) ENV[key] = value;
ENV.HOME = HOME;
ENV.NOTE_APP_DEFAULT_FOLDER = join(HOME, "NoteApp");

function app(args: string[], cwd = TMP): { status: number; out: string } {
  // stdin is a pipe, not a terminal: init has nobody to ask.
  const ran = spawnSync(TSX, [BIN, ...args], { cwd, env: ENV, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], timeout: 60_000 });
  return { status: ran.status ?? 1, out: `${ran.stdout}${ran.stderr}` };
}

/** The trust record's entry for `root`, as on disk. */
function trustEntry(root: string): { trusted?: boolean } | undefined {
  const file = join(HOME, ".flow-state", "trust.json");
  if (!existsSync(file)) return undefined;
  const record = JSON.parse(readFileSync(file, "utf8")) as Record<string, { trusted?: boolean }>;
  return record[join(realpathSync(root), ".flow-state")];
}

interface Server {
  child: ChildProcess;
  url: string;
  log(): string;
}

/** Spawn a serving command and wait for its banner's address. */
async function serve(command: string[], cwd: string, banner: RegExp): Promise<Server> {
  const child = spawn(TSX, command, { cwd, env: ENV, stdio: ["ignore", "pipe", "pipe"], detached: true });
  let log = "";
  child.stdout!.on("data", (chunk) => (log += String(chunk)));
  child.stderr!.on("data", (chunk) => (log += String(chunk)));
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    const found = banner.exec(log);
    if (found !== null && /API:/.test(log)) return { child, url: found[1]!.replace(/\/$/, ""), log: () => log };
    if (child.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 200));
  }
  stopGroup(child);
  throw new Error(`no server came up for ${command.join(" ")}:\n${log.slice(-1500)}`);
}

function stopGroup(child: ChildProcess): void {
  try {
    process.kill(-child.pid!, "SIGTERM");
  } catch {
    // Gone already.
  }
}

/** Run one action on the server and read its stored output. */
async function action(url: string, flow: string, name: string): Promise<Record<string, unknown>> {
  const sessionId = `goal-${Math.random().toString(36).slice(2)}`;
  const sent = await fetch(`${url}/api/flows/${flow}/${sessionId}/actions/${name}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ input: {}, userId: "goal", sessionId }),
    signal: AbortSignal.timeout(15_000),
  });
  const body = (await sent.json()) as { request?: { id?: string }; result?: { output?: unknown } };
  if (!sent.ok) throw new Error(`${name}: ${sent.status} ${JSON.stringify(body)}`);
  const id = body.request?.id;
  for (let i = 0; i < 50; i++) {
    const status = (await (await fetch(`${url}/api/flows/${flow}/requests/${id}/status?include_result_output=true&userId=goal`)).json()) as {
      status?: string;
      result?: { output?: unknown };
    };
    if (status.result?.output !== undefined) return status.result.output as Record<string, unknown>;
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`${name}: no output for request ${id}`);
}

await runGoal(async (failures) => {
  const evidence: string[] = [];

  // Anti-game: the app is built on the kit alone.
  for (const file of readdirSync(APP_DIR).filter((f) => /\.(m?ts|mjs)$/.test(f))) {
    if (/@flow-state-dev\/(teammates|fsdev)/.test(readFileSync(join(APP_DIR, file), "utf8"))) failures.push(`anti-game · ${file} imports Teammates or fsdev`);
  }

  // a · init with no terminal and no --trust: the folder is written, and left untrusted.
  const a = app(["init", ROOT]);
  if (a.status !== 0) failures.push(`a:init · exited ${a.status}: ${a.out.slice(-400)}`);
  if (!existsSync(join(ROOT, ".flow-state", "settings.json"))) failures.push("a:init · no .flow-state/settings.json written");
  if (trustEntry(ROOT)?.trusted === true) failures.push("a:untrusted · init with no terminal and no --trust recorded trust");
  if (!a.out.includes("init --trust")) failures.push(`a:says-how · init didn't name how to trust the folder: ${a.out.slice(-300)}`);
  evidence.push(`a: trust after a bare init ${JSON.stringify(trustEntry(ROOT) ?? null)}`);

  // b · init --trust records it.
  app(["init", ROOT, "--trust"]);
  if (trustEntry(ROOT)?.trusted !== true) failures.push("b:trusted · init --trust recorded no trust");
  writeFileSync(join(ROOT, ".flow-state", "settings.json"), JSON.stringify({ "note-app": { title: "Goal notes" } }));

  // c · start with no folder, from inside it (D1): the real server, its settings, its data root, restart on exit 75.
  let started: Server | undefined;
  try {
    started = await serve([BIN, "start", "--port", "0", "--no-open"], ROOT, /App:\s+(http:\/\/\S+)/);
    const page = await (await fetch(`${started.url}/`)).text();
    if (!page.includes("goal-note-app-page")) failures.push("c:pages · the app's own pages are not at the root");
    if (!started.log().includes(`Folder: ${ROOT}`) || !started.log().includes("this folder has .flow-state/settings.json")) {
      failures.push(`c:folder · the banner doesn't name this folder as the one opened: ${started.log().slice(-600)}`);
    }
    const first = await action(started.url, "notes", "info");
    const dataRoot = join(ROOT, ".flow-state", "data", "note-app");
    if (first.title !== "Goal notes") failures.push(`c:settings · title ${JSON.stringify(first.title)}, not settings.json's`);
    if (first.dataRoot !== dataRoot) failures.push(`c:data · data root ${JSON.stringify(first.dataRoot)}`);
    if (!existsSync(join(dataRoot, "notes.sqlite"))) failures.push(`c:data · no store under ${dataRoot}`);
    evidence.push(`c: ${started.url} answered ${JSON.stringify(first)}`);

    await action(started.url, "notes", "restart");
    let after: Record<string, unknown> | undefined;
    for (let i = 0; i < 100 && after === undefined; i++) {
      await new Promise((r) => setTimeout(r, 300));
      after = await action(started.url, "notes", "info").catch(() => undefined);
      if (after?.pid === first.pid) after = undefined;
    }
    if (after === undefined) failures.push(`c:restart · no new server answered on the same address after exit 75: ${started.log().slice(-600)}`);
    else evidence.push(`c: after exit 75, pid ${String(first.pid)} → ${String(after.pid)} on the same port`);
  } catch (error) {
    failures.push(`c:start · ${(error as Error).message}`);
  } finally {
    if (started !== undefined) stopGroup(started.child);
  }

  // d · doctor lists the harnesses' readiness and the trust, and passes on this folder.
  const d = app(["doctor", ROOT]);
  if (!/Goal harness.*not set up/.test(d.out)) failures.push(`d:readiness · doctor lists no harness readiness: ${d.out}`);
  if (!/Trust\s+trusted/.test(d.out)) failures.push(`d:trust · doctor doesn't report the folder's trust: ${d.out}`);
  if (d.status !== 0) failures.push(`d:exit · doctor exited ${d.status} on a healthy folder: ${d.out}`);

  // e · fsdev dev --app serves the same app through the same host; Shift Manager starts through it too.
  let dev: Server | undefined;
  try {
    dev = await serve([FSDEV, "dev", "--app", join(APP_DIR, "index.mjs"), "--config", join(APP_DIR, "fsdev.config.mts"), "--port", "0", "--no-open"], TMP, /App:\s+(http:\/\/\S+)/);
    if (!(await (await fetch(`${dev.url}/`)).text()).includes("goal-note-app-page")) failures.push("e:fsdev-pages · fsdev dev --app doesn't serve the app's pages");
    const answer = await action(dev.url, "notes", "info");
    if (answer.title !== "from fsdev") failures.push(`e:fsdev-api · ${JSON.stringify(answer)}`);
    evidence.push(`e: fsdev dev --app answered ${JSON.stringify(answer)}`);
  } catch (error) {
    failures.push(`e:fsdev · ${(error as Error).message}`);
  } finally {
    if (dev !== undefined) stopGroup(dev.child);
  }
  const hosts: Record<string, string> = {
    "packages/fsdev/src/commands/dev.ts": readFileSync(join(REPO_ROOT, "packages/fsdev/src/commands/dev.ts"), "utf8"),
    "packages/shift-manager/cli/bin.ts": readFileSync(join(REPO_ROOT, "packages/shift-manager/cli/bin.ts"), "utf8"),
  };
  for (const [file, source] of Object.entries(hosts)) {
    if (!/\brunAppHost\(/.test(source)) failures.push(`e:one-host · ${file} doesn't serve through the app kit's runAppHost`);
    if (/import\s*\{[^}]*\bserve\b[^}]*\}\s*from\s*["']@flow-state-dev\/node["']/.test(source)) failures.push(`e:one-host · ${file} still serves on its own: it imports serve()`);
    if (file.startsWith("packages/shift-manager") && /executeDevCommand/.test(source)) failures.push(`e:one-host · ${file} still calls fsdev's executeDevCommand`);
  }

  return { failures, evidence: evidence.join("\n") };
});
