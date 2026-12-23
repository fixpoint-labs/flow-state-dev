/**
 * Goal: Teammates runs from the folder it works in, through the app kit alone. The real `teammates`
 * command, a temp home, temp repositories, a scripted harness (`GOAL_HARNESS=stub`, which commits).
 * See goal.md for the legs and the controls.
 *
 * Legs run in the order a, e (on leg a's server), b, c, d, f, g, h, i, j, k. Every run, a plain one
 * too, re-runs this file with `COUNT_CHECKS` patched in; each control adds its own patches to it, and
 * names its tags with `.control` (`--list`).
 *
 *   pnpm tsx goals/teammates-lab/runs-from-its-folder/run.mts
 *   GOAL_INPUT=setup …                       the held-out input: `setup` writes the marker, not `checks`
 */
import { execFileSync, spawn, spawnSync, type ChildProcess } from "node:child_process";
import { randomInt } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { createClient, viewRef } from "@flow-state-dev/client";
import { taskListViewRef } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient } from "@flow-state-dev/workforce/browser";
import { codingBoardViewRef, harnessReadinessViewRef } from "@flow-state-dev/harness-manager/browser";
import { hashPassword } from "@flow-state-dev/node/sign-in";
import { goalTmpDir, intentFreeEnv, REPO_ROOT, runPatchedGoal, sleep, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { ask, assistantText } from "../../lib/teammates-turn.mts";
import { startStubModel, stubAnswer } from "../../teammates-install/installs-and-runs-on-a-clean-machine/stub-model.mts";

const BIN = join(REPO_ROOT, "packages/teammates/bin/teammates.mjs");
const INPUT = process.env.GOAL_INPUT === "setup" ? "setup" : "checks";
const USER = "u_goal";
const FILER = "teammates.chief-of-staff";
const CODER = "teammates.coder";
const RESEARCHER = "teammates.researcher";
const CREATE_TASK = "createTask_tasks";

const CONTROLS: Record<string, ModulePatch[]> = {
  // The bug the trust gate exists for: the command read from the folder's raw file, past trust.
  "checks-from-raw-file": [
    {
      module: "packages/teammates/server/app.ts",
      from: String.raw`checks: settings\.checks\.length === 0 \? undefined : \[\.\.\.settings\.checks\],`,
      to: `checks: JSON.parse((await import("node:fs")).readFileSync(join(opened.workingRoot, ".flow-state", "settings.json"), "utf8")).teammates?.checks,`,
    },
  ],
  // Start refusing a folder no repository holds, as before coding could be off; init left as it is.
  "start-requires-git": [
    {
      module: "packages/teammates/server/app.ts",
      from: String.raw`const coding = await codingState\(opened\.workingRoot, settings\);`,
      to: `const coding = await codingState(opened.workingRoot, settings); if (coding.repository === null) throw new Error("teammates: " + opened.workingRoot + " is not in a git repository, and the team works in one. Run: teammates init " + opened.workingRoot);`,
    },
  ],
  // Coding off still loads the agents and hands the harness kit a workspace, so their readiness is checked.
  "checks-when-off": [
    { module: "packages/teammates/host.mts", from: String.raw`const agents = coding\.on \? await codingAgents`, to: "const agents = true ? await codingAgents" },
    { module: "packages/teammates/host.mts", from: String.raw`\.\.\.\(coding\.on \? \{ workspace \} : \{\}\),`, to: "workspace," },
  ],
  // `main` before FIX-3258: init and start ask git for the repository first, which refuses with no git.
  "init-requires-git": [{ module: "packages/app/src/host/cli/cli.ts", from: String.raw`await folderRepository\(workingRoot\)`, to: "(await workingRepositoryTop(workingRoot), await folderRepository(workingRoot))" }],
  // Before D3's amendment: Cursor is the coding agent when nothing is chosen, in the setting and in the host.
  "implicit-default": [
    { module: "packages/teammates/server/kit.ts", from: String.raw`    harness: s\.harness,`, to: '    harness: s.harness ?? "cursor",' },
    { module: "packages/teammates/host.mts", from: String.raw`const harness = options\.harness;`, to: 'const harness = options.harness ?? "cursor";' },
  ],
};
/**
 * Goal-only counting and per-agent readiness, in every run: each scripted agent (`GOAL_HARNESS=stub`)
 * appends its id to the file `GOAL_READINESS_LOG` names each time its readiness is checked (leg a
 * proves it counts), and is ready only when `GOAL_READY_AGENTS` (comma-separated; unset: all) names
 * it. One not ready says it isn't signed in and what to run, as a real agent's check does.
 */
const COUNT_CHECKS: ModulePatch = {
  module: "packages/teammates/host.mts",
  from: String.raw`readiness: async \(\) => \(\{ ready: true \}\)`,
  to:
    `readiness: async () => ((await import("node:fs")).appendFileSync(process.env.GOAL_READINESS_LOG ?? "/dev/null", id + "\\n"), ` +
    `process.env.GOAL_READY_AGENTS === undefined || process.env.GOAL_READY_AGENTS.split(",").includes(id) ? { ready: true } : { ready: false, reason: id + " isn't signed in", remedy: "Run \`" + id + " login\`" })`,
};
/** A control's patches, on top of {@link COUNT_CHECKS}. */
const withCounting = (control: string) => [COUNT_CHECKS, ...CONTROLS[control]!];
// A plain run re-runs this file with `COUNT_CHECKS` alone patched in; a control's run carries it in its own patches.
if ((process.env.GOAL_CONTROL ?? "") === "" && process.env.GOAL_MODULE_PATCH === undefined && !process.argv.includes("--list")) {
  process.exit(runPatchedGoal({ patches: [COUNT_CHECKS], scratch: goalTmpDir("teammates-runs-from-its-folder-counting"), label: "counting patch:", verify: "unless-usage-error" }).status);
}

const dir = goalTmpDir("teammates-runs-from-its-folder");
const HOME = join(dir, "home");
// Who the page acts as is the person's own setting: `user` is trustedOnly, so a folder's never counts untrusted.
mkdirSync(join(HOME, ".flow-state"), { recursive: true });
writeFileSync(join(HOME, ".flow-state", "settings.json"), `${JSON.stringify({ teammates: { user: "u_goal" } })}\n`);

/** The committed file leg i's researcher reads, and words only it holds. */
const NOTES = "NOTES.md";
const NOTED = `committed-${randomInt(1e9)}`;
/** What a message says to have the scripted model call `readProjectSource` on {@link NOTES} for that step. */
const READ_ASK = "Read NOTES.md, please.";
/** What a message says to have the scripted model file a coding task on the coder with `createTask` (legs j, k), and that task's goal. */
const CODE_ASKS: Record<string, string> = {
  "Fix the typo in README.md, please.": "Fix the typo in README.md's first line and commit it.",
  "Now add a line to README.md saying who the team is, please.": "Add a line to README.md saying who the team is, and commit it.",
};
const [CODE_ASK, NEXT_ASK] = Object.keys(CODE_ASKS) as [string, string];
/** Each request body the scripted model got, as text: leg j reads the context line Chief of Staff was given. */
const bodies: string[] = [];
// The scripted model: one line naming the model asked for; a call of the read tool for a step whose
// conversation asks it to read and has no tool result yet; and a createTask on the coder for a step whose
// last input is a coding ask. It records each call's model and key.
const stub = await startStubModel((body) => {
  bodies.push(JSON.stringify(body));
  const items = (Array.isArray(body.input) ? body.input : []) as unknown[];
  const last = JSON.stringify(items.at(-1) ?? null);
  const tools = (body.tools ?? []) as { name?: string; parameters?: { required?: string[] } }[];
  const ask = Object.keys(CODE_ASKS).find((line) => last.includes(line));
  if (ask !== undefined) {
    const tool = tools.find((t) => t.name === "createTask");
    if (tool === undefined) return undefined;
    // Every field the strict schema requires, null unless named here.
    const nulls = Object.fromEntries((tool.parameters?.required ?? []).map((field) => [field, null]));
    return { name: "createTask", arguments: { ...nulls, assignee: CODER, title: ask.slice(0, 40), goal: CODE_ASKS[ask]! } };
  }
  const input = JSON.stringify(body.input ?? null);
  if (!input.includes(READ_ASK) || input.includes("function_call_output")) return undefined;
  const tool = tools.find((t) => t.name === "readProjectSource");
  return tool === undefined ? undefined : { name: "readProjectSource", arguments: { path: NOTES, startLine: null, endLine: null } };
});
const MODEL_KEY = "sk-goal-scripted";

// The patch hook (`NODE_OPTIONS`, `GOAL_MODULE_PATCH`) is in this process's environment, so it reaches every `teammates` run.
const ENV = intentFreeEnv(process.env, {
  HOME,
  NO_COLOR: "1",
  GOAL_CONTROL: "",
  GOAL_HARNESS: "stub",
  GOAL_HARNESS_STEP_MS: "200",
});
// No key of the runner's reaches the processes: their home is the goal's, and every model call is the
// scripted model's (no gateway or other provider key to route around it).
for (const name of Object.keys(ENV)) if (/^TEAMMATES_|_API_KEY$|_BASE_URL$|^AI_GATEWAY_|^VERCEL_OIDC/.test(name)) delete ENV[name];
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

/** `teammates <args>`, run to its end. */
const teammates = (args: readonly string[], env: Record<string, string> = ENV) => spawnSync(process.execPath, [BIN, ...args], { env, encoding: "utf8", timeout: 120_000 });
const said = (run: ReturnType<typeof teammates>) => `${run.stdout}${run.stderr}`;

/** A repository at `name` with one commit of `files` and folder settings `teammates`. */
function committed(name: string, teammates: Record<string, unknown>, files: Record<string, string>): string {
  const root = join(dir, name);
  mkdirSync(join(root, ".flow-state"), { recursive: true });
  for (const [path, text] of Object.entries(files)) writeFileSync(join(root, path), text);
  writeFileSync(join(root, ".flow-state", "settings.json"), `${JSON.stringify({ teammates }, null, 2)}\n`);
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

/** `teammates start <root>`, once it answers, and its log. */
async function started(root: string, env: Record<string, string> = ENV): Promise<{ child: ChildProcess; origin: string; log: () => string }> {
  const port = 47_000 + randomInt(0, 8_000);
  let log = "";
  const child = spawn(process.execPath, [BIN, "start", root, "--port", String(port), "--no-open"], { env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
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
  // No agent is chosen in a folder with no `harness` setting: pick one in Code with first, as a person does.
  await (await me.flow(flow).send("setSessionFields", { fields: { codeWith: { harness: "cursor" } } }, { sessionId: session.id })).wait();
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

type Filing = { ok?: boolean; error?: string; taskId?: string };
/**
 * One coding ask to Chief of Staff, as the page sends it: the line, and a *Code with* pick beside it
 * when `pick` names one (the composer's `fields`). Answers the conversation, the `createTask` tool
 * outputs this turn added (what Chief of Staff was told), and the request bodies the scripted model got.
 */
async function codingTurn(origin: string, pick?: string, line: string = CODE_ASK): Promise<{ session: string; flow: string; filings: Filing[]; sent: string }> {
  const me = createClient({ userId: USER, baseUrl: origin });
  const session = await createWorkforceClient(me).ensureWorkerSession({ worker: FILER });
  const flow = session.flowId ?? session.flowKind;
  const outputs = async () =>
    (((await me.sessions.state(session.id, { includeItems: true, limit: 500 })) as { items?: { type: string; blockName?: string; output?: unknown }[] }).items ?? [])
      .filter((item) => item.type === "tool_output" && item.blockName === "createTask")
      .map((item) => item.output as Filing);
  const before = (await outputs()).length;
  const from = bodies.length;
  const sent = await me.flow(flow).send("respond", { message: line, ...(pick === undefined ? {} : { fields: { codeWith: { harness: pick } } }) }, { sessionId: session.id });
  await sent.wait({ timeoutMs: 180_000 });
  return { session: session.id, flow, filings: (await outputs()).slice(before), sent: bodies.slice(from).join("\n") };
}

/** The conversation's board, as the page lists it. */
const boardOf = async (origin: string, session: string, flow: string) =>
  (await createClient({ userId: USER, baseUrl: origin }).view(taskListViewRef(flow, "tasks"), {}, { sessionId: session })).value as Row[];

/** The harness the coding board shows for `taskId`, once its first claim has frozen it (or after a minute, what it shows then). */
async function frozenHarness(origin: string, session: string, taskId: string): Promise<string | null | undefined> {
  const me = createClient({ userId: USER, baseUrl: origin });
  let shown: { id: string; status: string; harness: string | null } | undefined;
  for (const until = Date.now() + 60_000; Date.now() < until; await sleep(1_000)) {
    shown = ((await me.view(codingBoardViewRef(), { sessionId: session })).value as { id: string; status: string; harness: string | null }[]).find((task) => task.id === taskId);
    if (shown !== undefined && shown.status !== "pending") break;
  }
  return shown?.harness;
}

/** The agents the readiness view marks chosen, read for the conversation `session`. */
const markedIn = async (origin: string, session: string) =>
  ((await createClient({ userId: USER, baseUrl: origin }).view(harnessReadinessViewRef("harnesses"), { sessionId: session })).value as { harness: string; chosen?: boolean }[])
    .filter((row) => row.chosen === true)
    .map((row) => row.harness);

/** The roster's worker ids, as the page lists them. */
const rosterOf = async (origin: string) => (await createWorkforceClient(createClient({ userId: USER, baseUrl: origin })).roster()).map((entry) => (entry as { id: string }).id);

/** Leg a's folder and server: leg e uses the server, then stops it; leg f writes to the folder. */
type Shared = { a?: string; serverA?: Awaited<ReturnType<typeof started>> };

await goal("teammates-lab › it runs from its folder", { model: "scripted (a stub model)", issue: "FIX-3169" })
  .control("checks-from-raw-file", { patches: withCounting("checks-from-raw-file"), mustFail: ["b:no-marker"] })
  // No server, so no answer: g:start goes red with g:answers, for both g inputs.
  .control("start-requires-git", { patches: withCounting("start-requires-git"), mustFail: ["g:answers"], alsoRed: ["g:start"] })
  .control("checks-when-off", { patches: withCounting("checks-when-off"), mustFail: ["i:no-checks"] })
  // main's refusal: with no git, start fails too, and under the stub git h's refusals don't name git or the .git.
  .control("init-requires-git", { patches: withCounting("init-requires-git"), mustFail: ["g:init"], alsoRed: ["g:start", "g:answers", "h:init", "h:start"] })
  // Leg j makes Cursor ready too, so the restored default could run: j's context, mark and pick go red with it, and k files on Cursor.
  .control("implicit-default", {
    patches: withCounting("implicit-default"),
    mustFail: ["j:files-nothing", "j:asks"],
    alsoRed: ["j:context-unchosen", "j:mark-none", "j:frozen", "j:context", "j:mark", "j:no-question", "k:files-nothing", "k:asks"],
  })
  .setup(({ defer }) => {
    defer(() => stub.close());
    return { state: {} as Shared };
  })
  .leg("a", "trusted: the folder's command runs, the data is in the kit's data root", async ({ state, fail, over, evidence, defer }) => {
    const markerA = join(dir, "marker-a");
    const a = repository("trusted", markerA);
    const initA = teammates(["init", a, "--trust"]);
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
    const store = join(a, ".flow-state", "data", "teammates", "teammates.sqlite");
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
      const secret = readFileSync(join(a, ".flow-state", "data", "teammates", "start-secret"), "utf8").trim();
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
    const initB = teammates(["init", b]);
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
    const doctorB = teammates(["doctor", b]);
    if (!/not trusted/.test(said(doctorB))) fail("doctor", `doctor doesn't say the folder is untrusted: ${said(doctorB).slice(-400)}`);
  })
  .leg("c", "a plain folder: init makes it a git repository, and a coding task runs in it", async ({ fail, evidence }) => {
    const c = join(dir, "plain");
    mkdirSync(c, { recursive: true });
    const initC = teammates(["init", c, "--trust"]);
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
    for (const [name, files] of Object.entries({ "teammates.json": { "teammates.json": "{}" }, ".teammates": { ".teammates/teammates.sqlite": "" }, "kits/reviews/kit.json": { "kits/reviews/kit.json": "{}" } })) {
      const d = join(dir, `old-${name.replace(/[/.]/g, "_")}`);
      for (const [path, text] of Object.entries(files)) {
        mkdirSync(join(d, path, ".."), { recursive: true });
        writeFileSync(join(d, path), text);
      }
      for (const command of [["init", d, "--trust"], ["start", d, "--no-open"], ["doctor", d]]) {
        const run = teammates(command);
        if (run.status === 0 || !said(run).includes(join(d, name))) fail(command[0]!, `${name}: exit ${run.status}, ${said(run).includes(join(d, name)) ? "names" : "doesn't name"} it`);
      }
      if (existsSync(join(d, ".flow-state"))) fail("nothing-written", `${name}: .flow-state/ appeared`);
    }
    evidence("init, start and doctor refused each old path by name");
  })
  .leg("f", "an opt-in in the trusted folder's key file never opts serve into plain HTTP", async ({ state, fail, evidence }) => {
    const a = state.a;
    if (a === undefined) throw new Error("setup: leg f writes to leg a's folder; run it with leg a");
    writeFileSync(join(a, ".flow-state", ".env"), "TEAMMATES_ALLOW_HTTP=1\n");
    const serve = teammates(["serve", a, "--host", "0.0.0.0", "--port", "0"], { ...ENV, TEAMMATES_PASSWORD_HASH: hashPassword("a long enough password") });
    if (serve.status !== 2) fail("refused", `serve with TEAMMATES_ALLOW_HTTP only in a key file exited ${serve.status}: ${said(serve).slice(-300)}`);
    evidence(`serve exited ${serve.status}`);
  })
  .leg("g", "no git: init makes no repository, start answers, and the team talks with coding off", async ({ fail, over, evidence }) => {
    // Held-out: the same leg with a `git` that exits 1 as macOS's installer stub does.
    for (const [variant, bin] of [["no git", NO_GIT], ["a git that exits 1", STUB_GIT]] as const) {
      const env = { ...TALK_ENV, PATH: bin };
      const g = join(dir, `team-${bin === NO_GIT ? "no-git" : "git-stub"}`);
      const initG = teammates(["init", g, "--trust"], env);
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
          if (!ids.includes(FILER) || ids.includes(CODER)) fail("no-coder", `${variant}: the roster is ${ids.join(", ")}`);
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
      const run = teammates(command, { ...ENV, PATH: STUB_GIT });
      const names = /\bgit\b/.test(said(run)) && said(run).includes(join(above, ".git"));
      if (run.status === 0 || !names) fail(command[0]!, `exit ${run.status}, ${names ? "names" : "doesn't name"} git and ${join(above, ".git")}: ${said(run).slice(-300)}`);
    }
    if (existsSync(join(h, ".flow-state"))) fail("nothing-written", `${join(h, ".flow-state")} appeared`);
    evidence("init and start refused under a .git with no git, naming it");
  })
  .leg("i", "coding set off in a repository: the same answer, no agent check, and a committed file read", async ({ fail, over, evidence }) => {
    const i = committed("coding-off", { coding: false }, { [NOTES]: `# Notes\n\n${NOTED}\n` });
    const initI = teammates(["init", i, "--trust"], TALK_ENV);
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
  .leg("j", "no agent chosen, only Claude Code ready: the first coding ask files nothing and asks for a pick", async ({ control, fail, over, evidence }) => {
    // Under `implicit-default`, Cursor is ready too, so the restored default is an agent that could run.
    const readyJ = control === "implicit-default" ? "claude-code,cursor" : "claude-code";
    const j = committed("default-agent", {}, { "README.md": "# Teh team\n" });
    const initJ = teammates(["init", j, "--trust"], TALK_ENV);
    if (initJ.status !== 0) fail("init", `exited ${initJ.status}: ${said(initJ).slice(-400)}`);
    const serverJ = await started(j, { ...TALK_ENV, GOAL_READY_AGENTS: readyJ });
    try {
      const asked = await codingTurn(serverJ.origin);
      over("createTask outputs before a pick", asked.filings);
      const before = over("the board before a pick", await boardOf(serverJ.origin, asked.session, asked.flow), { emptyIs: "the claim: nothing is filed before a pick" });
      if (asked.filings.length === 0) fail("files-nothing", "the scripted model's createTask never ran, so nothing was tested");
      if (before.length !== 0 || asked.filings.some((filing) => filing.ok === true)) fail("files-nothing", `before any pick, a coding task was filed: ${JSON.stringify(before.map((task) => task.id))} ${JSON.stringify(asked.filings)}`);
      const question = asked.filings.map((filing) => filing.error ?? "").join(" ");
      if (!question.includes("Code with") || !question.includes("claude-code") || /\b(codex|cursor)\b/.test(question)) fail("asks", `Chief of Staff wasn't asked for a pick naming claude-code alone: ${JSON.stringify(question.slice(0, 300))}`);
      if (!asked.sent.includes("No coding agent is chosen in this conversation: Claude Code (claude-code) is ready")) fail("context-unchosen", "Chief of Staff's context didn't say no agent is chosen, naming Claude Code");
      const markedBefore = await markedIn(serverJ.origin, asked.session);
      if (markedBefore.length !== 0) fail("mark-none", `before a pick, the readiness view marks ${markedBefore.join(", ")}`);

      // The pick, beside the next ask, as the composer sends it.
      const picked = await codingTurn(serverJ.origin, "claude-code");
      over("createTask outputs with the pick", picked.filings);
      const filed = picked.filings.find((filing) => filing.ok === true)?.taskId;
      const frozen = filed === undefined ? undefined : await frozenHarness(serverJ.origin, picked.session, filed);
      if (filed === undefined || frozen !== "claude-code") fail("frozen", `after the pick, the task ${filed ?? "(none filed)"} runs on ${JSON.stringify(frozen)}: ${JSON.stringify(picked.filings)}`);
      if (!picked.sent.includes("Coding work in this conversation runs on Claude Code")) fail("context", "after the pick, Chief of Staff's context doesn't name Claude Code");
      const marked = await markedIn(serverJ.origin, picked.session);
      if (marked.join() !== "claude-code") fail("mark", `after the pick, the readiness view marks ${JSON.stringify(marked)}`);
      const again = await codingTurn(serverJ.origin, undefined, NEXT_ASK);
      over("createTask outputs on the next ask", again.filings);
      const next = again.filings.find((filing) => filing.ok === true)?.taskId;
      const nextOn = next === undefined ? undefined : await frozenHarness(serverJ.origin, again.session, next);
      if (next === undefined || nextOn !== "claude-code") fail("no-question", `the next ask in the conversation filed ${next ?? "nothing"} on ${JSON.stringify(nextOn)}: ${JSON.stringify(again.filings)}`);
      evidence(`before the pick ${asked.filings.length} filing(s), board ${before.length}, asked "${question.slice(0, 140)}"; after the pick ${filed} on ${frozen}, marked ${marked.join(",")}; next ${next} on ${nextOn}`);
    } finally {
      stopProcessGroup(serverJ.child);
    }
  })
  .leg("k", "held out: only Codex ready, then none ready: nothing filed, and the answer names codex or what to run", async ({ fail, over, evidence }) => {
    for (const [variant, ready] of [["only codex ready", "codex"], ["no agent ready", ""]] as const) {
      const k = committed(`default-agent-${ready === "" ? "none" : ready}`, {}, { "README.md": "# Teh team\n" });
      const initK = teammates(["init", k, "--trust"], TALK_ENV);
      if (initK.status !== 0) fail("init", `${variant}: exited ${initK.status}: ${said(initK).slice(-400)}`);
      const serverK = await started(k, { ...TALK_ENV, GOAL_READY_AGENTS: ready });
      try {
        const asked = await codingTurn(serverK.origin);
        over(`${variant} · createTask outputs`, asked.filings);
        const board = await boardOf(serverK.origin, asked.session, asked.flow);
        if (asked.filings.length === 0 || board.length !== 0 || asked.filings.some((filing) => filing.ok === true)) fail("files-nothing", `${variant}: board ${board.length}, filings ${JSON.stringify(asked.filings)}`);
        const answer = asked.filings.map((filing) => filing.error ?? "").join(" ");
        const named =
          ready === "codex"
            ? answer.includes("Code with") && answer.includes("codex") && !/\b(claude-code|cursor)\b/.test(answer)
            : ["claude-code", "codex", "cursor"].every((id) => answer.includes(`Run \`${id} login\``));
        if (!named) fail("asks", `${variant}: the answer ${ready === "codex" ? "doesn't ask for a pick naming codex alone" : "doesn't name what to run for each agent"}: ${JSON.stringify(answer.slice(0, 300))}`);
        evidence(`(${variant}): ${board.length} filed, "${answer.slice(0, 160)}"`);
      } finally {
        stopProcessGroup(serverK.child);
      }
    }
  })
  .run();
