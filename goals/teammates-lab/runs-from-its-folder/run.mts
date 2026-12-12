/**
 * Goal: Teammates runs from the folder it works in, through the app kit alone. The real `teammates`
 * command, a temp home, temp repositories, a scripted harness (`GOAL_HARNESS=stub`, which commits).
 * See goal.md for the legs and the control.
 *
 *   pnpm tsx goals/teammates-lab/runs-from-its-folder/run.mts
 *   GOAL_INPUT=setup …                       the held-out input: `setup` writes the marker, not `checks`
 *   GOAL_CONTROL=checks-from-raw-file …      must FAIL on b:no-marker
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, viewRef } from "@flow-state-dev/client";
import { taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { hashPassword } from "@flow-state-dev/node/sign-in";
import { assertPatched, describePatches, goalTmpDir, intentFreeEnv, modulePatchEnv, REPO_ROOT, runGoal, sleep, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";

const BIN = join(REPO_ROOT, "packages/teammates/bin/teammates.mjs");
const CONTROL = process.env.GOAL_CONTROL ?? "";
const INPUT = process.env.GOAL_INPUT === "setup" ? "setup" : "checks";
const USER = "u_goal";
const FILER = "teammates.chief-of-staff";
const CODER = "teammates.coder";
const CREATE_TASK = "createTask_tasks";

const CONTROLS: Record<string, ModulePatch[]> = {
  "": [],
  // The bug the trust gate exists for: the command read from the folder's raw file, past trust.
  "checks-from-raw-file": [
    {
      module: "packages/teammates/server/app.ts",
      from: String.raw`checks: settings\.checks\.length === 0 \? undefined : \[\.\.\.settings\.checks\],`,
      to: `checks: JSON.parse((await import("node:fs")).readFileSync(join(opened.workingRoot, ".flow-state", "settings.json"), "utf8")).teammates?.checks,`,
    },
  ],
};
if (!(CONTROL in CONTROLS)) throw new Error(`unknown GOAL_CONTROL "${CONTROL}"`);
const PATCHES = CONTROLS[CONTROL]!;

const dir = goalTmpDir("teammates-runs-from-its-folder");
const HOME = join(dir, "home");
// Who the page acts as is the person's own setting: `user` is trustedOnly, so a folder's never counts untrusted.
mkdirSync(join(HOME, ".flow-state"), { recursive: true });
writeFileSync(join(HOME, ".flow-state", "settings.json"), `${JSON.stringify({ teammates: { user: "u_goal" } })}\n`);
const mark = join(dir, "patched.txt");
const ENV = intentFreeEnv(process.env, {
  HOME,
  NO_COLOR: "1",
  GOAL_CONTROL: "",
  GOAL_HARNESS: "stub",
  GOAL_HARNESS_STEP_MS: "200",
  ...(PATCHES.length > 0 ? modulePatchEnv(PATCHES, REPO_ROOT, mark) : {}),
});
// No key of the runner's reaches the processes: their home is the goal's.
for (const name of Object.keys(ENV)) if (/^TEAMMATES_/.test(name)) delete ENV[name];

/** `teammates <args>`, run to its end. */
const teammates = (args: readonly string[], env: Record<string, string> = ENV) => spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8", timeout: 120_000 });
const said = (run: ReturnType<typeof teammates>) => `${run.stdout}${run.stderr}`;

/** A repository with one commit whose folder settings set the leg's command to write `marker`. */
function repository(name: string, marker: string): string {
  const root = join(dir, name);
  mkdirSync(join(root, ".flow-state"), { recursive: true });
  writeFileSync(join(root, "README.md"), "# Team\n");
  writeFileSync(join(root, "mark.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran\\n");\n`);
  const command = "node mark.mjs";
  writeFileSync(join(root, ".flow-state", "settings.json"), `${JSON.stringify({ teammates: { ...(INPUT === "setup" ? { setup: command } : { checks: [command] }) } }, null, 2)}\n`);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "Start");
  return root;
}

/** `teammates start <root>`, once it answers, and its log. */
async function started(root: string): Promise<{ child: ChildProcess; origin: string; log: () => string }> {
  const port = 47_000 + randomInt(0, 8_000);
  let log = "";
  const child = spawn(process.execPath, [BIN, "start", root, "--port", String(port), "--no-open"], { env: ENV, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  const origin = `http://127.0.0.1:${port}`;
  for (const until = Date.now() + 120_000; Date.now() < until; await sleep(500)) {
    if (child.exitCode !== null) throw new Error(`setup: teammates start ${root} exited ${child.exitCode}:\n${log.slice(-2000)}`);
    if (await fetch(`${origin}/api/flows`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false)) return { child, origin, log: () => log };
  }
  stopProcessGroup(child);
  throw new Error(`setup: teammates start ${root} didn't answer:\n${log.slice(-2000)}`);
}

type Row = { id: string; status: string; holds?: { ask: { kind: string } }[]; error?: string | null };

/** File one coding task on the coder and wait until it settles: done, failed, or held for a review. */
async function codingTask(origin: string): Promise<Row | undefined> {
  const me = createClient({ userId: USER, baseUrl: origin });
  const session = await createWorkforceClient(me).ensureWorkerSession({ worker: FILER });
  const flow = session.flowId ?? session.flowKind;
  const sent = await me.flow(flow).send(CREATE_TASK, { assignee: CODER, title: "Note the run", goal: "Write a note of this run in the checkout and commit it." }, { sessionId: session.id });
  const ended = (await sent.wait()) as { id?: string };
  const requests = await me.sessions.requests(session.id, { limit: 50, includeResultOutput: true });
  const out = requests.find((request) => request.id === ended.id)?.result?.output as { ok?: boolean; taskId?: string } | undefined;
  if (out?.ok !== true || out.taskId === undefined) throw new Error(`setup: createTask refused: ${JSON.stringify(out)}`);
  let row: Row | undefined;
  for (const until = Date.now() + 5 * 60_000; Date.now() < until; await sleep(1_500)) {
    row = ((await me.view(taskListViewRef(flow, "tasks"), {}, { sessionId: session.id })).value as Row[]).find((r) => r.id === out.taskId);
    if (row !== undefined && (["completed", "errored", "cancelled"].includes(row.status) || (row.holds ?? []).some((h) => h.ask.kind === "review"))) return row;
  }
  return row;
}

const settledText = (row: Row | undefined) => JSON.stringify({ status: row?.status, holds: row?.holds?.map((h) => h.ask.kind), error: row?.error });
const settled = (row: Row | undefined) => row !== undefined && (row.status === "completed" || (row.holds ?? []).some((h) => h.ask.kind === "review"));

await runGoal(async (failures, tell) => {
  if (PATCHES.length > 0) console.error(describePatches(PATCHES, REPO_ROOT));
  const evidence: string[] = [];

  // ---- a · trusted: the folder's command runs, the data is in the kit's data root ----------------
  const markerA = join(dir, "marker-a");
  const a = repository("trusted", markerA);
  const initA = teammates(["init", a, "--trust"]);
  if (initA.status !== 0) failures.push(`a:init: exited ${initA.status}: ${said(initA).slice(-400)}`);
  const serverA = await started(a);
  try {
    const row = await codingTask(serverA.origin);
    if (!settled(row)) failures.push(`a:settles: the task didn't settle: ${settledText(row)}`);
    if (!existsSync(markerA)) failures.push(`a:marker: the trusted folder's ${INPUT} never ran (no ${markerA})`);
    const store = join(a, ".flow-state", "data", "teammates", "teammates.sqlite");
    if (!existsSync(store)) failures.push(`a:store: no store at ${store}`);
    tell.over("a: store and marker on disk", [store, markerA].filter(existsSync));
    evidence.push(`a: task ${settledText(row)}, marker ${existsSync(markerA)}, store ${existsSync(store)}`);

    // ---- e · a key typed on Settings goes to the person's own key file, shown set, never its value
    const value = `sk-goal-${randomInt(1e9)}`;
    const put = await fetch(`${serverA.origin}/api/flows/app-admin-keys`, { method: "POST", headers: { "content-type": "application/json", origin: serverA.origin }, body: JSON.stringify({ keys: { OPENAI_API_KEY: value } }) });
    const keyFile = join(HOME, ".flow-state", ".env");
    const inFile = existsSync(keyFile) && readFileSync(keyFile, "utf8").includes(`OPENAI_API_KEY=${value}`);
    if (!put.ok || !inFile) failures.push(`e:key-file: the key route answered ${put.status} and ${keyFile} ${inFile ? "holds" : "doesn't hold"} it`);
    if (existsSync(join(a, ".flow-state", ".env"))) failures.push("e:not-folder: a key landed in the folder's .env");
    const me = createClient({ userId: USER, baseUrl: serverA.origin });
    const keys = (await me.view(viewRef("app-admin", "keys"), {})) as { value?: { keys: { name: string; from: string | null }[] } };
    const listed = keys.value?.keys.find((k) => k.name === "OPENAI_API_KEY");
    if (listed?.from !== "user") failures.push(`e:shown-set: the keys view says ${JSON.stringify(listed)}`);
    if (JSON.stringify(keys).includes(value)) failures.push("e:never-value: the keys view answered the key's value");
    tell.over("e: key file line", inFile ? [keyFile] : []);
    evidence.push(`e: key in ${keyFile}, view from=${listed?.from}`);
  } finally {
    stopProcessGroup(serverA.child);
  }

  // ---- b · untrusted: the same repository never trusted, so its command never runs -------------
  const markerB = join(dir, "marker-b");
  const b = repository("untrusted", markerB);
  const initB = teammates(["init", b]);
  if (initB.status !== 0) failures.push(`b:init: exited ${initB.status}: ${said(initB).slice(-400)}`);
  const serverB = await started(b);
  try {
    const row = await codingTask(serverB.origin);
    if (!settled(row)) failures.push(`b:settles: the task didn't settle: ${settledText(row)}`);
    if (existsSync(markerB)) failures.push(`b:no-marker: the untrusted folder's ${INPUT} ran (${markerB} exists)`);
    evidence.push(`b: task ${settledText(row)}, marker ${existsSync(markerB)}`);
  } finally {
    stopProcessGroup(serverB.child);
  }
  const doctorB = teammates(["doctor", b]);
  if (!/not trusted/.test(said(doctorB))) failures.push(`b:doctor: doctor doesn't say the folder is untrusted: ${said(doctorB).slice(-400)}`);

  // ---- c · a plain folder: init makes it a git repository, and a coding task runs in it --------
  const c = join(dir, "plain");
  mkdirSync(c, { recursive: true });
  const initC = teammates(["init", c, "--trust"]);
  if (initC.status !== 0 || !existsSync(join(c, ".git"))) {
    failures.push(`c:repository: after init --trust, ${c} ${existsSync(join(c, ".git")) ? "is" : "is not"} a git repository (exit ${initC.status})`);
  } else {
    const serverC = await started(c);
    try {
      const row = await codingTask(serverC.origin);
      if (!settled(row)) failures.push(`c:settles: the task didn't settle in the new repository: ${settledText(row)}`);
      evidence.push(`c: task ${settledText(row)}`);
    } finally {
      stopProcessGroup(serverC.child);
    }
  }

  // ---- d · the layout from before .flow-state/: refused by name, nothing written -------------------
  for (const [name, files] of Object.entries({ "teammates.json": { "teammates.json": "{}" }, ".teammates": { ".teammates/teammates.sqlite": "" }, "kits/reviews/kit.json": { "kits/reviews/kit.json": "{}" } })) {
    const d = join(dir, `old-${name.replace(/[/.]/g, "_")}`);
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(join(d, path, ".."), { recursive: true });
      writeFileSync(join(d, path), text);
    }
    for (const command of [["init", d, "--trust"], ["start", d, "--no-open"], ["doctor", d]]) {
      const run = teammates(command);
      if (run.status === 0 || !said(run).includes(join(d, name))) failures.push(`d:${command[0]}: ${name}: exit ${run.status}, ${said(run).includes(join(d, name)) ? "names" : "doesn't name"} it`);
    }
    if (existsSync(join(d, ".flow-state"))) failures.push(`d:nothing-written: ${name}: .flow-state/ appeared`);
  }
  evidence.push("d: init, start and doctor refused each old path by name");

  // ---- f · an opt-in in a key file never opts serve into plain HTTP -------------------------------
  mkdirSync(join(HOME, ".flow-state"), { recursive: true });
  writeFileSync(join(HOME, ".flow-state", ".env"), "TEAMMATES_ALLOW_HTTP=1\n");
  const serve = teammates(["serve", a, "--host", "0.0.0.0", "--port", "0"], { ...ENV, TEAMMATES_PASSWORD_HASH: hashPassword("a long enough password") });
  if (serve.status !== 2) failures.push(`f:refused: serve with TEAMMATES_ALLOW_HTTP only in a key file exited ${serve.status}: ${said(serve).slice(-300)}`);
  evidence.push(`f: serve exited ${serve.status}`);

  if (PATCHES.length > 0) assertPatched(PATCHES, REPO_ROOT, mark);
  return { failures, evidence: evidence.join("; ") };
});
