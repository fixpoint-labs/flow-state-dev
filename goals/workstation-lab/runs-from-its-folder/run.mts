/**
 * Goal: Workstation runs from the folder it works in, through the app kit alone. The real `flow-state`
 * command, a temp home, temp repositories, a scripted harness (`GOAL_HARNESS=stub`, which commits).
 * See goal.md for the legs and the controls.
 *
 * Legs run in the order a, e (on leg a's server), b, c, d, f, g, h, i. Every run, a plain one
 * too, re-runs this file with `COUNT_CHECKS` patched in; each control adds its own patches to it, and
 * names its tags with `.control` (`--list`).
 *
 *   pnpm tsx goals/workstation-lab/runs-from-its-folder/run.mts
 *   GOAL_INPUT=setup …                       the held-out input: `setup` writes the marker, not `checks`
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, viewRef } from "@flow-state-dev/client";
import { taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { hashPassword } from "@flow-state-dev/node/sign-in";
import { goalTmpDir, intentFreeEnv, REPO_ROOT, runPatchedGoal, sleep, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { ask, assistantText } from "../../lib/workstation-turn.mts";
import { startStubModel, stubAnswer } from "../../workstation-install/installs-and-runs-on-a-clean-machine/stub-model.mts";

const BIN = join(REPO_ROOT, "packages/workstation/bin/flow-state.mjs");
const INPUT = process.env.GOAL_INPUT === "setup" ? "setup" : "checks";
const USER = "u_goal";
const FILER = "teammates.chief-of-staff";
const CODER = "teammates.cursor";
const CODERS: readonly string[] = ["teammates.claude-code", "teammates.codex", CODER];
const RESEARCHER = "teammates.researcher";
const CREATE_TASK = "createTask_tasks";

const CONTROLS: Record<string, ModulePatch[]> = {
  // The bug the trust gate exists for: the command read from the folder's raw file, past trust.
  "checks-from-raw-file": [
    {
      module: "packages/workstation/server/app.ts",
      from: String.raw`checks: settings\.checks\.length === 0 \? undefined : \[\.\.\.settings\.checks\],`,
      to: `checks: JSON.parse((await import("node:fs")).readFileSync(join(opened.workingRoot, ".flow-state", "settings.json"), "utf8")).workstation?.checks,`,
    },
  ],
  // Start refusing a folder no repository holds, as before coding could be off; init left as it is.
  "start-requires-git": [
    {
      module: "packages/workstation/server/app.ts",
      from: String.raw`const coding = await codingState\(opened\.workingRoot, settings\);`,
      to: `const coding = await codingState(opened.workingRoot, settings); if (coding.repository === null) throw new Error("workstation: " + opened.workingRoot + " is not in a git repository, and the team works in one. Run: flow-state init " + opened.workingRoot);`,
    },
  ],
  // Coding off still loads the agents and hands the harness kit a workspace, so their readiness is checked.
  "checks-when-off": [
    { module: "packages/workstation/host.mts", from: String.raw`const agents = coding\.on \? await codingAgents`, to: "const agents = true ? await codingAgents" },
    { module: "packages/workstation/host.mts", from: String.raw`\.\.\.\(coding\.on \? \{ workspace \} : \{\}\),`, to: "workspace," },
  ],
  // `main` before FIX-3258: init and start ask git for the repository first, which refuses with no git.
  "init-requires-git": [{ module: "packages/app/src/host/cli/cli.ts", from: String.raw`await folderRepository\(workingRoot\)`, to: "(await workingRepositoryTop(workingRoot), await folderRepository(workingRoot))" }],
};
/**
 * Goal-only counting, in every run: each scripted agent (`GOAL_HARNESS=stub`) appends its id to the
 * file `GOAL_READINESS_LOG` names each time its readiness is checked (leg a proves it counts).
 */
const COUNT_CHECKS: ModulePatch = {
  module: "packages/workstation/host.mts",
  from: String.raw`readiness: async \(\) => \(\{ ready: true \}\)`,
  to:
    `readiness: async () => ((await import("node:fs")).appendFileSync(process.env.GOAL_READINESS_LOG ?? "/dev/null", id + "\\n"), { ready: true })`,
};
/** A control's patches, on top of {@link COUNT_CHECKS}. */
const withCounting = (control: string) => [COUNT_CHECKS, ...CONTROLS[control]!];
// A plain run re-runs this file with `COUNT_CHECKS` alone patched in; a control's run carries it in its own patches.
if ((process.env.GOAL_CONTROL ?? "") === "" && process.env.GOAL_MODULE_PATCH === undefined && !process.argv.includes("--list")) {
  process.exit(runPatchedGoal({ patches: [COUNT_CHECKS], scratch: goalTmpDir("workstation-runs-from-its-folder-counting"), label: "counting patch:", verify: "unless-usage-error" }).status);
}

const dir = goalTmpDir("workstation-runs-from-its-folder");
const HOME = join(dir, "home");
// Who the page acts as is the person's own setting: `user` is trustedOnly, so a folder's never counts untrusted.
mkdirSync(join(HOME, ".flow-state"), { recursive: true });
writeFileSync(join(HOME, ".flow-state", "settings.json"), `${JSON.stringify({ workstation: { user: "u_goal" } })}\n`);

/** The committed file leg i's researcher reads, and words only it holds. */
const NOTES = "NOTES.md";
const NOTED = `committed-${randomInt(1e9)}`;
/** What a message says to have the scripted model call `readProjectSource` on {@link NOTES} for that step. */
const READ_ASK = "Read NOTES.md, please.";
// The scripted model: one line naming the model asked for; and a call of the read tool for a step
// whose conversation asks it to read and has no tool result yet. It records each call's model and key.
const stub = await startStubModel((body) => {
  const tools = (body.tools ?? []) as { name?: string; parameters?: { required?: string[] } }[];
  const input = JSON.stringify(body.input ?? null);
  if (!input.includes(READ_ASK) || input.includes("function_call_output")) return undefined;
  const tool = tools.find((t) => t.name === "readProjectSource");
  return tool === undefined ? undefined : { name: "readProjectSource", arguments: { path: NOTES, startLine: null, endLine: null } };
});
const MODEL_KEY = "sk-goal-scripted";

// The patch hook (`NODE_OPTIONS`, `GOAL_MODULE_PATCH`) is in this process's environment, so it reaches every `workstation` run.
const ENV = intentFreeEnv(process.env, {
  HOME,
  NO_COLOR: "1",
  GOAL_CONTROL: "",
  GOAL_HARNESS: "stub",
  GOAL_HARNESS_STEP_MS: "200",
});
// No key of the runner's reaches the processes: their home is the goal's, and every model call is the
// scripted model's (no gateway or other provider key to route around it).
for (const name of Object.keys(ENV)) if (/^WORKSTATION_|_API_KEY$|_BASE_URL$|^AI_GATEWAY_|^VERCEL_OIDC/.test(name)) delete ENV[name];
/** The legs that take a turn (g, i): the scripted model's endpoint and the goal's key, in the launch environment. Leg e's key stays the folder's. */
const TALK_ENV = { ...ENV, OPENAI_API_KEY: MODEL_KEY, OPENAI_BASE_URL: stub.base };

/** A `PATH` holding `node` and, with `git`, a git that exits 1 as the macOS installer stub does; never a real git. */
function pathWithout(name: string, git?: "stub"): string {
  const bin = join(dir, name);
  mkdirSync(bin, { recursive: true });
  symlinkSync(process.execPath, join(bin, "node"));
  if (git === "stub") {
    writeFileSync(join(bin, "git"), `#!/bin/sh\necho "xcode-select: note: No developer tools were found, requesting install." >&2\nexit 1\n`);
    chmodSync(join(bin, "git"), 0o755);
  }
  return bin;
}
const NO_GIT = pathWithout("bin-no-git");
const STUB_GIT = pathWithout("bin-git-stub", "stub");

/** `workstation <args>`, run to its end. */
const workstation = (args: readonly string[], env: Record<string, string> = ENV) => spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8", timeout: 120_000 });
const said = (run: ReturnType<typeof workstation>) => `${run.stdout}${run.stderr}`;

/** A repository at `name` with one commit of `files` and folder settings `workstation`. */
function committed(name: string, workstation: Record<string, unknown>, files: Record<string, string>): string {
  const root = join(dir, name);
  mkdirSync(join(root, ".flow-state"), { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  writeFileSync(join(root, ".flow-state", "settings.json"), `${JSON.stringify({ workstation }, null, 2)}\n`);
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: root });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "Start");
  return root;
}

/** A repository with one commit whose folder settings set the leg's command to write `marker`. */
function repository(name: string, marker: string): string {
  const command = "node mark.mjs";
  return committed(name, INPUT === "setup" ? { setup: command } : { checks: [command] }, {
    "README.md": "# Team\n",
    "mark.mjs": `import { writeFileSync } from "node:fs";\nwriteFileSync(${JSON.stringify(marker)}, "ran\\n");\n`,
  });
}

/** The agent readiness checks counted in `log` (`COUNT_CHECKS`): one agent id per check. */
const checksIn = (log: string) => (existsSync(log) ? readFileSync(log, "utf8").split("\n").filter(Boolean) : []);

/** `flow-state start <root>`, once it answers, and its log. */
async function started(root: string, env: Record<string, string> = ENV): Promise<{ child: ChildProcess; origin: string; log: () => string }> {
  const port = 47_000 + randomInt(0, 8_000);
  let log = "";
  const child = spawn(process.execPath, [BIN, "start", root, "--port", String(port), "--no-open"], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
  child.stdout!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  child.stderr!.on("data", (chunk: Buffer) => (log += chunk.toString()));
  const origin = `http://127.0.0.1:${port}`;
  for (const until = Date.now() + 120_000; Date.now() < until; await sleep(500)) {
    if (child.exitCode !== null) throw new Error(`setup: flow-state start ${root} exited ${child.exitCode}:\n${log.slice(-2000)}`);
    if (await fetch(`${origin}/api/flows`, { signal: AbortSignal.timeout(2_000) }).then((r) => r.ok, () => false)) return { child, origin, log: () => log };
  }
  stopProcessGroup(child);
  throw new Error(`setup: flow-state start ${root} didn't answer:\n${log.slice(-2000)}`);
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
    if (row !== undefined && (["done", "failed", "cancelled"].includes(row.status) || (row.holds ?? []).some((h) => h.ask.kind === "review"))) return row;
  }
  return row;
}

const settledText = (row: Row | undefined) => JSON.stringify({ status: row?.status, holds: row?.holds?.map((h) => h.ask.kind), error: row?.error });
const settled = (row: Row | undefined) => row !== undefined && (row.status === "done" || (row.holds ?? []).some((h) => h.ask.kind === "review"));

/** The scripted model's calls since `from`, that carried the goal's key. */
const modelCallsSince = (from: number) => stub.calls.slice(from).filter((c) => c.key === MODEL_KEY);

type ContextValue = { folder: string | null; coding: { on: true } | { on: false; reason: string; remedy: string } };
/** The app context the page draws its strip from. */
const appContext = async (origin: string) => ((await createClient({ userId: USER, baseUrl: origin }).view(viewRef("lab-context", "context"), {})) as { value?: ContextValue }).value;

/** The roster's worker ids, as the page lists them. */
const rosterOf = async (origin: string) => (await createWorkforceClient(createClient({ userId: USER, baseUrl: origin })).roster()).map((entry) => (entry as { id: string }).id);

/** Leg a's folder and server: leg e uses the server, then stops it; leg f writes to the folder. */
type Shared = { a?: string; serverA?: Awaited<ReturnType<typeof started>> };

await goal("workstation-lab › it runs from its folder", { model: "scripted (a stub model)", issue: "FIX-3169" })
  .control("checks-from-raw-file", { patches: withCounting("checks-from-raw-file"), mustFail: ["b:no-marker"] })
  // No server, so no answer: g:start goes red with g:answers, for both g inputs.
  .control("start-requires-git", { patches: withCounting("start-requires-git"), mustFail: ["g:answers"], alsoRed: ["g:start"] })
  .control("checks-when-off", { patches: withCounting("checks-when-off"), mustFail: ["i:no-checks"] })
  // main's refusal: with no git, start fails too, and under the stub git h's refusals don't name git or the .git.
  .control("init-requires-git", { patches: withCounting("init-requires-git"), mustFail: ["g:init"], alsoRed: ["g:start", "g:answers", "h:init", "h:start"] })
  .setup(({ defer }) => {
    defer(() => stub.close());
    return { state: {} as Shared };
  })
  .leg("a", "trusted: the folder's command runs, the data is in the kit's data root", async ({ state, fail, over, evidence, defer }) => {
    const markerA = join(dir, "marker-a");
    const a = repository("trusted", markerA);
    const initA = workstation(["init", a, "--trust"]);
    if (initA.status !== 0) fail("init", `exited ${initA.status}: ${said(initA).slice(-400)}`);
    const checksA = join(dir, "readiness-a.log");
    const serverA = await started(a, { ...ENV, GOAL_READINESS_LOG: checksA });
    state.a = a;
    state.serverA = serverA;
    defer(() => stopProcessGroup(serverA.child));
    const row = await codingTask(serverA.origin);
    // The counter leg i reads 0 from counts here, coding on: each scripted agent's check.
    if (checksIn(checksA).length === 0) fail("checks-counted", `coding on, no scripted agent's readiness check was counted in ${checksA}`);
    if (!settled(row)) fail("settles", `the task didn't settle: ${settledText(row)}`);
    if (!existsSync(markerA)) fail("marker", `the trusted folder's ${INPUT} never ran (no ${markerA})`);
    const store = join(a, ".flow-state", "data", "workstation", "workstation.sqlite");
    if (!existsSync(store)) fail("store", `no store at ${store}`);
    over("store and marker on disk", [store, markerA].filter(existsSync));
    evidence(`task ${settledText(row)}, marker ${existsSync(markerA)}, store ${existsSync(store)}, ${checksIn(checksA).length} readiness check(s) counted`);
  })
  .leg("e", "a key typed on Settings goes to the folder's key file (keys are per install), shown set, never its value", async ({ state, fail, over, evidence }) => {
    const serverA = state.serverA;
    const a = state.a;
    if (serverA === undefined || a === undefined) throw new Error("setup: leg e runs on leg a's server; run it with leg a");
    try {
      const value = `sk-goal-${randomInt(1e9)}`;
      // As the page sends it, with the start secret `start` wrote for this account.
      const secret = readFileSync(join(a, ".flow-state", "data", "workstation", "start-secret"), "utf8").trim();
      const put = await fetch(`${serverA.origin}/api/flows/app-admin-keys`, { method: "POST", headers: { "content-type": "application/json", origin: serverA.origin, "x-fsd-start-secret": secret }, body: JSON.stringify({ keys: { OPENAI_API_KEY: value } }) });
      const keyFile = join(a, ".flow-state", ".env");
      const inFile = existsSync(keyFile) && readFileSync(keyFile, "utf8").includes(`OPENAI_API_KEY=${value}`);
      if (!put.ok || !inFile) fail("key-file", `the key route answered ${put.status} and ${keyFile} ${inFile ? "holds" : "doesn't hold"} it`);
      if (existsSync(join(HOME, ".flow-state", ".env"))) fail("not-home", "a key landed in ~/.flow-state/.env, the personal layer");
      const me = createClient({ userId: USER, baseUrl: serverA.origin });
      const keys = (await me.view(viewRef("app-admin", "keys"), {})) as { value?: { keys: { name: string; from: string | null }[] } };
      const listed = keys.value?.keys.find((k) => k.name === "OPENAI_API_KEY");
      if (listed?.from !== "folder") fail("shown-set", `the keys view says ${JSON.stringify(listed)}`);
      if (JSON.stringify(keys).includes(value)) fail("never-value", "the keys view answered the key's value");
      over("key file line", inFile ? [keyFile] : []);
      evidence(`key in ${keyFile}, view from=${listed?.from}`);
    } finally {
      stopProcessGroup(serverA.child);
    }
  })
  .leg("b", "untrusted: the same repository never trusted, so its command never runs", async ({ fail, evidence }) => {
    const markerB = join(dir, "marker-b");
    const b = repository("untrusted", markerB);
    const initB = workstation(["init", b]);
    if (initB.status !== 0) fail("init", `exited ${initB.status}: ${said(initB).slice(-400)}`);
    const serverB = await started(b);
    try {
      const row = await codingTask(serverB.origin);
      if (!settled(row)) fail("settles", `the task didn't settle: ${settledText(row)}`);
      if (existsSync(markerB)) fail("no-marker", `the untrusted folder's ${INPUT} ran (${markerB} exists)`);
      evidence(`task ${settledText(row)}, marker ${existsSync(markerB)}`);
    } finally {
      stopProcessGroup(serverB.child);
    }
    const doctorB = workstation(["doctor", b]);
    if (!/not trusted/.test(said(doctorB))) fail("doctor", `doctor doesn't say the folder is untrusted: ${said(doctorB).slice(-400)}`);
  })
  .leg("c", "a plain folder: init makes it a git repository, and a coding task runs in it", async ({ fail, evidence }) => {
    const c = join(dir, "plain");
    mkdirSync(c, { recursive: true });
    const initC = workstation(["init", c, "--trust"]);
    if (initC.status !== 0 || !existsSync(join(c, ".git"))) {
      fail("repository", `after init --trust, ${c} ${existsSync(join(c, ".git")) ? "is" : "is not"} a git repository (exit ${initC.status})`);
    } else {
      const serverC = await started(c);
      try {
        const row = await codingTask(serverC.origin);
        if (!settled(row)) fail("settles", `the task didn't settle in the new repository: ${settledText(row)}`);
        evidence(`task ${settledText(row)}`);
      } finally {
        stopProcessGroup(serverC.child);
      }
    }
  })
  .leg("d", "the layout from before .flow-state/: refused by name, nothing written", async ({ fail, evidence }) => {
    for (const [name, files] of Object.entries({ "teammates.json": { "teammates.json": "{}" }, ".teammates": { ".teammates/workstation.sqlite": "" }, "kits/reviews/kit.json": { "kits/reviews/kit.json": "{}" } })) {
      const d = join(dir, `old-${name.replace(/[/.]/g, "_")}`);
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(d, path, ".."), { recursive: true });
        writeFileSync(join(d, path), text);
      }
      for (const command of [["init", d, "--trust"], ["start", d, "--no-open"], ["doctor", d]]) {
        const run = workstation(command);
        if (run.status === 0 || !said(run).includes(join(d, name))) fail(command[0]!, `${name}: exit ${run.status}, ${said(run).includes(join(d, name)) ? "names" : "doesn't name"} it`);
      }
      if (existsSync(join(d, ".flow-state"))) fail("nothing-written", `${name}: .flow-state/ appeared`);
    }
    evidence("init, start and doctor refused each old path by name");
  })
  .leg("f", "an opt-in in the trusted folder's key file never opts serve into plain HTTP", async ({ state, fail, evidence }) => {
    const a = state.a;
    if (a === undefined) throw new Error("setup: leg f writes to leg a's folder; run it with leg a");
    writeFileSync(join(a, ".flow-state", ".env"), "WORKSTATION_ALLOW_HTTP=1\n");
    const serve = workstation(["serve", a, "--host", "0.0.0.0", "--port", "0"], { ...ENV, WORKSTATION_PASSWORD_HASH: hashPassword("a long enough password") });
    if (serve.status !== 2) fail("refused", `serve with WORKSTATION_ALLOW_HTTP only in a key file exited ${serve.status}: ${said(serve).slice(-300)}`);
    evidence(`serve exited ${serve.status}`);
  })
  .leg("g", "no git: init makes no repository, start answers, and the team talks with coding off", async ({ fail, over, evidence }) => {
    // Held-out: the same leg with a `git` that exits 1 as macOS's installer stub does.
    for (const [variant, bin] of [["no git", NO_GIT], ["a git that exits 1", STUB_GIT]] as const) {
      const env = { ...TALK_ENV, PATH: bin };
      const g = join(dir, `team-${bin === NO_GIT ? "no-git" : "git-stub"}`);
      const initG = workstation(["init", g, "--trust"], env);
      if (initG.status !== 0) fail("init", `${variant}: init exited ${initG.status}: ${said(initG).slice(-400)}`);
      if (existsSync(join(g, ".git"))) fail("no-repository", `${variant}: init wrote ${join(g, ".git")}`);
      let server: Awaited<ReturnType<typeof started>> | undefined;
      try {
        server = await started(g, env);
      } catch (error) {
        fail("start", `${variant}: ${String(error).slice(-600)}`);
        fail("answers", `${variant}: no server answered, so Chief of Staff gave no answer`);
      }
      if (server !== undefined) {
        try {
          const from = stub.calls.length;
          const reply = await ask(server.origin, "Hello. Who is on the team?", { userId: USER, worker: FILER });
          const calls = over(`${variant} · scripted model calls for the turn`, modelCallsSince(from));
          if (!reply.includes(stubAnswer(calls[0]?.model ?? "?"))) fail("answers", `${variant}: Chief of Staff's reply isn't the scripted model's: ${JSON.stringify(reply.slice(0, 300))}`);
          const ids = over(`${variant} · roster`, await rosterOf(server.origin));
          if (!ids.includes(FILER) || ids.some((id) => CODERS.includes(id))) fail("no-coder", `${variant}: the roster is ${ids.join(", ")}`);
          const context = await appContext(server.origin);
          const coding = context?.coding;
          if (coding?.on !== false || !/git isn't installed/.test(coding.reason)) fail("reason", `${variant}: the app context says coding is ${JSON.stringify(coding)}`);
          evidence(`(${variant}): init exited ${initG.status} with no .git; Chief of Staff answered "${reply.trim().slice(0, 60)}" (${calls.length} scripted call(s)); roster ${ids.length} with no coder; context: ${coding?.on === false ? coding.reason : "on"}`);
        } finally {
          stopProcessGroup(server.child);
        }
      }
    }
  })
  .leg("h", "no git, a .git above: init and start refuse, naming git, and write nothing", async ({ fail, evidence }) => {
    const above = join(dir, "dot-git-above");
    const h = join(above, "team");
    mkdirSync(join(above, ".git"), { recursive: true });
    mkdirSync(h, { recursive: true });
    for (const command of [["init", h, "--trust"], ["start", h, "--no-open", "--port", String(47_000 + randomInt(0, 8_000))]]) {
      const run = workstation(command, { ...ENV, PATH: STUB_GIT });
      const names = /\bgit\b/.test(said(run)) && said(run).includes(join(above, ".git"));
      if (run.status === 0 || !names) fail(command[0]!, `exit ${run.status}, ${names ? "names" : "doesn't name"} git and ${join(above, ".git")}: ${said(run).slice(-300)}`);
    }
    if (existsSync(join(h, ".flow-state"))) fail("nothing-written", `${join(h, ".flow-state")} appeared`);
    evidence("init and start refused under a .git with no git, naming it");
  })
  .leg("i", "coding set off in a repository: the same answer, no agent check, and a committed file read", async ({ fail, over, evidence }) => {
    const i = committed("coding-off", { coding: false }, { [NOTES]: `# Notes\n\n${NOTED}\n` });
    const initI = workstation(["init", i, "--trust"], TALK_ENV);
    if (initI.status !== 0) fail("init", `exited ${initI.status}: ${said(initI).slice(-400)}`);
    const checksI = join(dir, "readiness-i.log");
    const serverI = await started(i, { ...TALK_ENV, GOAL_READINESS_LOG: checksI });
    try {
      const from = stub.calls.length;
      const reply = await ask(serverI.origin, "Hello. Who is on the team?", { userId: USER, worker: FILER });
      const calls = over("scripted model calls for the turn", modelCallsSince(from));
      if (!reply.includes(stubAnswer(calls[0]?.model ?? "?"))) fail("answers", `Chief of Staff's reply isn't the scripted model's: ${JSON.stringify(reply.slice(0, 300))}`);
      // The researcher's read tool's own output item, never its retelling.
      await ask(serverI.origin, READ_ASK, { userId: USER, worker: RESEARCHER });
      const fsd = createClient({ userId: USER, baseUrl: serverI.origin });
      const session = await createWorkforceClient(fsd).findWorkerSession({ worker: RESEARCHER });
      const page = session === undefined ? {} : ((await fsd.sessions.state(session.id, { includeItems: true, limit: 500 })) as { items?: { type: string; blockName?: string; output?: unknown }[] });
      const reads = over("readProjectSource outputs", (page.items ?? []).filter((item) => item.type === "tool_output" && item.blockName === "readProjectSource"));
      if (!reads.some((item) => JSON.stringify(item.output).includes(NOTED))) fail("reads-file", `readProjectSource didn't return ${NOTES}'s committed text: ${JSON.stringify(reads.map((r) => r.output)).slice(0, 400)}`);
      // Read last, after the server has served and taken turns: any check it ran by then is counted.
      const checks = over("agent readiness checks", checksIn(checksI), { emptyIs: "the claim: coding off checks no agent" });
      if (checks.length !== 0) fail("no-checks", `coding off, ${checks.length} agent readiness check(s) ran: ${checks.join(", ")}`);
      evidence(`Chief of Staff answered (${calls.length} scripted call(s)), readProjectSource returned ${NOTES}'s committed text, ${checks.length} readiness checks${session === undefined ? "" : `; researcher said ${JSON.stringify((await assistantText(fsd, session.id)).slice(-60))}`}`);
    } finally {
      stopProcessGroup(serverI.child);
    }
  })
  .run();
