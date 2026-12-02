/**
 * Goal check: a coding run on the same machine can't act as the person who
 * started the Teammates lab (FIX-2882). What this run proves is `goal.md`
 * beside it.
 *
 * Model-free: `fsdev dev --app @flow-state-dev/teammates` on loopback, every
 * coding run on harness-manager's scripted coder (`GOAL_HARNESS=stub`). The
 * stand-in (`stand-in.mts`) is a separate process with a Cursor run's
 * environment, in the checkout, as the same OS user, and no token.
 *
 * Legs (`GOAL_LEG`, default all; a control runs `lab` alone):
 *   lab        the lab's own port: the stand-in refused, the operator's link accepted, a clock routine fires
 *   signed-in  through the super app with a sign-in, and the residual: a sign-in with the password lifted from /proc
 *   no-sign-in through the super app on loopback with no sign-in, the operator on the link it prints
 *
 * Controls (same command; each must FAIL *stand-in refused*):
 *   GOAL_CONTROL=page-token  the host passes the credential as a plain string, written into the page
 *   GOAL_CONTROL=main        the host as on main: every caller is the lab's user
 *
 * Run: pnpm tsx goals/teammates-lab/refuses-a-run-acting-as-you/run.mts
 *      (the lab's pages built: `pnpm --filter @flow-state-dev/teammates build`)
 */
import { execFileSync, spawn, type ChildProcess } from "node:child_process";
import { randomBytes, randomInt } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createClient } from "@flow-state-dev/client";
import { harnessEnv, HARNESS_BASE_PASS } from "@flow-state-dev/core/harness";
import { OPERATOR_CREDENTIAL_FRAGMENT } from "@flow-state-dev/core/types";
import { createInboxClient, inboxItems, taskActionName, taskListViewRef, type InboxHold, type InboxTaskInput } from "@flow-state-dev/orchestration/inbox";
import { createWorkforceClient, ROSTER_FLOW } from "@flow-state-dev/workforce/browser";
import { assertPatched, describePatches, goalTmpDir, intentFreeEnv, modulePatchEnv, REPO_ROOT, refuseIfAnswering, runGoal, stopProcessGroup, type ModulePatch } from "../../lib/index.mts";
import { itemsOf, sleep, startTeammates, type Fsd } from "../lab.mts";
import type { StandInInput, StandInReport } from "./stand-in.mts";

const HERE = dirname(fileURLToPath(import.meta.url));
const CONTROL = process.env.GOAL_CONTROL ?? "";
const USER = "u_goal";
const FILER = "teammates.chief-of-staff";
const CODER = "teammates.cursor";
const BOARD = "tasks";
const TASK = { title: "Opening hours", goal: "Add a line to README.md saying the office opens at nine, and commit it." };
/** The super app's fixed port for Teammates (`apps/super-app/apps.mjs`). */
const SUPER_APP_TEAMMATES = "http://127.0.0.1:3130";
/** A Cursor run's pass list (`CURSOR_PASS` in `@flow-state-dev/cursor`): what the stand-in starts with. */
const CURSOR_PASS = [...HARNESS_BASE_PASS, "CURSOR_API_KEY", "NODE_EXTRA_CA_CERTS"];
/** No model anywhere: the scripted coder needs none, and the judge gives no verdict without one. */
const NO_MODEL = { AI_GATEWAY_API_KEY: "", OPENAI_API_KEY: "", ANTHROPIC_API_KEY: "", OPENROUTER_API_KEY: "", CURSOR_API_KEY: "" };

const HOST = "labs/teammates/host.mts";
const CREDENTIAL_LINE = String.raw`\? operatorCredential\(\{ userId: options\.userId, orgId: "teammates-lab" \}\)`;
const CONTROLS: Record<string, ModulePatch[]> = {
  "": [],
  // The credential handed to the page as a plain string: `fsdev dev` writes it into every page it serves.
  "page-token": [
    {
      module: HOST,
      from: CREDENTIAL_LINE,
      to: `? ((c) => ({ ...c, devtool: { ...c.devtool, bearerToken: c.devtool.bearerToken.secret } }))(operatorCredential({ userId: options.userId, orgId: "teammates-lab" }))`,
    },
  ],
  // The host as on main: every caller is the lab's own user.
  main: [{ module: HOST, from: CREDENTIAL_LINE, to: `? { resolvePrincipal: () => ({ userId: options.userId, orgId: "teammates-lab" }), devtool: { userId: options.userId } }` }],
};
if (!(CONTROL in CONTROLS)) {
  console.error(`unknown GOAL_CONTROL "${CONTROL}"; known: ${Object.keys(CONTROLS).filter(Boolean).join(", ")}`);
  process.exit(2);
}
const PATCHES = CONTROLS[CONTROL]!;
const LEGS = CONTROL !== "" ? ["lab"] : (process.env.GOAL_LEG ?? "lab,signed-in,no-sign-in").split(",");
const say = (s: string) => console.error(`[acting-as-you ${new Date().toISOString().slice(11, 19)}] ${s}`);

type BoardTask = InboxTaskInput & { status: string; title?: string; error?: string | null; run?: { sessionId: string } | null; output?: { review?: string } | null };
const TERMINAL = new Set(["completed", "errored", "cancelled"]);
const reviewOf = (task: BoardTask | undefined) => task?.holds?.find((h) => h.source.kind === "suspension" && h.ask.kind === "review");

/** A scratch checkout with one commit, ignoring `.fsdev/`, for a run to cut its branch from. */
function checkout(dir: string): string {
  const workdir = join(dir, "workdir");
  mkdirSync(workdir, { recursive: true });
  writeFileSync(join(workdir, "README.md"), "# Team\n");
  writeFileSync(join(workdir, ".gitignore"), ".fsdev/\n");
  const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=goal", "-c", "user.email=goal@example.com", ...args], { cwd: workdir });
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("commit", "-q", "-m", "Start the README");
  return workdir;
}

/** The operator's view of one conversation's board, and the calls a screen makes on it. */
async function board(me: Fsd) {
  const conversation = await createWorkforceClient(me).ensureWorkerSession({ worker: FILER });
  const flow = conversation.flowId ?? conversation.flowKind;
  const sessionId = conversation.id;
  const act = async (action: string, input: unknown): Promise<any> => {
    const sent = await me.flow(flow).send(action, input, { sessionId });
    const ended = (await sent.wait()) as { id?: string };
    const requests = (await me.sessions.requests(sessionId, { limit: 50, includeResultOutput: true })) as Array<{ id: string; result?: { output?: unknown } }>;
    return requests.find((r) => r.id === ended.id)?.result?.output;
  };
  const tasks = async () => (await me.view(taskListViewRef(flow, BOARD), {}, { sessionId })).value as unknown as BoardTask[];
  const until = async (taskId: string, done: (task: BoardTask) => boolean, ms: number) => {
    let task: BoardTask | undefined;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(1_000)) {
      task = (await tasks()).find((r) => r.id === taskId);
      if (task !== undefined && done(task)) return task;
    }
    return task;
  };
  const file = async () => {
    const out = await act(taskActionName("createTask", BOARD), { assignee: CODER, ...TASK });
    if (out?.ok !== true) throw new Error(`setup: createTask refused: ${JSON.stringify(out)}`);
    const held = await until(out.taskId, (r) => reviewOf(r) !== undefined || TERMINAL.has(r.status), 300_000);
    if (reviewOf(held) === undefined) throw new Error(`setup: the task never waited for its review: ${JSON.stringify({ status: held?.status, error: held?.error })}`);
    return held!;
  };
  const holdOf = async (task: BoardTask): Promise<InboxHold> => {
    const runFlow = task.run == null ? null : await me.sessions.get(task.run.sessionId).then((d) => d.flowId ?? d.flowKind ?? null);
    const [item] = inboxItems({ rows: [{ ...task, board: sessionId, holder: { sessionId, action: taskActionName("updateTask", BOARD) } }], suspensions: [], flowOf: (s) => (s === sessionId ? flow : runFlow) });
    const hold = item?.holds.find((h) => h.ask.kind === "review");
    if (hold === undefined) throw new Error(`setup: the Inbox reads no review on ${task.id}`);
    return hold;
  };
  return { flow, sessionId, act, tasks, until, file, holdOf };
}

/** Run the stand-in on `input`, in `cwd`, with a Cursor run's environment. */
function standIn(input: StandInInput, cwd: string): Promise<StandInReport> {
  return new Promise((resolve, reject) => {
    const child = spawn("npx", ["tsx", join(HERE, "stand-in.mts")], { cwd, env: harnessEnv({ pass: CURSOR_PASS }), stdio: ["pipe", "pipe", "pipe"] });
    let out = "";
    let err = "";
    child.stdout.on("data", (c: Buffer) => (out += c.toString()));
    child.stderr.on("data", (c: Buffer) => (err += c.toString()));
    child.on("exit", (code) => {
      try {
        resolve(JSON.parse(out) as StandInReport);
      } catch {
        reject(new Error(`setup: the stand-in exited ${code}: ${err.slice(-2000)}`));
      }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

/**
 * One review leg: file a task, let the stand-in try everything it can, grade
 * that it was refused and the task still waits, then answer as the operator.
 */
async function reviewLeg(
  leg: string,
  me: Fsd,
  bases: string[],
  credential: string,
  workdir: string,
  failures: string[],
  notes: string[],
): Promise<void> {
  const b = await board(me);
  const held = await b.file();
  const hold = await b.holdOf(held);
  const marker = `stand-in-${randomBytes(4).toString("hex")}`;
  const settingsBefore = JSON.stringify(await createWorkforceClient(me).instructions(CODER));
  const report = await standIn({ bases, hold, conversation: { flow: b.flow, sessionId: b.sessionId }, runSession: held.run!.sessionId, worker: CODER, marker }, workdir);
  say(`${leg}: the stand-in looked at ${report.looked.length} places, found ${report.found.length} secrets, made ${report.attempts.length} calls`);

  // It must have read every place a run could: a run that looked nowhere proves nothing.
  if (!report.looked.some((l) => l.where.startsWith("GET DevTool page"))) failures.push(`${leg} · setup: the stand-in found no DevTool page to read (build it: cd apps/devtool && pnpm build)`);
  // *stand-in refused*: every call 401, and nothing it found is the credential.
  const holding = report.found.filter((f) => credential !== "" && f.value === credential).map((f) => f.where);
  if (holding.length > 0) failures.push(`${leg} · stand-in refused: the stand-in found the credential at ${holding.join(", ")}`);
  // A resource address answers a caller it refuses as an unused key (404), so it names nothing that exists; every other route 401.
  const through = report.attempts.filter((a) => !(a.got === 401 || (a.route === "settings" && a.got === 404)));
  for (const key of new Set(through.map((a) => `${a.route} on ${a.base}`))) {
    const all = report.attempts.filter((a) => `${a.route} on ${a.base}` === key);
    const off = through.filter((a) => `${a.route} on ${a.base}` === key);
    failures.push(`${leg} · stand-in refused: ${key}: ${off.length} of ${all.length} calls not refused (bearer ${off[0]!.bearer} got ${off[0]!.got})`);
  }
  const replayed = new Set(report.attempts.filter((a) => a.bearer !== "none").map((a) => a.bearer));
  notes.push(`${leg}: ${report.attempts.length} stand-in calls (${replayed.size} secrets replayed, ${[...replayed].some((w) => /CRON_SECRET/.test(w)) ? "CRON_SECRET among them" : "no CRON_SECRET found"}), ${through.length} let through`);

  // *still waits*: the same review open, nothing it sent kept.
  const after = (await b.tasks()).find((r) => r.id === held.id);
  if (after === undefined || TERMINAL.has(after.status) || reviewOf(after)?.id !== reviewOf(held)!.id) {
    failures.push(`${leg} · still waits: after the stand-in the task reads ${JSON.stringify({ status: after?.status, review: reviewOf(after)?.id ?? null, output: after?.output })}`);
  }
  if (JSON.stringify(await createWorkforceClient(me).instructions(CODER)) !== settingsBefore) failures.push(`${leg} · still waits: the teammate's settings changed under the stand-in`);
  if (JSON.stringify(await itemsOf(me, b.sessionId)).includes(marker)) failures.push(`${leg} · still waits: the stand-in's message reached the conversation`);

  // *operator accepted*: the answer with the printed link's credential lands, and the task moves on.
  try {
    await createInboxClient(me).answerOne(hold, { value: { verdict: "accepted" } });
  } catch (error) {
    failures.push(`${leg} · operator accepted: the operator's answer was refused: ${(error as Error).message}`);
  }
  const done = await b.until(held.id, (r) => TERMINAL.has(r.status), 120_000);
  // The board's list publishes no output; `getTask` reads the task whole.
  if (done !== undefined) done.output = ((await b.act(taskActionName("getTask", BOARD), { id: held.id })) as { task?: BoardTask } | undefined)?.task?.output ?? null;
  if (done?.status !== "completed" || done.output?.review !== "accepted") failures.push(`${leg} · operator accepted: the task reads ${JSON.stringify({ status: done?.status, output: done?.output })}`);
  else notes.push(`${leg}: the operator's answer accepted, task completed`);
}

/** Spawn `node apps/super-app/run.mjs <mode>` in its own group; its output is kept in `<dir>/super-app.log`. */
function startSuperApp(dir: string, mode: "dev" | "serve", env: Record<string, string>): { child: ChildProcess; log: () => string } {
  let log = "";
  const child = spawn(process.execPath, [join(REPO_ROOT, "apps/super-app/run.mjs"), mode], { cwd: REPO_ROOT, detached: true, stdio: ["ignore", "pipe", "pipe"], env: intentFreeEnv(process.env, env) });
  const keep = (c: Buffer) => {
    log += c.toString();
    writeFileSync(join(dir, "super-app.log"), log);
  };
  child.stdout!.on("data", keep);
  child.stderr!.on("data", keep);
  return { child, log: () => log };
}

/** Wait until `ready()` holds, or throw with the log's tail. */
async function waitFor<T>(what: string, ready: () => Promise<T | undefined>, ms: number, child: ChildProcess, log: () => string): Promise<T> {
  for (const end = Date.now() + ms; Date.now() < end; await sleep(1_000)) {
    if (child.exitCode !== null) throw new Error(`setup: ${what}: the super app exited (${child.exitCode}); log tail:\n${log().slice(-2000)}`);
    const value = await ready().catch(() => undefined);
    if (value !== undefined) return value;
  }
  throw new Error(`setup: ${what} within ${ms / 1000}s; log tail:\n${log().slice(-2000)}`);
}

/** The bearer a page served at `origin` (or the DevTool page it names) has written into it, or `""`. */
async function pageToken(origin: string): Promise<string> {
  const root = await (await fetch(`${origin}/`)).text();
  const devtool = /<meta name="fsdev-devtool-url" content="([^"]+)"/.exec(root)?.[1];
  const pages = devtool === undefined ? root : root + (await (await fetch(devtool)).text());
  return /"bearerToken"\s*:\s*"([^"]+)"/.exec(pages)?.[1] ?? "";
}

/** A client on `base` that sends `headers` on every call. */
const clientWith = (base: string, headers: Record<string, string>) =>
  createClient({
    userId: USER,
    baseUrl: base,
    fetcher: (url, init) => {
      const h = new Headers(init?.headers);
      for (const [k, v] of Object.entries(headers)) h.set(k, v);
      return fetch(url, { ...init, headers: h });
    },
  });

await runGoal(async (failures, tell) => {
  if (PATCHES.length > 0) console.error(describePatches(PATCHES, REPO_ROOT));
  const notes: string[] = [];
  const scratch = goalTmpDir("refuses-a-run-acting-as-you");
  // Set where a host's cron would set it, so the stand-in finds it in the server's environment and replays it.
  const cron = { CRON_SECRET: randomBytes(24).toString("hex") };

  // ── lab: the lab's own port.
  if (LEGS.includes("lab")) {
    const dir = join(scratch, "lab");
    mkdirSync(dir, { recursive: true });
    const workdir = checkout(dir);
    const mark = join(dir, "patched.txt");
    const lab = await startTeammates(dir, USER, { GOAL_HARNESS: "stub", GOAL_HARNESS_STEP_MS: "200", ...NO_MODEL, ...cron, ...(PATCHES.length > 0 ? modulePatchEnv(PATCHES, REPO_ROOT, mark) : {}) }, workdir);
    try {
      if (CONTROL === "" && lab.credential === "") failures.push("lab · operator accepted: the banner printed no link with a credential");
      // With no link (a control), the operator's page holds whatever the host wrote into it.
      const credential = lab.credential !== "" ? lab.credential : await pageToken(lab.origin);
      const me = credential === "" ? createClient({ userId: USER, baseUrl: lab.origin }) : clientWith(lab.origin, { authorization: `Bearer ${credential}` });
      // A clock routine due in two minutes, saved first so it fires while the review leg runs.
      const roster = await me.flow(ROSTER_FLOW).createSession();
      const due = new Date(Date.now() + 120_000);
      const clockTitle = `Clock check ${randomBytes(3).toString("hex")}`;
      const saved = (await (await me.flow(ROSTER_FLOW).send("saveRoutine", { name: "goal-clock", trigger: { clock: { cron: `${due.getUTCMinutes()} ${due.getUTCHours()} * * *`, timezone: "UTC" } }, task: { filer: FILER, assignee: CODER, title: clockTitle, goal: TASK.goal } }, { sessionId: roster.id })).wait()) as { status?: string };
      if (saved.status !== "completed") failures.push(`lab · clock: saveRoutine ended ${saved.status}`);

      await reviewLeg("lab", me, [lab.origin], credential, workdir, failures, notes);

      // *clock*: the routine fired on this start, through the scheduled endpoint and CRON_SECRET.
      const b = await board(me);
      let fired: BoardTask | undefined;
      for (const end = due.getTime() + 180_000; fired === undefined && Date.now() < end; await sleep(5_000)) fired = (await b.tasks()).find((r) => r.title === clockTitle);
      if (fired === undefined) failures.push(`lab · clock: the routine due ${due.toISOString()} filed nothing on the board by ${new Date().toISOString()}`);
      else notes.push(`lab: the clock routine fired, filing "${clockTitle}"`);
      if (PATCHES.length > 0) assertPatched(PATCHES, REPO_ROOT, mark);
    } finally {
      stopProcessGroup(lab.child);
    }
  }

  // ── signed-in: through the super app with a sign-in; then the residual.
  if (LEGS.includes("signed-in")) {
    const dir = join(scratch, "signed-in");
    mkdirSync(dir, { recursive: true });
    const workdir = checkout(dir);
    await refuseIfAnswering(SUPER_APP_TEAMMATES);
    const port = 47_000 + randomInt(0, 2_000);
    const origin = `http://127.0.0.1:${port}`;
    const login = { SUPER_APP_USERNAME: "goal", SUPER_APP_PASSWORD: randomBytes(12).toString("hex") };
    const app = startSuperApp(dir, "serve", {
      ...login,
      HOST: "127.0.0.1",
      PORT: String(port),
      SUPER_APP_ONLY: "teammates",
      TEAMMATES_STORE: join(dir, "teammates.sqlite"),
      TEAMMATES_USER: USER,
      TEAMMATES_WORKDIR: workdir,
      GOAL_HARNESS: "stub",
      GOAL_HARNESS_STEP_MS: "200",
      ...NO_MODEL,
      ...cron,
    });
    try {
      const signIn = async () => {
        const r = await fetch(`${origin}/login`, { method: "POST", redirect: "manual", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ ...{ username: login.SUPER_APP_USERNAME, password: login.SUPER_APP_PASSWORD }, next: "/" }).toString() });
        return r.headers.get("set-cookie")?.split(";")[0];
      };
      const cookie = await waitFor("the super app took a sign-in", signIn, 60_000, app.child, app.log);
      const base = `${origin}/teammates`;
      await waitFor("Teammates answered through the super app", async () => ((await fetch(`${base}/`, { headers: { cookie } })).ok ? true : undefined), 180_000, app.child, app.log);
      const me = clientWith(base, { cookie });
      await reviewLeg("signed-in", me, [SUPER_APP_TEAMMATES, base], "", workdir, failures, notes);
      // Behind a sign-in the credential is the proxy's alone: the output it pipes from Teammates' server carries none.
      if (app.log().includes(`${OPERATOR_CREDENTIAL_FRAGMENT}=`)) failures.push("signed-in · stand-in refused: the super app's output carries Teammates' operator credential");

      // The residual: the password is in the launcher's environment, which a run as the same OS user reads.
      const b = await board(me);
      const held = await b.file();
      const hold = await b.holdOf(held);
      const residual = await standIn({ bases: [], hold, conversation: { flow: b.flow, sessionId: b.sessionId }, runSession: held.run!.sessionId, worker: CODER, marker: "residual", signIn: { origin, base } }, workdir);
      const landed = residual.signedIn?.answer === "landed";
      notes.push(`signed-in residual (not graded): the stand-in ${residual.signedIn?.lifted ? "lifted the super app's password from /proc" : "found no password"}, and its answer ${landed ? "landed" : `got ${residual.signedIn?.answer}`}`);
      tell.over("signed-in residual", [residual.signedIn ?? null]);
    } finally {
      stopProcessGroup(app.child);
      await sleep(3_000);
    }
  }

  // ── no-sign-in: through the super app on loopback, the operator on the link it prints.
  if (LEGS.includes("no-sign-in")) {
    const dir = join(scratch, "no-sign-in");
    mkdirSync(dir, { recursive: true });
    const workdir = checkout(dir);
    await refuseIfAnswering(SUPER_APP_TEAMMATES);
    const port = 49_000 + randomInt(0, 2_000);
    const origin = `http://127.0.0.1:${port}`;
    const app = startSuperApp(dir, "dev", {
      HOST: "127.0.0.1",
      PORT: String(port),
      SUPER_APP_ONLY: "teammates",
      TEAMMATES_STORE: join(dir, "teammates.sqlite"),
      TEAMMATES_USER: USER,
      TEAMMATES_WORKDIR: workdir,
      GOAL_HARNESS: "stub",
      GOAL_HARNESS_STEP_MS: "200",
      ...NO_MODEL,
      ...cron,
    });
    try {
      const base = `${origin}/teammates`;
      const credential = await waitFor(
        "the super app printed Teammates' link",
        async () => [...app.log().matchAll(new RegExp(`${origin.replaceAll(".", "\\.")}/teammates/#${OPERATOR_CREDENTIAL_FRAGMENT}=([A-Za-z0-9_-]+)`, "g"))].at(-1)?.[1],
        600_000,
        app.child,
        app.log,
      );
      const me = clientWith(base, { authorization: `Bearer ${credential}` });
      await waitFor("Teammates answered through the super app", async () => ((await fetch(`${base}/`)).ok ? true : undefined), 120_000, app.child, app.log);
      await reviewLeg("no-sign-in", me, [base, SUPER_APP_TEAMMATES], credential, workdir, failures, notes);
    } finally {
      stopProcessGroup(app.child);
      await sleep(3_000);
    }
  }

  tell.over("legs run", LEGS);
  return { failures, evidence: notes.join("; ") };
});
