/**
 * Goal check for FIX-2162: one client does every job an app has, over HTTP
 * and in-process alike, across a real crash. Legs, signal and controls are in
 * goal.md.
 *
 * Four legs: each transport (`fsdev serve` in its own process over SQLite;
 * `createInProcessFetch` in the client's own process over the same kind of
 * file) with each input (the support desk; the notes copy by its instance id).
 * Each run starts `client.mts` once, SIGKILLs the host while a request holds on
 * a latch, releases the latch, restarts the host on the same file, and starts
 * `client.mts` again. Built on the goal DSL: setup makes the four crash runs;
 * legs p1, p2, a and b grade what the two processes saw in each and the counter
 * file the flow's steps append to. Leg c, the caller census, runs last:
 * `check.mjs --after`, then `check.mjs --control`.
 *
 * Run: pnpm tsx goals/client/does-every-job-with-one-client/run.mts
 * Controls: GOAL_CONTROL=retry-instead | two-clients | stream-off-fetcher (`--list` prints the tags each must fail)
 */
import { freePort, onClosed, startHost } from "../../lib/server.mts";
import { goal } from "../../lib/goal.mts";
import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  REPO_ROOT,
  assertPatched,
  intentFreeEnv,
  modulePatchEnv,
  stopProcessGroup,
  type ModulePatch,
} from "../../lib/index.mts";
import type { PhaseOne, PhaseTwo } from "./client.mts";
import { sleep } from "../../lib/time.mts";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const CLIENT = join(HERE, "client.mts");
const CONFIG = join(HERE, "fixtures", "fsdev.config.mts");
const CHECK = join(HERE, "check.mjs");
const TSX = join(REPO_ROOT, "node_modules", ".bin", "tsx");
const FSDEV = join(REPO_ROOT, "packages", "fsdev", "bin", "fsdev.ts");
const INPUTS = ["support", "notes"].map((name) => join(HERE, "fixtures", `${name}.json`));

/**
 * The instrument behind "one client per process": every `createClient` call
 * in a client process bumps a global the process reports. Applied at load, so
 * a client built any way at all is counted, and never written to the checkout.
 */
const COUNT_CLIENTS: ModulePatch[] = [
  {
    module: "packages/client/src/client.ts",
    from: "export function createClient\\(options[^)]*\\)[^{]*\\{",
    to: "$& globalThis.__goalCreateClient = (globalThis.__goalCreateClient ?? 0) + 1;",
  },
];

interface Fixture {
  flow: string;
  turns: string[];
  expectedAnswer: string;
  hold: string;
}

type Env = Record<string, string>;

/** A detached child, its output kept, and a promise for its exit. */
function start(args: string[], env: Env): { child: ChildProcess; log: () => string; exited: Promise<number> } {
  let log = "";
  const child = spawn(TSX, args, { cwd: REPO_ROOT, env, stdio: ["ignore", "pipe", "pipe"], detached: true });
  child.stdout?.on("data", (chunk) => (log += String(chunk)));
  child.stderr?.on("data", (chunk) => (log += String(chunk)));
  const exited = new Promise<number>((resolve) => onClosed(child, (code, signal) => resolve(code ?? (signal === null ? 1 : 128))));
  return { child, log: () => log, exited };
}

/** `fsdev serve` on SQLite, ready when `/healthz` answers 200. */
async function serveFsdev(env: Env): Promise<{ origin: string; kill(signal: NodeJS.Signals): Promise<void> }> {
  const port = await freePort();
  const host = await startHost({
    name: "fsdev serve",
    command: TSX,
    args: [FSDEV, "serve", "--config", CONFIG, "--port", String(port), "--host", "127.0.0.1"],
    cwd: REPO_ROOT,
    env,
    port,
    ready: "/healthz",
    timeoutMs: 60_000,
  });
  return {
    origin: host.origin,
    kill: async (signal) => {
      host.stop(signal);
      await Promise.race([host.exited, sleep(10_000)]);
    },
  };
}

/** Run a client phase to its exit; its `__GOAL__` line, when it printed one. */
async function runPhase(env: Env): Promise<{ code: number; seen?: PhaseTwo; log: string }> {
  const phase = start([CLIENT], env);
  const code = await Promise.race([phase.exited, sleep(120_000).then(() => -1)]);
  if (code === -1) stopProcessGroup(phase.child, "SIGKILL");
  const line = phase.log().split("\n").find((l) => l.startsWith("__GOAL__"));
  return { code, log: phase.log(), ...(line === undefined ? {} : { seen: JSON.parse(line.slice("__GOAL__".length)) as PhaseTwo }) };
}

async function until(done: () => boolean, ms: number): Promise<boolean> {
  const deadline = Date.now() + ms;
  while (!done() && Date.now() < deadline) await sleep(100);
  return done();
}

const lines = (file: string) => (existsSync(file) ? readFileSync(file, "utf8").split("\n").filter((l) => l !== "") : []);

/** What one crash run saw: phase 1's and phase 2's reports, and the counter file's lines. */
interface Crash {
  name: string;
  input: Fixture;
  one: PhaseOne;
  two: PhaseTwo;
  counted: string[];
}

/** One run: one transport, one input, one crash; process 2 under `control`. */
async function crash(transport: "http" | "inproc", inputFile: string, notesId: string, control: string): Promise<Crash> {
  const input = JSON.parse(readFileSync(inputFile, "utf8")) as Fixture;
  const name = `${transport}·${input.flow}`;
  const dir = mkdtempSync(join(tmpdir(), `fsd-goal-one-client-${transport}-`));
  const counter = join(dir, "count.log");
  const latch = join(dir, "latch");
  const statePath = join(dir, "phase-one.json");
  const mark = join(dir, "patched.log");
  const hostEnv = intentFreeEnv(process.env, {
    GOAL_STORE: join(dir, "app.db"),
    GOAL_NOTES_ID: notesId,
    GOAL_LATCH_FILE: latch,
    GOAL_COUNTER_FILE: counter,
  });
  const clientEnv = (phase: string, origin?: string): Env => ({
    ...hostEnv,
    ...modulePatchEnv(COUNT_CLIENTS, REPO_ROOT, mark),
    GOAL_PHASE: phase,
    GOAL_TRANSPORT: transport,
    GOAL_INPUT: inputFile,
    GOAL_STATE: statePath,
    GOAL_USER: `u-${transport}-${input.flow}`,
    GOAL_CONTROL: phase === "2" ? control : "",
    ...(origin === undefined ? {} : { GOAL_ORIGIN: origin }),
  });

  // Phase 1, then a SIGKILL while the held request waits on the latch.
  let second: { code: number; seen?: PhaseTwo; log: string };
  if (transport === "http") {
    const host = await serveFsdev(hostEnv);
    const first = await runPhase(clientEnv("1", host.origin));
    if (first.code !== 0 || !existsSync(statePath)) {
      await host.kill("SIGKILL");
      throw new Error(`[${name}] phase 1 exited ${first.code}:\n${first.log.slice(-2000)}`);
    }
    await host.kill("SIGKILL");
    writeFileSync(latch, "released");
    const again = await serveFsdev(hostEnv);
    try {
      second = await runPhase(clientEnv("2", again.origin));
    } finally {
      await again.kill("SIGTERM");
    }
  } else {
    const first = start([CLIENT], clientEnv("1"));
    const wrote = await until(() => existsSync(statePath), 90_000);
    stopProcessGroup(first.child, "SIGKILL");
    await Promise.race([first.exited, sleep(10_000)]);
    if (!wrote) throw new Error(`[${name}] phase 1 never wrote what it saw:\n${first.log().slice(-2000)}`);
    writeFileSync(latch, "released");
    second = await runPhase(clientEnv("2"));
  }
  assertPatched(COUNT_CLIENTS, REPO_ROOT, mark);
  const one = JSON.parse(readFileSync(statePath, "utf8")) as PhaseOne;
  const two = second.seen;
  if (second.code !== 0 || two === undefined) throw new Error(`[${name}] phase 2 exited ${second.code}:\n${second.log.slice(-2000)}`);
  return { name, input, one, two, counted: lines(counter) };
}

/** Leg c: the caller census, gate then control. */
function census(check: (tag: string, ok: boolean, detail: string) => boolean): string {
  const after = spawnSync("node", [CHECK, "--after"], { cwd: REPO_ROOT, encoding: "utf8" });
  check("census", after.status === 0, `check.mjs --after exited ${after.status}:\n${(after.stdout + after.stderr).trim().slice(-3000)}`);
  const control = spawnSync("node", [CHECK, "--control"], { cwd: REPO_ROOT, encoding: "utf8" });
  check("control", control.status === 0, `check.mjs --control exited ${control.status}:\n${(control.stdout + control.stderr).trim().slice(-3000)}`);
  return `census --after exit ${after.status}, --control exit ${control.status}: ${control.stdout.trim().split("\n").at(-1)}`;
}

/** The legs that grade the crash runs: every one but the census, which grades the tree and no control changes. */
const CRASH_LEGS = ["p1", "p2", "a", "b"];

await goal("client › it does every job with one client", { model: "n/a", issue: "FIX-2162" })
  // `retry()` instead of `continue()`: a new id, and the held step runs again.
  .control("retry-instead", { mustFail: ["a:same-id", "a:ran-once"], legs: CRASH_LEGS })
  // A second client for the recovery reads.
  .control("two-clients", { mustFail: ["b:one-client"], legs: CRASH_LEGS })
  // The stream opened with global `fetch`; on the in-process legs it has no web server to reach, so b:stream goes red there too.
  .control("stream-off-fetcher", { mustFail: ["b:through-fetcher"], alsoRed: ["b:stream"], legs: CRASH_LEGS })
  .setup(async ({ control, say }) => {
    const notesId = (JSON.parse(readFileSync(INPUTS[1]!, "utf8")) as Fixture).flow;
    const crashes: Crash[] = [];
    for (const transport of ["http", "inproc"] as const) {
      for (const input of INPUTS) {
        say(`crash run ${transport} · ${input}`);
        crashes.push(await crash(transport, input, notesId, control));
      }
    }
    return { crashes };
  })
  .leg("p1", "phase 1's setup held: each turn completed, and the approval stopped", ({ crashes, check, over }) => {
    for (const { name, input, one } of crashes) {
      for (const reply of over(`${name} · phase 1 replies`, one.replies)) {
        check("turns", reply.status === "completed", `[${name}] reply ${reply.id} ended ${reply.status}`);
      }
      check("turns", one.replies.length === input.turns.length, `[${name}] ${one.replies.length} replies sent for ${input.turns.length} turns`);
      check("stopped", one.approveStatus === "suspended", `[${name}] the approval request is ${one.approveStatus}, not suspended`);
    }
  })
  .leg("p2", "process 2 ran without throwing", ({ crashes, fail }) => {
    for (const { name, two } of crashes) for (const error of two.errors) fail("threw", `[${name}] ${error}`);
  })
  .leg("a", "the held request is listed twice, carried on under its id, its steps run once", ({ crashes, fail, check, over }) => {
    for (const { name, input, one, two, counted: stepRuns } of crashes) {
      for (const [label, read] of [["first", two.firstRead], ["second", two.secondRead]] as const) {
        const listed = over(`${name} · interrupted(), ${label} read`, read);
        check("listed", listed.some((r) => r.id === one.holdId), `[${name}] the ${label} read of interrupted() does not list ${one.holdId}: ${JSON.stringify(listed)}`);
      }
      check("listed", two.heldId === one.holdId, `[${name}] interrupted() named ${two.heldId}, not the held ${one.holdId}`);
      check("same-id", two.carriedOnAs === one.holdId, `[${name}] the held request carried on as ${two.carriedOnAs}, not ${one.holdId}`);
      check("completed", two.carriedOnStatus === "completed", `[${name}] the request that carried on ended ${two.carriedOnStatus}`);
      const counted = over(`${name} · counted step runs`, stepRuns);
      for (const step of [`before:${input.hold}`, `after:${input.hold}`]) {
        const runs = counted.filter((l) => l === step).length;
        if (runs !== 1) fail("ran-once", `[${name}] "${step}" ran ${runs} times, not once`);
      }
    }
  })
  .leg("b", "the stop is answered by id; the resource, every turn, one client, one fetcher, the stream", ({ crashes, fail, check, over, evidence }) => {
    for (const { name, input, one, two } of crashes) {
      const expectedTranscript = input.turns.join("\n");
      check("resource", one.transcript === expectedTranscript, `[${name}] phase 1 read ${JSON.stringify(one.transcript)}`);
      check("resumed", two.resumedAs === one.approveId, `[${name}] the answer carried on as ${two.resumedAs}, not ${one.approveId}`);
      check("resumed", two.approveStatus === "completed", `[${name}] the answered request ended ${two.approveStatus}`);
      const requests = over(`${name} · the session's requests`, two.requests);
      const answered = requests.find((r) => r.id === one.approveId)?.output as { answer?: string } | undefined;
      check("resumed", answered?.answer === input.expectedAnswer, `[${name}] the approval answered ${JSON.stringify(answered)}, not ${JSON.stringify(input.expectedAnswer)}`);
      check("resource", two.transcript === expectedTranscript, `[${name}] phase 2 read ${JSON.stringify(two.transcript)}`);
      for (const id of [...one.replies.map((r) => r.id), one.approveId, one.holdId]) {
        check("turns", requests.some((r) => r.id === id), `[${name}] the session does not list request ${id}`);
      }
      for (const [label, seen] of [["phase 1", one], ["phase 2", two]] as const) {
        check("one-client", seen.clients === 1, `[${name}] ${label} called createClient ${seen.clients} times`);
        check("through-fetcher", seen.fetcherCalls !== 0, `[${name}] ${label}'s fetcher was never called`);
        const around = over(`${name} · ${label} calls around the fetcher`, seen.bypasses, { emptyIs: "the claim: every call goes through the client's fetcher" });
        if (around.length > 0) fail("through-fetcher", `[${name}] ${label} reached global fetch ${around.length} time(s): ${around.join(", ")}`);
      }
      check(
        "stream",
        two.stream.statuses.includes("completed"),
        `[${name}] the stream of ${two.carriedOnAs} reported ${JSON.stringify(two.stream.statuses)}${two.stream.error ? ` (${two.stream.error})` : ""}`,
      );
      evidence(
        `${name}: interrupted() listed ${one.holdId} twice, continued under it once-run; ${one.approveId} resumed to "${input.expectedAnswer}"; ${requests.length} requests; ${one.fetcherCalls}+${two.fetcherCalls} fetcher calls, 0 around it; stream ${two.stream.events} events`,
      );
    }
  })
  .leg("c", "the caller census passes the tree, and names every plant", ({ check, evidence }) => {
    evidence(census(check));
  })
  .run();
