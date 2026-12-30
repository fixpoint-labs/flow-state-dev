/**
 * Goal check for FIX-2063. Legs, signal, and the control are in goal.md.
 * Real `fsdev` processes over a scratch SQLite file, graded from the CLI
 * output and the dev server's routes.
 *
 * Built on the goal DSL: legs a to e. Leg a records both stops under each trace setting (tagged by
 * the setting, `a:traces-off`, and `-input` for the input stop) and reads them held on a first
 * `fsdev dev`; leg b restarts `fsdev dev` on the same folders and answers them.
 *
 * Run: pnpm tsx goals/durable-by-default/a-local-stop-is-held-and-answered/run.mts
 */
import { freePort } from "../../lib/server.mts";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { REPO_ROOT, intentFreeEnv, startHost } from "../../lib/index.mts";
import { goal, type LegContext } from "../../lib/goal.mts";

const FLOWS = fileURLToPath(new URL("./fixtures/flows", import.meta.url));
const CONFIG_DEFAULT = fileURLToPath(new URL("./fixtures/config-default/fsdev.config.mts", import.meta.url));
const CONFIG_OFF = fileURLToPath(new URL("./fixtures/config-off/fsdev.config.mts", import.meta.url));
const TSX = join(REPO_ROOT, "node_modules", ".bin", "tsx");
const FSDEV = join(REPO_ROOT, "packages", "fsdev", "bin", "fsdev.ts");
const KIND = "durable-goal";
/** The DevTool's default user, which a no-config `fsdev run` must share. */
const LOCAL_USER = "devuser";

type Env = Record<string, string>;
interface RunOutcome {
  code: number;
  stdout: string;
  stderr: string;
  capture: any;
}

/** A scratch working directory: where `.flow-state/data/app` lands for both commands. */
function workDir(name: string): string {
  return mkdtempSync(join(tmpdir(), `fsd-goal-durable-${name}-`));
}

/** One `fsdev run`, as a person types it, from `cwd`. */
function fsdevRun(cwd: string, args: { action: string; input: unknown; session: string; config?: string }, env: Env): RunOutcome {
  const inputFile = join(cwd, `${args.session}.input.json`);
  const capture = join(cwd, `${args.session}.capture.json`);
  writeFileSync(inputFile, JSON.stringify(args.input));
  const where = args.config === undefined ? ["--flow-dir", FLOWS] : ["--config", args.config];
  const result = spawnSync(
    TSX,
    [FSDEV, "run", KIND, args.action, ...where, "--input-file", inputFile, "--session", args.session, "--capture", capture],
    { cwd, env: intentFreeEnv(process.env, env), encoding: "utf8", timeout: 120_000 },
  );
  return {
    code: result.status ?? 1,
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    capture: existsSync(capture) ? JSON.parse(readFileSync(capture, "utf8")) : undefined,
  };
}

interface Dev {
  origin: string;
  readyAt: number;
  stop(): Promise<void>;
}

/** Start `fsdev dev` in `cwd` and wait until it answers its health route. */
async function startDev(cwd: string, env: Env, config?: string): Promise<Dev> {
  const port = await freePort();
  const where = config === undefined ? ["--flow-dir", FLOWS] : ["--config", config];
  const host = await startHost({
    name: "fsdev dev",
    command: TSX,
    args: [FSDEV, "dev", ...where, "--no-open", "--port", String(port)],
    cwd,
    env: intentFreeEnv(process.env, env),
    port,
    ready: "/healthz",
    timeoutMs: 60_000,
  });
  return {
    origin: host.origin,
    readyAt: Date.now(),
    stop: async () => {
      host.stop();
      await Promise.race([host.exited, new Promise((r) => setTimeout(r, 10_000))]);
    },
  };
}

async function api(origin: string, path: string, init?: RequestInit): Promise<{ status: number; body: any }> {
  const response = await fetch(`${origin}/api/flows${path}`, {
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const text = await response.text();
  try {
    return { status: response.status, body: text.length === 0 ? null : JSON.parse(text) };
  } catch {
    return { status: response.status, body: text };
  }
}

async function requests(origin: string, session: string): Promise<Array<{ id: string; status: string }>> {
  const { body } = await api(origin, `/sessions/${session}/requests?userId=${LOCAL_USER}`);
  return Array.isArray(body?.requests) ? body.requests : [];
}

async function until<T>(read: () => Promise<T>, done: (value: T) => boolean, ms: number): Promise<T> {
  const deadline = Date.now() + ms;
  let value = await read();
  while (!done(value) && Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 200));
    value = await read();
  }
  return value;
}

function ndjson(stdout: string): Array<Record<string, any>> {
  return stdout
    .split("\n")
    .filter((line) => line.trim().startsWith("{"))
    .map((line) => JSON.parse(line) as Record<string, any>);
}

function lines(file: string): string[] {
  return existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l.length > 0) : [];
}

/** The stop a run printed, read from every surface it printed it on. */
function heldStop(tag: string, run: RunOutcome, fail: LegContext["fail"]): { requestId: string; suspensionId: string } | undefined {
  if (run.code !== 0) fail(tag, `fsdev run exited ${run.code}, not 0. stderr tail: ${run.stderr.slice(-400)}`);
  const last = ndjson(run.stdout).at(-1);
  const captured = run.capture?.result?.suspended;
  if (last?.type !== "suspended") fail(tag, `stdout's last event is ${JSON.stringify(last?.type)}, not "suspended"`);
  if (captured?.suspensionId === undefined) fail(tag, `--capture carries no suspended stop`);
  if (last?.suspensionId !== undefined && captured?.suspensionId !== last.suspensionId) {
    fail(tag, `stdout and --capture name different stops`);
  }
  const id = captured?.suspensionId ?? last?.suspensionId;
  if (id !== undefined && !run.stderr.includes(id)) fail(tag, `stderr does not print the stop's id`);
  if (!/fsdev dev/.test(run.stderr)) fail(tag, `stderr does not say to answer it in fsdev dev`);
  if (!/deadline fires only while a server runs on this store/.test(run.stderr)) {
    fail(tag, `stderr does not say the deadline fires only while a server runs`);
  }
  const requestId = captured?.requestId ?? last?.requestId;
  return requestId !== undefined && id !== undefined ? { requestId, suspensionId: id } : undefined;
}

/** One trace setting's two stops, recorded by leg a for leg b to answer. */
interface Pass {
  cwd: string;
  count: string;
  runEnv: Env;
  approvalSession: string;
  inputSession: string;
  approval: { requestId: string; suspensionId: string };
  input: { requestId: string; suspensionId: string };
}

const PASSES: Array<[string, Env]> = [
  ["traces-default", {}],
  ["traces-off", { FSDEV_TRACE_OBSERVABILITY: "0" }],
];

/** Leg a, under one trace setting: two runs, an approval and an input stop, each held by `fsdev run` and read held by `fsdev dev`. */
async function held(pass: string, env: Env, { fail, over }: LegContext): Promise<Pass | undefined> {
  const cwd = workDir(`ab-${pass}`);
  const count = join(cwd, "count.log");
  const runEnv = { ...env, GOAL_COUNT_FILE: count };
  const approvalSession = `goal_approval_${pass}_${Date.now()}`;
  const inputSession = `goal_input_${pass}_${Date.now()}`;
  const approval = heldStop(pass, fsdevRun(cwd, { action: "submit", input: { title: "release notes" }, session: approvalSession }, runEnv), fail);
  const input = heldStop(`${pass}-input`, fsdevRun(cwd, { action: "ask", input: { title: "changelog" }, session: inputSession }, runEnv), fail);
  if (approval === undefined || input === undefined) return undefined;
  const dev = await startDev(cwd, runEnv);
  try {
    const before = over(`${pass} · the approval run's requests, first start`, await requests(dev.origin, approvalSession));
    const found = before.find((r) => r.id === approval.requestId);
    if (found?.status !== "suspended") fail(pass, `the request is ${JSON.stringify(found?.status)}, not "suspended"`);
  } finally {
    await dev.stop();
  }
  return { cwd, count, runEnv, approvalSession, inputSession, approval, input };
}

/** Leg b, under one trace setting: `fsdev dev` restarted on the same folder lists both sessions and answers both stops, once. */
async function answered(pass: string, recorded: Pass, { fail, over, evidence }: LegContext): Promise<void> {
  const { cwd, count, runEnv, approvalSession, inputSession, approval, input } = recorded;
  const dev = await startDev(cwd, runEnv);
  try {
    const listed = over(
      `${pass} · sessions in the DevTool's default listing`,
      ((await api(dev.origin, `/sessions?userId=${LOCAL_USER}`)).body?.sessions ?? []) as Array<{ id: string }>,
    );
    for (const session of [approvalSession, inputSession]) {
      if (!listed.some((s) => s.id === session)) fail(pass, `session ${session} is not listed under ${LOCAL_USER} after the restart`);
    }

    const answers: Array<[string, typeof approval, Record<string, unknown>]> = [
      [approvalSession, approval, { action: "approve" }],
      [inputSession, input, { action: "submit", data: "two fixes" }],
    ];
    for (const [session, stop, answer] of answers) {
      const resumed = await api(dev.origin, `/${KIND}/requests/${stop.requestId}/resume`, {
        method: "POST",
        body: JSON.stringify({ suspensionId: stop.suspensionId, userId: LOCAL_USER, ...answer }),
      });
      if (resumed.status >= 300) fail(pass, `the answer to ${session} got ${resumed.status}: ${JSON.stringify(resumed.body)}`);
      const after = await until(() => requests(dev.origin, session), (rs) => rs.some((r) => r.id === stop.requestId && r.status === "completed"), 20_000);
      const ended = over(`${pass} · ${session}'s requests after the answer`, after);
      if (!ended.some((r) => r.id === stop.requestId && r.status === "completed")) {
        fail(pass, `request ${stop.requestId} did not complete: ${JSON.stringify(ended)}`);
      }
      if (ended.length !== 1) fail(pass, `${session} holds ${ended.length} requests, not the one the run started`);
    }
  } finally {
    await dev.stop();
  }

  const counted = over(`${pass} · step runs counted in the side-effect file`, lines(count));
  const tally = (line: string) => counted.filter((l) => l === line).length;
  for (const [line, want] of [["before:release notes", 1], ["after:release notes", 1], ["before:changelog", 1], ["after:changelog:two fixes", 1]] as const) {
    if (tally(line) !== want) fail(pass, `"${line}" ran ${tally(line)} times, not ${want}`);
  }
  evidence(`${pass}: both stops held by fsdev run, answered once by a restarted fsdev dev`);
}

/** Leg c: a deadline that passes while the server runs. */
async function deadlineFires({ fail, evidence }: LegContext): Promise<void> {
  const cwd = workDir("c");
  const session = `goal_deadline_${Date.now()}`;
  const DEADLINE_MS = 15_000;
  const run = fsdevRun(cwd, { action: "submit", input: { title: "expiring", deadlineMs: DEADLINE_MS }, session }, {});
  const stop = heldStop("held", run, fail);
  if (stop === undefined) return;
  const dev = await startDev(cwd, {});
  try {
    const read = async () =>
      ((await api(dev.origin, `/sessions/${session}/debug/suspensions?userId=${LOCAL_USER}`)).body?.suspensions ?? []) as Array<{
        suspensionId: string;
        status: string;
        expiresAt?: number;
      }>;
    const first = (await read()).find((s) => s.suspensionId === stop.suspensionId);
    if (first?.expiresAt === undefined) {
      fail("expired", `the stop has no deadline on record: ${JSON.stringify(first)}`);
      return;
    }
    if (first.expiresAt <= dev.readyAt) {
      fail("expired", `the deadline passed before fsdev dev was up (boot too slow); raise DEADLINE_MS`);
      return;
    }
    // One sweep: the sweeper arms for the stop's deadline; allow 5 s past it.
    const wait = first.expiresAt - Date.now() + 5_000;
    const last = await until(read, (all) => all.some((s) => s.suspensionId === stop.suspensionId && s.status === "expired"), wait);
    const status = last.find((s) => s.suspensionId === stop.suspensionId)?.status;
    if (status !== "expired") fail("expired", `5 s past its deadline the stop is ${JSON.stringify(status)}, not "expired"`);
    else evidence(`c: expired by ${new Date().toISOString()} for a deadline at ${new Date(first.expiresAt).toISOString()}`);
  } finally {
    await dev.stop();
  }
}

/** Leg d: durable execution off refuses at the stop. */
async function refusedWhenOff({ fail, over, evidence }: LegContext): Promise<void> {
  const cwd = workDir("d");
  const count = join(cwd, "count.log");
  const session = `goal_off_${Date.now()}`;
  const run = fsdevRun(cwd, { action: "submit", input: { title: "off" }, session, config: CONFIG_OFF }, { GOAL_COUNT_FILE: count });
  if (run.code === 0) fail("refused", `fsdev run exited 0 under durable: false`);
  const message = String(run.capture?.result?.error?.message ?? "");
  if (!/durable execution/.test(message) || !/wherever stores persist/.test(message)) fail("rule", `the error does not name the rule: ${message}`);
  if (!/durable: false/.test(message)) fail("setting", `the error does not name the setting: ${message}`);
  if (run.capture?.result?.suspended !== undefined) fail("not-held", `the run reported a held stop`);
  if (lines(count).filter((l) => l === "before:off").length !== 1) fail("ran-once", `the step before the stop did not run once`);
  const dev = await startDev(cwd, {}, CONFIG_OFF);
  try {
    const recorded = over("the run's requests", await requests(dev.origin, session));
    if (!recorded.every((r) => r.status === "failed")) fail("recorded", `the request is not recorded failed: ${JSON.stringify(recorded)}`);
    const heldStops = (await api(dev.origin, `/sessions/${session}/debug/suspensions?userId=${LOCAL_USER}`)).body?.suspensions ?? [];
    over("stops held under durable: false", heldStops, { emptyIs: "the claim: nothing is held when durability is off" });
    if (heldStops.length !== 0) fail("not-held", `${heldStops.length} stop(s) held under durable: false`);
  } finally {
    await dev.stop();
  }
  evidence("d: refused at the stop, naming the rule and durable: false");
}

/** Leg e: an app config that never mentions durable. */
async function heldUnderConfig({ fail, over, evidence }: LegContext): Promise<void> {
  const cwd = workDir("e");
  const session = `goal_config_${Date.now()}`;
  const run = fsdevRun(cwd, { action: "submit", input: { title: "config" }, session, config: CONFIG_DEFAULT }, {});
  const stop = heldStop("held", run, fail);
  if (stop === undefined) return;
  const dev = await startDev(cwd, {}, CONFIG_DEFAULT);
  try {
    const resumed = await api(dev.origin, `/${KIND}/requests/${stop.requestId}/resume`, {
      method: "POST",
      body: JSON.stringify({ suspensionId: stop.suspensionId, action: "approve", userId: LOCAL_USER }),
    });
    if (resumed.status >= 300) fail("answered", `the approve got ${resumed.status}: ${JSON.stringify(resumed.body)}`);
    const after = over(
      "the config run's requests after the answer",
      await until(() => requests(dev.origin, session), (rs) => rs.some((r) => r.status === "completed"), 20_000),
    );
    if (!after.some((r) => r.id === stop.requestId && r.status === "completed")) fail("answered", `the request did not complete: ${JSON.stringify(after)}`);
  } finally {
    await dev.stop();
  }
  evidence("e: an app config without durable held and answered the stop");
}

await goal("durable-by-default › a local stop is held and answered", { model: "n/a", issue: "FIX-2063" })
  .setup(() => ({ recorded: new Map<string, Pass>() }))
  .leg("a", "fsdev run holds an approval stop and an input stop, under either trace setting, and fsdev dev reads them held", async (ctx) => {
    for (const [pass, env] of PASSES) {
      const recorded = await held(pass, env, ctx);
      if (recorded !== undefined) ctx.recorded.set(pass, recorded);
    }
  })
  .leg("b", "a restarted fsdev dev on the same folder lists both sessions and answers both stops, each step running once", async (ctx) => {
    // A pass whose stops leg a could not read has nothing to answer: leg a already failed it.
    for (const [pass] of PASSES) {
      const recorded = ctx.recorded.get(pass);
      if (recorded !== undefined) await answered(pass, recorded, ctx);
    }
  })
  .leg("c", "a stop's deadline fires while fsdev dev runs", deadlineFires)
  .leg("d", "with durable: false the run is refused at the stop, naming the rule and the setting", refusedWhenOff)
  .leg("e", "an app config that never mentions durable holds and answers the stop", heldUnderConfig)
  .run();
