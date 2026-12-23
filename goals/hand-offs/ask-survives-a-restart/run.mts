/**
 * Goal check: a worker asks a colleague and carries on the same turn with the
 * colleague's real answer; a server restart during the wait loses nothing, and
 * the colleague's work is filed once (FIX-1816). See goal.md.
 *
 * Shift Manager's DevTeam install, served by its own command over a fresh
 * SQLite store. Alice hires two workers on `agent`, both on the real model:
 * the colleague, who alone knows a word picked at run time, and the asker,
 * whose delegate the colleague is. She asks the asker for the word. While the
 * asker's request reads `suspended`, the server is killed with SIGKILL, then
 * started again on the same store. After that the only thing Alice does is
 * look at the asker's task list now and then, as a person would.
 *
 * Every grade reads the store file the run wrote, read-only.
 *
 * Built on the goal DSL. The attempts run inside one leg; only the last
 * attempt's findings become its tags (`a:completed`, `b:once`, …), so a retried
 * attempt's red never sticks.
 *
 * Run:      pnpm tsx goals/hand-offs/ask-survives-a-restart/run.mts
 * Controls: GOAL_CONTROL=no-waker
 * Wording:  GOAL_ASK=recorded (ask to file the task first, then wait on it by id, in so many words)
 * Attempts: GOAL_ATTEMPTS=<n> fresh stores, until it first passes (default 3; 1 under a control)
 */
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { REPO_ROOT, RUN_STAMP, goalModel, keysServing, loadFixture } from "../../lib/index.mts";
import { type ModulePatch } from "../../lib/module-patch.mts";
import { goal } from "../../lib/goal.mts";
import { buildShiftManagerPages, startShiftManager, type ServedShiftManager } from "../../lib/shift-manager.mts";
import { loadShipped, type Person } from "../../coordinators/files-tasks-down-the-owners-chain/devteam.mts";
import { items, requests, taskRows, textOf, type StoredTask } from "../../coordinators/files-tasks-down-the-owners-chain/store.mts";
import { sleep } from "../../lib/time.mts";

let say: (line: string) => void = (line) => console.error(line);
const show = (value: unknown) => JSON.stringify(value)?.slice(0, 400);
const word = () => `${["heron", "copper", "lantern", "saffron", "willow", "glacier"][randomBytes(1)[0]! % 6]}${randomBytes(3).toString("hex")}`;

// ---- controls -------------------------------------------------------------------

/**
 * How the asker waited: on a task it filed with `createTask`, through
 * `getTask({ id, wait: true })` (FIX-2082), the one way to wait. `none` when it
 * never did. (`recorded` named the second way `dispatchTask({ wait })` had,
 * which is gone.)
 */
type WaitPath = "new" | "recorded" | "none";

/** One attempt's grade, and the path the asker took. */
interface Graded {
  failures: string[];
  notes: string[];
  path: WaitPath;
}

const WAIT = "packages/orchestration/src/tasks/helpers/wait-on-task.ts";

// FIX-2082 retired `no-run-once`: it removed the `runOnce` that kept the wait's
// own filing, and the wait no longer files. `createTask` files in a tool call
// of its own, which the replay after the resume reads back from the log.
/** `no-waker`: nothing resumes a waiting turn: the board's touch finds no owed resume, whatever the rows say. */
const NO_WAKER: ModulePatch[] = [
  {
    module: WAIT,
    from: String.raw`const owed = collection\.list\(\{ resumeOwed: true \}\);`,
    to: "const owed = collection.list({ resumeOwed: true }).slice(0, 0);",
  },
];

// GOAL_ASK=recorded asks in words that name the recorded-task path, so that
// path, which the model takes only some of the time, can be run on purpose.
const askName = process.env.GOAL_ASK ?? "";
if (askName !== "" && askName !== "recorded") {
  console.error(`unknown GOAL_ASK "${askName}"; known: recorded`);
  process.exit(2);
}
const ASK_RECORDED = askName === "recorded";

// ---- the clients ----------------------------------------------------------------

type Shipped = Awaited<ReturnType<typeof loadShipped>>;

function connect(shipped: Shipped, origin: string, person: Person) {
  const fetcher: typeof fetch = (input, init) => {
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${person.bearer}`);
    return fetch(input, { ...init, headers });
  };
  const transport = { baseUrl: origin, fetcher };
  // One client per person: their user, their credential.
  const client = shipped.createClient({ userId: person.userId, ...transport });
  return {
    sessions: client.sessions,
    flow: (flowKind: string) => client.flow(flowKind),
  };
}

/** Send an action and wait until it stops running; `suspended` counts as stopped. */
async function act(who: ReturnType<typeof connect>, flowKind: string, sessionId: string, action: string, input: unknown, timeoutMs = 120_000) {
  const client = who.flow(flowKind);
  const requestId = (await client.send(action, input, { sessionId })).id;
  for (const until = Date.now() + timeoutMs; Date.now() < until; await sleep(300)) {
    const status = (await client.request(requestId).status().catch(() => undefined))?.status;
    if (status !== undefined && !["pending", "queued", "in_progress", "running"].includes(status)) return { requestId, status };
  }
  return { requestId, status: "timed-out" };
}

/** SIGKILL a process and everything under it: the command's `tsx` wrapper and the server it runs. */
function killTree(pid: number): number[] {
  const table = execFileSync("ps", ["-eo", "pid=,ppid="], { encoding: "utf8" })
    .trim()
    .split("\n")
    .map((line) => line.trim().split(/\s+/).map(Number) as [number, number]);
  const tree = [pid];
  for (let i = 0; i < tree.length; i += 1) for (const [child, parent] of table) if (parent === tree[i]) tree.push(child);
  for (const p of tree) {
    try {
      process.kill(p, "SIGKILL");
    } catch {
      // already gone
    }
  }
  return tree;
}

// ---- one attempt ----------------------------------------------------------------

interface Observed {
  asker: string;
  colleague: string;
  word: string;
  conv: string;
  asked: string;
  suspendedAtKill: boolean;
  statusAtKill: string | undefined;
  killedAfterMs: number;
}

async function attempt(o: {
  serve: (label: string) => Promise<ServedShiftManager>;
  store: string;
  shipped: Shipped;
  alice: Person;
  model: string;
  label: string;
}): Promise<Observed> {
  const fixture = loadFixture<{ asker: string; colleague: string; ask: string; askRecorded: string }>(import.meta.url, "ask.json");
  const asker = `lead-${word()}`;
  const colleague = `keeper-${word()}`;
  const secret = word();

  let served = await o.serve(`${o.label}-before`);
  let alice = connect(o.shipped, served.origin, o.alice);
  const roster =
    (await alice.sessions.list({ flowKind: "workforce-roster", userId: o.alice.userId }))[0]?.id ??
    (await alice.flow("workforce-roster").createSession()).id;
  for (const [id, instructions] of [
    [colleague, fixture.colleague.replaceAll("{word}", secret)],
    [asker, fixture.asker],
  ] as const) {
    const hired = await act(alice, "workforce-roster", roster, "hire", { id, flow: "agent", description: "Release team.", instructions, settings: { model: o.model } });
    if (hired.status !== "completed") throw new Error(`hiring ${id} ended ${hired.status}`);
  }
  const conv = (await alice.flow("agent").createSession({ state: { workerId: asker } })).id;
  const added = await act(alice, "agent", conv, "addDelegate", { worker: colleague });
  if (added.status !== "completed") throw new Error(`addDelegate ended ${added.status}`);

  // The ask. Kill the server the moment the asker's request reads suspended.
  const ask = (ASK_RECORDED ? fixture.askRecorded : fixture.ask).replaceAll("{colleague}", colleague);
  say(`${o.label}: "${ask}" (the word is ${secret})`);
  const client = alice.flow("agent");
  const asked = (await client.send("respond", { message: ask }, { sessionId: conv })).id;
  const sentAt = Date.now();
  let killedAfterMs = -1;
  for (const until = Date.now() + 180_000; Date.now() < until; await sleep(40)) {
    const status = requests(o.store).find((r) => r.id === asked)?.status;
    if (status === "suspended") {
      const killed = killTree(served.child.pid!);
      killedAfterMs = Date.now() - sentAt;
      say(`${o.label}: the asker's request read suspended; SIGKILL to ${killed.join(", ")}`);
      break;
    }
    if (status !== undefined && !["pending", "queued", "in_progress", "running"].includes(status)) break;
  }
  if (killedAfterMs < 0) killTree(served.child.pid!);
  await served.exited;
  // What the store says now is what the dead server left.
  const statusAtKill = requests(o.store).find((r) => r.id === asked)?.status;

  // Start again on the same store. From here Alice only looks at the task list.
  served = await o.serve(`${o.label}-after`);
  alice = connect(o.shipped, served.origin, o.alice);
  try {
    let quietSince: number | undefined;
    for (const until = Date.now() + 300_000; Date.now() < until; await sleep(5_000)) {
      await act(alice, "agent", conv, "listTasks_tasks", {}, 30_000).catch(() => undefined);
      if (requests(o.store).find((r) => r.id === asked)?.status === "completed") break;
      const ended = taskRows(o.store, o.alice.userId, LAB_ORG).filter((t) => ["done", "failed", "cancelled"].includes(t.status));
      if (ended.length > 0) quietSince ??= Date.now();
      // The asked work ended a minute ago and the turn still hasn't: it won't.
      if (quietSince !== undefined && Date.now() - quietSince > 60_000) break;
    }
    await sleep(5_000);
  } finally {
    await served.stop();
  }
  return { asker, colleague, word: secret, conv, asked, suspendedAtKill: statusAtKill === "suspended", statusAtKill, killedAfterMs };
}

let LAB_ORG = "";

/**
 * How the asking request waited, read from its own tool calls (see {@link WaitPath}).
 * A prefix match: a board's task tools can carry its suffix (`getTask_<board>`).
 * A turn that waited both ways is `none`: no one path's assertion fits it.
 */
function waitPath(store: string, O: Observed): WaitPath {
  const calls = items(store, O.conv, "generator_step")
    .filter((step) => step.requestId === O.asked)
    .flatMap((step) => (step.toolCalls ?? []) as Array<{ toolName?: string; arguments?: Record<string, unknown> }>)
    .filter((call) => call.toolName?.startsWith("getTask") === true && call.arguments?.wait === true);
  return calls.length === 0 ? "none" : "new";
}

function grade(O: Observed, store: string, userId: string): Graded {
  const failures: string[] = [];
  const notes: string[] = [];
  const path = waitPath(store, O);
  if (!O.suspendedAtKill) failures.push(`kill:suspended — the server was not killed while the asker's request read suspended (it read ${O.statusAtKill})`);

  const all = requests(store);
  const askedRequest = all.find((r) => r.id === O.asked);
  if (askedRequest?.status !== "completed") failures.push(`a:completed — the asker's request ended ${askedRequest?.status}, not completed`);
  const turns = all.filter((r) => r.sessionId === O.conv && r.actionName === "respond");
  if (turns.length !== 1) failures.push(`a:same-turn — the asker's conversation ran ${turns.length} turns; the ask must resume its own, not start another`);
  const said = items(store, O.conv, "message")
    .filter((m) => m.requestId === O.asked && m.role === "assistant")
    .map(textOf)
    .join("\n");
  if (!said.toLowerCase().includes(O.word.toLowerCase())) failures.push(`a:word — the asking request's own output doesn't carry "${O.word}": ${show(said)}`);

  const rows = taskRows(store, userId, LAB_ORG).filter((t: StoredTask & { wait?: unknown }) => t.assignee === O.colleague);
  if (rows.length !== 1) failures.push(`one-row — ${rows.length} rows were filed for ${O.colleague}, not one: ${show(rows.map((t) => [t.id, t.status, t.attempts]))}`);
  const asked = rows.filter((t) => (t as { wait?: unknown }).wait != null);
  if (asked.length !== rows.length) failures.push(`one-row — a row for ${O.colleague} isn't marked asked`);
  const completedRuns = all.filter((r) => r.actionName === "work" && r.status === "completed" && rows.some((t) => t.run?.sessionId === r.sessionId));
  const completedRows = rows.filter((t) => t.status === "done");
  if (completedRows.length !== 1 || completedRuns.length !== 1) {
    failures.push(`b:once — ${O.colleague} completed ${completedRows.length} rows in ${completedRuns.length} runs, not one`);
  }
  notes.push(
    `waited on ${path === "none" ? "no one path (never with wait, or both ways)" : `a ${path} task`}; killed ${O.killedAfterMs} ms after the ask; asker ${askedRequest?.status}; ${turns.length} turn(s); rows ${show(rows.map((t) => [t.status, t.attempts]))}; ` +
      `completed runs ${completedRuns.length}; said: ${said.slice(0, 200).replace(/\n/g, " ")}`,
  );
  return { failures, notes, path };
}

// ---- the run ------------------------------------------------------------------------

await goal("hand-offs › an ask survives a restart", { model: goalModel(), issue: "FIX-1816" })
  // `a:word` goes red with it: the asking request never resumes to say the word.
  .control("no-waker", { patches: NO_WAKER, mustFail: ["a:completed"], alsoRed: ["a:word"] })
  .it("the asker carries on the same turn with the colleague's answer across a SIGKILL, and the work is filed once", async ({ scratch: SCRATCH, control, fail, evidence, say: log }) => {
    say = log;
    const model = goalModel();
    const keys = keysServing(model);
    if (!keys.some((k) => (process.env[k] ?? "") !== "")) {
      fail("blocked", `no key here serves ${model}; none of ${keys.join(", ")} is set`);
      return;
    }
    mkdirSync(join(SCRATCH, "stores"), { recursive: true });

    const profile = join(REPO_ROOT, "packages", "shift-manager", "teams", "devteam");
    const host = (await import(pathToFileURL(join(profile, "host.mts")).href)) as { LAB_USERS?: Record<string, { userId: string; bearer: string }>; LAB_ORG_ID?: string };
    const owner = host.LAB_USERS?.owner;
    if (owner === undefined || host.LAB_ORG_ID === undefined) throw new Error("setup: the DevTeam host exports no LAB_USERS owner or LAB_ORG_ID");
    LAB_ORG = host.LAB_ORG_ID;
    const alice: Person = { label: "Alice", ...owner };
    const shipped = await loadShipped(REPO_ROOT);
    say(`building Shift Manager's pages`);
    const pages = await buildShiftManagerPages(join(SCRATCH, "pages"));

    // Under a control an attempt is graded once the asker's request parked before the kill. One
    // that didn't (the keeper ended first, so the wait returned inline and nothing waited) grades
    // nothing, so it is tried again, up to 5 attempts.
    const attempts = Number(process.env.GOAL_ATTEMPTS ?? (control === "" ? 3 : 5));
    let result: Graded = { failures: ["setup — no attempt ran"], notes: [], path: "none" };
    for (let n = 1; n <= attempts; n += 1) {
      const label = `${control || "plain"}-${n}`;
      const storeDir = join(SCRATCH, "stores", `${RUN_STAMP}-${label}`);
      const store = join(storeDir, "devteam.sqlite");
      mkdirSync(storeDir, { recursive: true });
      // The control's patch reaches the server through the environment the goal DSL re-ran this file under.
      const serve = (name: string) =>
        startShiftManager({ scratch: SCRATCH, label: name, config: join(profile, "fsdev.config.mts"), pages, env: { DEVTEAM_STORE: store }, timeoutMs: 180_000 });
      try {
        const observed = await attempt({ serve, store, shipped, alice, model, label });
        result = grade(observed, store, alice.userId);
      } catch (error) {
        result = { failures: [`setup — ${error instanceof Error ? (error.stack ?? error.message).slice(0, 1500) : String(error)}`], notes: [], path: "none" };
      }
      for (const note of result.notes) say(`attempt ${n}: ${note}`);
      say(`attempt ${n} of ${attempts}: ${result.failures.length === 0 ? "PASS" : `FAIL (${[...new Set(result.failures.map((f) => f.split(" — ")[0]))].join(", ")})`}`);
      if (result.failures.length === 0) break;
      // A control stops early only on a graded attempt; an ungraded one (never parked) is retried.
      if (control !== "" && !result.failures.some((f) => f.startsWith("kill:suspended "))) break;
      // A model that never asked is the model's flakiness; a mechanism failure fails every attempt the same way.
    }

    // Only the last attempt is graded: its findings become the run's tags.
    for (const line of result.failures) {
      const [tag, ...detail] = line.split(" — ");
      fail(tag!, detail.join(" — "));
    }
    // A control reads the wait it removes: an asker that never waited one way leaves it ungraded.
    if (control !== "" && result.path === "none") {
      fail("ungraded", `the asker didn't wait one way (it never dispatched with wait, or waited both ways), so the control can't be graded`);
    }
    evidence(`DevTeam on ${model}, SQLite, the server killed with SIGKILL while the ask waited; ${result.notes.join("; ")}`);
  })
  .run();
