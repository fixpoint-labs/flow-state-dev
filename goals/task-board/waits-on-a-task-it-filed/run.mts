/**
 * Goal check — a request waits on a task it filed, or on work it dispatched,
 * through one wait that returns when the task ends or the deadline passes,
 * whichever is first; the deadline cancels nothing, and waits nest up to five
 * deep (FIX-2082). See goal.md.
 *
 * **Model-free.** Real Workforce flows on a real `createFlowState` host over a
 * SQLite store, its durability sweeper and its wakes in-process, driven over
 * the host's HTTP router as a verified caller. Every turn is a generator whose
 * model is a deterministic script read from the turn's own message: it calls
 * the real task tools (`createTask`, `getTask` with `wait`) and the real
 * `dispatcher({ wait: true })`. Every grade reads the store (rows, requests,
 * their items) or what a tool answered, never the board's own say-so.
 *
 * Legs (each failure is tagged `<leg>:<assertion>`):
 *   a  a wait on a task filed earlier, in a later request; a second session and a
 *      second request of the filing session are refused
 *   b  five nested waits (four through task requests, one waited dispatch), a
 *      sixth refused with nothing dispatched; a chain of five below a task
 *      nobody waited on, then a late wait on it, refused; the 101st filing under
 *      a top task, a plan row, refused
 *   c  a deadline shorter than the work resumes with the task running on
 *      attempt 1; a second wait gets it completed; an ending after the deadline
 *      reaches the still-running request once, on its next read, and starts no
 *      onTaskSettled; a request that ends without waiting again hears it once,
 *      as onTaskSettled; killed mid-wait, the deadline still resumes it; the
 *      task whose request waits is cancelled, and that request ends with no
 *      further model call and no recorded return
 *   e  `dispatcher({ wait: true })` outputs the child's output
 *
 * Controls (a scratch patch to the code under test as it loads):
 *   GOAL_CONTROL=deadline-cancels  the deadline cancels the task again. Must
 *     FAIL leg c on "in_progress on attempt 1" and "a second wait gets it".
 *
 * A leg that throws records `<leg>:threw` and the next leg still runs; `--list`
 * prints the legs and the control.
 *
 * Run: pnpm tsx goals/task-board/waits-on-a-task-it-filed/run.mts   (GOAL_LEGS=a,c to run some)
 */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { defineFlow, dispatcher, generator } from "@flow-state-dev/core";
import type { GeneratorModel, GeneratorModelCallOptions } from "@flow-state-dev/core/types";
import { createFlowState } from "@flow-state-dev/engine";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import type { Task } from "@flow-state-dev/orchestration/tasks";
import {
  workerConfigSchema,
  workerFlow,
  workerTaskEntry,
  type WorkerInstallation,
  type WorkerTaskBoard,
  type WorkerManifest
} from "@flow-state-dev/workforce";
import { workforce } from "@flow-state-dev/workforce/kit";
import {
  RUN_STAMP,
  goalTmpDir,
  actingAs,
  silentLogger,
  untilIdle,
  type ModulePatch,
  workforceTree,
  workforceFolders,
} from "../../lib/index.mts";
import { sleep } from "../../lib/time.mts";
import { goal, type LegContext } from "../../lib/goal.mts";

const USER = "u_waits";
const ORG = "org_waits";
const PHASE = process.env.GOAL_PHASE ?? "main";
const SCRATCH = process.env.GOAL_SCRATCH ?? goalTmpDir("waits-on-a-task-it-filed");
/** The kill leg's store, and what its second process left there. */
const KILL_DB = join(SCRATCH, "kill.sqlite");
const KILL_PLAN = join(SCRATCH, "kill-plan.json");
/** The kill leg's wait deadline, from the park. */
const KILL_DEADLINE_MS = 4_000;

const WAIT_ON_TASK = "packages/orchestration/src/tasks/helpers/wait-on-task.ts";
const PATCHES: Record<string, ModulePatch[]> = {
  // The deadline cancels the waited-on task, as it did before FIX-2082.
  "deadline-cancels": [
    {
      module: WAIT_ON_TASK,
      from: String.raw`    const lapsed = await collection\.lapseWait!\(taskId, planned\.gateId, requestId\);`,
      to: '    await collection.cancel(taskId, "The wait timed out."); const lapsed = await collection.lapseWait!(taskId, planned.gateId, requestId);'
    }
  ]
};

// ---- the scripted turns ----------------------------------------------------------

/**
 * A turn's script, read from its own message after `script:`. A tool op calls
 * that tool; `$N` in an argument is the task id tool result N named. `hold`
 * waits on a gate the check opens, `sleep` on the clock; both run before the
 * tool op after them. `answer` labels the turn's answer, which carries a token
 * only that answer made (`PRODUCED`), its tool results, and the message it read.
 */
type Op =
  | { tool: string; args: Record<string, unknown> }
  | { hold: string }
  | { sleep: number }
  | { answer: string }
  | { repeat: number; op: { tool: string; args: Record<string, unknown> } };

/** Gates a `hold` op waits on, opened by the check. */
const gates = new Map<string, { opened: Promise<void>; open: () => void }>();
function gate(name: string) {
  let entry = gates.get(name);
  if (entry === undefined) {
    let open!: () => void;
    const opened = new Promise<void>((resolve) => (open = resolve));
    entry = { opened, open };
    gates.set(name, entry);
  }
  return entry;
}
/** Each labelled answer's token: a value only that turn produced. */
const PRODUCED = new Map<string, string>();
/** Every model call, by the label its script answers with: when it ran. */
const CALLS: Array<{ label: string; at: number; last: string }> = [];

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((part) => (part as { text?: string }).text ?? "").join("");
  return "";
}

/** The JSON array after `script:` in `text`, read by its brackets. */
function scriptIn(text: string): Op[] | undefined {
  const at = text.indexOf("script:");
  if (at < 0) return undefined;
  const start = text.indexOf("[", at);
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i += 1) {
    const c = text[i];
    if (inString) {
      if (c === "\\") i += 1;
      else if (c === '"') inString = false;
      continue;
    }
    if (c === '"') inString = true;
    else if (c === "[") depth += 1;
    else if (c === "]" && --depth === 0) return JSON.parse(text.slice(start, i + 1)) as Op[];
  }
  return undefined;
}

/** A goal for a task or a step: its words, and the script its turn runs. */
const scripted = (words: string, ops: Op[]) => `${words} script:${JSON.stringify(ops)}`;

function scriptModel(): GeneratorModel {
  return {
    modelId: "goal-script",
    async generate() {
      throw new Error("the turns are driven step by step");
    },
    async generateStep(options: GeneratorModelCallOptions) {
      const messages = (options.messages ?? []) as Array<{ role: string; content: unknown }>;
      let at = -1;
      let ops: Op[] | undefined;
      for (let i = messages.length - 1; i >= 0 && ops === undefined; i -= 1) {
        if (messages[i]!.role !== "user") continue;
        const text = textOf(messages[i]!.content);
        // A notice quotes its task's goal, script and all: it is no script of this turn's.
        if (text.startsWith('Task "')) break;
        ops = scriptIn(text);
        if (ops !== undefined) at = i;
      }
      if (ops === undefined) return { text: "heard", finishReason: "stop" };
      const message = textOf(messages[at]!.content);
      const results: string[] = [];
      for (const m of messages.slice(at + 1)) {
        if (m.role !== "tool" || !Array.isArray(m.content)) continue;
        for (const part of m.content as Array<Record<string, unknown>>) if (part.type === "tool-result") results.push(JSON.stringify(part.output));
      }
      const plan: Op[] = ops.flatMap((op) => ("repeat" in op ? Array.from({ length: op.repeat }, (_, i) => withIndex(op.op, i)) : [op]));
      const label = (plan.find((op) => "answer" in op) as { answer: string } | undefined)?.answer ?? "turn";
      const lastUser = [...messages].reverse().find((m) => m.role === "user");
      CALLS.push({ label, at: Date.now(), last: textOf(lastUser?.content).slice(0, 80) });
      // The next tool op, after the hold or sleep ops before it.
      let tools = 0;
      for (const op of plan) {
        if ("tool" in op) {
          if (tools === results.length) return { toolCalls: [{ toolCallId: `c${tools}`, toolName: op.tool, args: resolve(op.args, results) }], finishReason: "tool-calls" };
          tools += 1;
          continue;
        }
        if (tools !== results.length) continue;
        if ("hold" in op) await gate(op.hold).opened;
        if ("sleep" in op) await sleep(op.sleep);
      }
      const token = `${label}-${randomUUID().slice(0, 8)}`;
      PRODUCED.set(label, token);
      return { text: `${token} results=${results.join(" | ")} read=${message.slice(0, 1500)}`, finishReason: "stop" };
    }
  };
}

function withIndex(op: { tool: string; args: Record<string, unknown> }, i: number) {
  return { tool: op.tool, args: JSON.parse(JSON.stringify(op.args).replaceAll("{i}", String(i + 1))) as Record<string, unknown> };
}

/** `$N` is the task id result N named. */
function resolve(args: Record<string, unknown>, results: string[]): Record<string, unknown> {
  return JSON.parse(
    JSON.stringify(args).replace(/"\$(\d+)"/g, (_, n: string) => JSON.stringify(/"taskId":"([^"]+)"/.exec(results[Number(n)] ?? "")?.[1] ?? "")),
  ) as Record<string, unknown>;
}

// ---- the host ------------------------------------------------------------------------

const worker = (id: string, declared: Record<string, unknown>): WorkerManifest => ({ id, declared: { description: `The ${id} worker.`, ...declared }, body: "", skills: [] });
/** A conversation's worker, and a chain of five doers, each the next one's filer. */
const WORKERS: WorkerManifest[] = [
  worker("lead", { flow: "desk", delegates: ["doer.a"] }),
  worker("doer.a", { flow: "doer", delegates: ["doer.b"] }),
  worker("doer.b", { flow: "doer", delegates: ["doer.c"] }),
  worker("doer.c", { flow: "doer", delegates: ["doer.d"] }),
  worker("doer.d", { flow: "doer", delegates: ["doer.e"] }),
  worker("doer.e", { flow: "doer" })
];
/** The workers as the app's `workforce/` folder, which the kit reads. */
const TREE = workforceTree(WORKERS);

function buildHost(filename: string, waitDeadlines?: { defaultMs: number; minMs: number }) {
  // The kit hands each worker flow's builder the installation it hired; each flow is built on it.
  const flowsOn = (kind: string, installation: WorkerInstallation, taskBoard: WorkerTaskBoard): unknown => {
    const doorInput = z.object({ message: z.string() });
    const model = scriptModel();

    // A dispatch that waits for what it started: the probe entry runs the
    // script it is handed, in a session of its own.
    const probeWait = (name: string) =>
      dispatcher({
        name,
        action: "probe",
        inputSchema: z.object({ message: z.string() }),
        session: {
          key: (input) => `probe:${input.message.length}:${input.message.slice(-24)}`,
          // A session of the same worker, as the flow's sessions are.
          state: (_input, ctx) => ({ workerId: (ctx.session.state as { workerId?: string }).workerId })
        },
        wait: true
      });

    const flowOf = () => {
      const turn = generator({
        name: `${kind}-turn`,
        model,
        prompt: "Work the turn its script describes.",
        inputSchema: doorInput,
        uses: [taskBoard.tools],
        tools: [probeWait(`${kind}_probe_wait`)],
        maxIterations: 150,
        user: (input: { message: string }) => input.message
      });
      const probe = generator({
        name: `${kind}-probe`,
        model,
        prompt: "Work the turn its script describes.",
        inputSchema: doorInput,
        tools: [probeWait(`${kind}_probe_again`)],
        user: (input: { message: string }) => input.message
      });
      return {
        kind,
        configSchema: workerConfigSchema(),
        session: installation.session(),
        resources: { ...installation.resources },
        actions: {
          respond: { inputSchema: doorInput.strict(), block: turn, userMessage: (i: { message: string }) => i.message },
          // Leg e: an action that is a waited dispatch.
          askProbe: { inputSchema: doorInput.strict(), block: probeWait(`${kind}-ask-probe`) }
        },
        internal: { actions: { probe: { block: probe } } },
        onMessageReceived: turn,
        onTaskSettled: turn,
        onTaskReceived: workerTaskEntry({ name: `${kind}-task`, turn })
      };
    };
    return flowOf();
  };

  const state = createFlowState({
    kits: [workforce()], folders: workforceFolders(TREE),
    fill: {
      [workforce.slots.workerFlows]: {
        desk: workerFlow((installation, taskBoard) => flowsOn("desk", installation, taskBoard)),
        doer: workerFlow((installation, taskBoard) => flowsOn("doer", installation, taskBoard))
      }
    },
    stores: { default: { primary: sqliteStores({ filename }) } },
    durabilityRetention: { sweepIntervalMs: 250 },
    ...(waitDeadlines !== undefined ? { waitDeadlines } : {}),
    logger: silentLogger,
    resolvePrincipal: (context: any) => {
      const user = context.request?.headers.get("x-user");
      return typeof user === "string" ? { userId: user, orgId: ORG } : null;
    }
  } as never);

  const connect = async () => {
    const router = await state.getRouter();
    const runtime = await state.getRuntime();
    const http = actingAs(router as never, USER);
    /** Every stored row of the user's conversation ledgers. */
    const rows = async (prefix = "tasks/"): Promise<Task[]> =>
      Object.values(await runtime.stores.resourceState.getByPrefix("user", `${USER}:~org:${ORG}`, prefix)).map((value) => value.state as Task);
    const byGoal = async (words: string) => (await rows()).filter((row) => row.goal.startsWith(words));
    const byId = async (id: string) => (await rows()).find((row) => row.id === id);
    /** Send an action and wait until it stops running: `suspended` is stopped too. Its request id. */
    const send = async (flow: string, sessionId: string, action: string, input: unknown): Promise<string> => {
      const sent = await http.call("POST", [flow, sessionId, "actions", action], { userId: USER, input });
      if (sent.status !== 202) throw new Error(`${action} was refused (${sent.status}): ${sent.text}`);
      const requestId = JSON.parse(sent.text).request.id as string;
      await until(async () => (await status(requestId)) !== "in_progress", 30_000);
      return requestId;
    };
    const record = (requestId: string) => runtime.stores.request.get(requestId) as Promise<any>;
    const status = async (requestId: string) => (await runtime.stores.request.get(requestId))?.status as string | undefined;
    const requestsOf = async (sessionId: string) =>
      ((await runtime.stores.request.list({ sessionId })) as Array<{ id: string; actionName: string; status: string; createdAt: number; result?: any; finalizedAtMs?: number }>).sort(
        (a, b) => a.createdAt - b.createdAt
      );
    /** What a request answered: its recorded output. */
    const answerOf = async (requestId: string): Promise<string> => JSON.stringify((await runtime.stores.request.get(requestId))?.result?.output ?? "");
    /** Every tool result a request's model was handed, by tool. */
    const toolOutputs = async (requestId: string, tool: string): Promise<string[]> => {
      const items = ((await record(requestId))?.items ?? []) as Array<{ type: string; status?: string; toolCall?: { name?: string }; output?: unknown }>;
      // Each call's settled result, once: a parked call's record is not one.
      return items
        .filter((item) => item.type === "tool_output" && item.status === "completed" && (item.toolCall?.name ?? "").startsWith(tool))
        .map((item) => JSON.stringify(item.output));
    };
    const until = async (check: () => Promise<boolean>, ms: number) => {
      for (const deadline = Date.now() + ms; Date.now() < deadline; await sleep(50)) if (await check()) return true;
      return check();
    };
    const parked = async () => (await runtime.stores.suspensions.list({ status: "pending" } as never)) as Array<{ requestId: string; reason: string; data?: any }>;
    return { runtime, http, rows, byGoal, byId, send, record, status, requestsOf, answerOf, toolOutputs, until, parked, idle: () => untilIdle(runtime.stores) };
  };
  return { state, connect };
}

const word = (name: string) => `${name} ${RUN_STAMP}`;

// ---- the kill leg's second process -----------------------------------------------

if (PHASE === "kill") {
  // The conversation files a task that won't end soon and waits on it with a
  // deadline; this process dies once the wait is parked.
  const host = buildHost(KILL_DB);
  const h = await host.connect();
  const conversation = await h.http.open("desk", { workerId: "lead" });
  const asking = await h.send("desk", conversation, "respond", {
    message: scripted("kill", [
      { tool: "createTask", args: { goal: scripted(word("kill-work"), [{ hold: "never" }, { answer: "kill-work" }]), assignee: "doer.a" } },
      { tool: "getTask", args: { id: "$0", wait: true, deadline: KILL_DEADLINE_MS } },
      { answer: "kill-asker" }
    ])
  });
  const parkedAt = Date.now();
  writeFileSync(KILL_PLAN, JSON.stringify({ conversation, asking, parkedAt, status: await h.status(asking) }), "utf8");
  process.kill(process.pid, "SIGKILL");
}

// ---- the legs --------------------------------------------------------------------

/** A throw is the leg's failure (`<leg>:threw`), and the next leg still runs. */
async function guarded(fail: LegContext["fail"], body: () => Promise<void>): Promise<void> {
  try {
    await body();
  } catch (error) {
    fail("threw", error instanceof Error ? (error.stack ?? error.message) : String(error));
  }
}

await goal("task-board › it waits on a task it filed", { model: "n/a", issue: "FIX-2082" })
  // The deadline cancels the waited-on task, as it did before FIX-2082.
  .control("deadline-cancels", {
    patches: PATCHES["deadline-cancels"]!,
    mustFail: ["c:at the deadline the task is in_progress on attempt 1", "c:a second wait gets it completed"],
    // Every deadline in leg c cancels its task, so the later deadlines' reads go red too (its verdict log).
    alsoRed: [
      "c:an ending after the deadline reaches the running request once, on its next read",
      "c:a request that ended without reading it hears it once",
      "c:killed mid-wait, the deadline resumes it within due time plus 2 s",
    ],
  })
  .setup(async ({ defer }) => {
    const hosts: Array<ReturnType<typeof buildHost>> = [];
    defer(async () => {
      for (const host of hosts) await host.state.dispose().catch(() => undefined);
    });
    const open = (filename: string, deadlines?: { defaultMs: number; minMs: number }) => {
      rmSync(filename, { force: true });
      const host = buildHost(filename, deadlines);
      hosts.push(host);
      return host;
    };
    const host = open(join(SCRATCH, "main.sqlite"));
    const h = await host.connect();
    return { h, open };
  })
  .leg("a", 'a wait on a task filed earlier, in a later request; a second session and a second request of the filing session are refused', ({ h, open, fail, over, evidence, defer }) =>
    guarded(fail, async () => {
      const conversation = await h.http.open("desk", { workerId: "lead" });
      const other = await h.http.open("desk", { workerId: "lead" });
      const goal = word("a-work");
      // The first request files and ends.
      const filing = await h.send("desk", conversation, "respond", {
        message: scripted("a-file", [
          { tool: "createTask", args: { goal: scripted(goal, [{ hold: "a1" }, { answer: "a-work" }]), assignee: "doer.a" } },
          { answer: "a-filer" }
        ])
      });
      const [row] = over("the filed row", await h.byGoal(goal));
      if ((await h.status(filing)) !== "completed" || row === undefined) {
        fail("files and ends", `the filing request is ${await h.status(filing)}, ${row === undefined ? "no row" : row.status}`);
        return;
      }
      // A later request waits on it, and parks.
      const waiting = await h.send("desk", conversation, "respond", {
        message: scripted("a-wait", [{ tool: "getTask", args: { id: row.id, wait: true } }, { answer: "a-waiter" }])
      });
      const parkedFirst = await h.status(waiting);
      // A second session of the same user can't wait on it.
      const elsewhere = await h.send("desk", other, "respond", {
        message: scripted("a-other", [{ tool: "getTask", args: { id: row.id, wait: true } }, { answer: "a-other" }])
      });
      // A second request of the filing session can't take the wait while the first holds it.
      const second = await h.send("desk", conversation, "respond", {
        message: scripted("a-second", [{ tool: "getTask", args: { id: row.id, wait: true } }, { answer: "a-second" }])
      });
      const otherSaid = (await h.toolOutputs(elsewhere, "getTask")).join(" ");
      const secondSaid = (await h.toolOutputs(second, "getTask")).join(" ");
      if (parkedFirst !== "suspended") fail("the wait parks", `the waiting request is ${parkedFirst}`);
      if (!/"ok":false/.test(otherSaid) || (await h.byId(row.id))?.wait?.requestId === elsewhere) {
        fail("a second session is refused", `it answered ${otherSaid.slice(0, 300)}`);
      }
      if (!secondSaid.includes("wait_taken")) fail("a second request of the filing session is refused", `it answered ${secondSaid.slice(0, 300)}`);

      gate("a1").open();
      await h.until(async () => (await h.status(waiting)) === "completed", 20_000);
      await h.idle();
      const read = (await h.toolOutputs(waiting, "getTask")).join(" ");
      const ended = await h.byId(row.id);
      const heard = (await h.requestsOf(conversation)).filter((r) => r.actionName === "onTaskSettled");
      if ((await h.status(waiting)) !== "completed" || !read.includes('"status":"done"') || !read.includes(PRODUCED.get("a-work") ?? "<none>")) {
        fail("the wait gets the task completed with its output", `request ${await h.status(waiting)}, read ${read.slice(0, 300)}`);
      }
      if (ended?.status !== "done") fail("the task completed", `it is ${ended?.status}`);
      over("onTaskSettled for a waited task", heard, { emptyIs: "the claim: the waiting request had the ending" });
      if (heard.length !== 0) fail("the ending reached its waiter, not onTaskSettled", `${heard.length} onTaskSettled request(s)`);
      evidence(`the later request read ${PRODUCED.get("a-work")}; another session: ${/"error":"([a-z_]+)/.exec(otherSaid)?.[1]}; the filing session's second request: wait_taken`);

      // A task that ends between its filing and its filer's wait, in one request
      // (a task's turn, which a notice waits behind): the wait returns it at
      // once, and that is the filer's one hearing of it.
      const quick = await h.http.open("desk", { workerId: "lead" });
      const pieceGoal = word("a-quick-piece");
      const topGoal = word("a-quick-top");
      await h.send("desk", quick, "respond", {
        message: scripted("a-quick-file", [
          {
            tool: "createTask",
            args: {
              goal: scripted(topGoal, [
                { tool: "createTask", args: { goal: scripted(pieceGoal, [{ answer: "a-quick-piece" }]), assignee: "doer.b" } },
                { hold: "a-quick" },
                { tool: "getTask", args: { id: "$0", wait: true } },
                { answer: "a-quick-waiter" }
              ]),
              assignee: "doer.a"
            }
          },
          { answer: "a-quick-filer" }
        ])
      });
      const endedFirst = await h.until(async () => (await h.byGoal(pieceGoal))[0]?.status === "done", 20_000);
      gate("a-quick").open();
      await h.until(async () => (await h.byGoal(topGoal))[0]?.status === "done", 20_000);
      await h.idle();
      // Past the notice's due time, so a resend by the filer's pass has had its chance too.
      await sleep(2_500);
      await h.idle();
      const [top] = await h.byGoal(topGoal);
      const [piece] = await h.byGoal(pieceGoal);
      const quickRead = top?.run?.requestId === undefined ? "" : (await h.toolOutputs(top.run.requestId, "getTask")).join(" ");
      const notices = top?.run?.sessionId === undefined ? [] : (await h.requestsOf(top.run.sessionId)).filter((r) => r.actionName === "onTaskSettled");
      // A notice request that finds its notice no longer owed delivers nothing (the entry's admit): count the ones it admitted.
      const delivered = over(
        "onTaskSettled requests that delivered the piece's ending",
        notices.filter((r) => r.result?.output?.owed === true && r.result.output.notice?.taskId === piece?.id),
        { emptyIs: "the claim: the wait's answer was the delivery" }
      );
      if (!endedFirst || !quickRead.includes('"status":"done"') || !quickRead.includes(PRODUCED.get("a-quick-piece") ?? "<none>")) {
        fail("a task that ended before the wait is returned by it", `ended first: ${endedFirst}; read ${quickRead.slice(0, 300)}`);
      }
      if (delivered.length !== 0) {
        fail("an ending read by the filer's wait starts no notice turn", `${delivered.length} onTaskSettled delivered it too`);
      }
      if (top?.status !== "done" || !JSON.stringify(top.output ?? "").includes(PRODUCED.get("a-quick-waiter") ?? "<none>")) {
        fail("the waiting turn's answer is the task's result", `task ${top?.status}, output ${JSON.stringify(top?.output ?? "").slice(0, 200)}`);
      }
      evidence(`a piece that ended before its wait was read by it; ${notices.length} onTaskSettled request(s) in the task's session, ${delivered.length} delivering it`);
    }),
  )
  .leg("b", 'five nested waits, a sixth refused with nothing dispatched; a late wait on a chain of five refused; the 101st filing under a top task refused', ({ h, open, fail, over, evidence, defer }) =>
    guarded(fail, async () => {
      const conversation = await h.http.open("desk", { workerId: "lead" });
      // desk → a → b → c each wait on the task below; d's task request waits on a
      // dispatch, whose probe tries a sixth wait.
      const probe = scripted("b-probe", [{ tool: "doer_probe_again", args: { message: scripted("b-probe-6", [{ answer: "b-probe-6" }]) } }, { answer: "b-probe" }]);
      const d = scripted(word("b-d"), [{ tool: "doer_probe_wait", args: { message: probe } }, { answer: "b-d" }]);
      const link = (name: string, below: string, next: string) =>
        scripted(word(name), [
          { tool: "createTask", args: { goal: below, assignee: next } },
          { tool: "getTask", args: { id: "$0", wait: true } },
          { answer: name }
        ]);
      const c = link("b-c", d, "doer.d");
      const bb = link("b-b", c, "doer.c");
      const a = link("b-a", bb, "doer.b");
      const top = await h.send("desk", conversation, "respond", {
        message: scripted("b-desk", [
          { tool: "createTask", args: { goal: a, assignee: "doer.a" } },
          { tool: "getTask", args: { id: "$0", wait: true } },
          { answer: "b-desk" }
        ])
      });
      const done = await h.until(async () => (await h.status(top)) === "completed", 30_000);
      await h.idle();
      const answer = await h.answerOf(top);
      const probes = over(
        "probe requests",
        (await h.runtime.stores.request.list({})).filter(
          (r: { actionName: string; input?: unknown }) => r.actionName === "probe" && JSON.stringify(r.input ?? "").includes("b-probe")
        )
      );
      const probeAnswer = probes.length === 0 ? "" : await h.answerOf((probes[0] as { id: string }).id);
      if (!done || !answer.includes(PRODUCED.get("b-probe") ?? "<none>")) {
        fail("five nested waits each resume with the result below", `the top request is ${await h.status(top)}, its answer ${answer.slice(0, 200)}`);
      }
      if (probes.length !== 1 || !probeAnswer.includes("wait_too_deep")) {
        fail("a sixth wait is refused and dispatches nothing", `${probes.length} probe request(s); the probe read ${probeAnswer.slice(0, 300)}`);
      }

      // A chain of five built below a task nobody waits on, then a late wait on it.
      const late = await h.http.open("desk", { workerId: "lead" });
      const heldProbe = scripted("b-late-probe", [{ hold: "b-late" }, { answer: "b-late-probe" }]);
      const lateE = scripted(word("b-late-e"), [{ tool: "doer_probe_wait", args: { message: heldProbe } }, { answer: "b-late-e" }]);
      const lateD = link("b-late-d", lateE, "doer.e");
      const lateC = link("b-late-c", lateD, "doer.d");
      const lateB = link("b-late-b", lateC, "doer.c");
      const lateA = link("b-late-a", lateB, "doer.b");
      await h.send("desk", late, "respond", {
        message: scripted("b-late-file", [{ tool: "createTask", args: { goal: lateA, assignee: "doer.a" } }, { answer: "b-late-file" }])
      });
      const [lateRow] = await h.byGoal(word("b-late-a"));
      const builtBelow = await h.until(async () => (await h.parked()).filter((p) => p.reason === "wait").length >= 5, 20_000);
      const lateWait = await h.send("desk", late, "respond", {
        message: scripted("b-late-wait", [{ tool: "getTask", args: { id: lateRow?.id ?? "", wait: true } }, { answer: "b-late-wait" }])
      });
      const lateSaid = (await h.toolOutputs(lateWait, "getTask")).join(" ");
      if (!builtBelow || !lateSaid.includes("wait_too_deep") || (await h.byId(lateRow?.id ?? ""))?.wait != null) {
        fail("a late wait on a chain of five is refused", `five below: ${builtBelow}; it answered ${lateSaid.slice(0, 300)}`);
      }
      gate("b-late").open();
      await h.idle();

      // The 101st filing under a top task, a step for itself, is refused.
      const plans = await h.http.open("desk", { workerId: "lead" });
      const steps = scripted(word("b-steps"), [
        { repeat: 101, op: { tool: "createTask", args: { goal: scripted(`b-step {i} ${RUN_STAMP}`, [{ answer: "b-step" }]), assignee: "doer.a" } } },
        { answer: "b-steps" }
      ]);
      await h.send("desk", plans, "respond", {
        message: scripted("b-plan-file", [{ tool: "createTask", args: { goal: steps, assignee: "doer.a" } }, { answer: "b-plan-file" }])
      });
      await h.until(async () => (await h.byGoal(word("b-steps")))[0]?.status === "done", 60_000);
      await h.idle();
      const filedSteps = (await h.rows()).filter((row) => row.goal.startsWith("b-step ") && row.goal.includes(RUN_STAMP));
      const stepsTask = (await h.byGoal(word("b-steps")))[0];
      const filings = stepsTask?.run?.requestId === undefined ? [] : await h.toolOutputs(stepsTask.run.requestId, "createTask");
      const refusedFiling = filings.filter((said) => said.includes('"ok":false'));
      if (filedSteps.length !== 100 || filings.length !== 101 || refusedFiling.length !== 1 || !/cap|limit/i.test(refusedFiling[0] ?? "")) {
        fail("the 101st filing under a top task, a step for itself, is refused", `${filedSteps.length} steps filed of ${filings.length} filings; refused: ${(refusedFiling[0] ?? "none").slice(0, 300)}`);
      }
      evidence(`the top request read ${PRODUCED.get("b-probe")}; the sixth answered wait_too_deep, 1 probe request; a late wait on five below: wait_too_deep; ${filedSteps.length} steps under one top task`);
    }),
  )
  .leg("c", 'a deadline resumes with the task still running; a second wait gets it completed; endings after the deadline are heard once; killed mid-wait, the deadline still resumes it; a cancelled task ends its waiting request', ({ h, open, fail, over, evidence, defer }) =>
    guarded(fail, async () => {
      const conversation = await h.http.open("desk", { workerId: "lead" });
      // A deadline shorter than the work, then a second wait.
      const first = await h.send("desk", conversation, "respond", {
        message: scripted("c-deadline", [
          { tool: "createTask", args: { goal: scripted(word("c-work"), [{ sleep: 3_500 }, { answer: "c-work" }]), assignee: "doer.a" } },
          { tool: "getTask", args: { id: "$0", wait: true, deadline: 1_500 } },
          { tool: "getTask", args: { id: "$0", wait: true } },
          { answer: "c-deadline" }
        ])
      });
      await h.until(async () => (await h.status(first)) === "completed", 20_000);
      const reads = await h.toolOutputs(first, "getTask");
      const [work] = await h.byGoal(word("c-work"));
      if (!/"status":"running"/.test(reads[0] ?? "") || !/"attempts":1/.test(reads[0] ?? "")) {
        fail("at the deadline the task is in_progress on attempt 1", `the first read was ${(reads[0] ?? "").slice(0, 300)}`);
      }
      if (!/"status":"done"/.test(reads[1] ?? "") || work?.status !== "done" || work.attempts !== 1) {
        fail("a second wait gets it completed", `the second read was ${(reads[1] ?? "").slice(0, 300)}; the row ${work?.status} on attempt ${work?.attempts}`);
      }

      // An ending after the deadline, while the request still runs: its next read.
      const held = await h.send("desk", conversation, "respond", {
        message: scripted("c-held", [
          { tool: "createTask", args: { goal: scripted(word("c-held-work"), [{ sleep: 2_500 }, { answer: "c-held-work" }]), assignee: "doer.a" } },
          { tool: "getTask", args: { id: "$0", wait: true, deadline: 1_000 } },
          { sleep: 3_500 },
          { tool: "getTask", args: { id: "$0" } },
          { answer: "c-held" }
        ])
      });
      await h.until(async () => (await h.status(held)) === "completed", 20_000);
      await sleep(4_000);
      const [heldWork] = await h.byGoal(word("c-held-work"));
      const heldReads = await h.toolOutputs(held, "getTask");
      const heldHeard = await h.requestsOf(conversation);
      const heardFor = async (taskId: string | undefined) =>
        (
          await Promise.all(
            (await h.requestsOf(conversation))
              .filter((r) => r.actionName === "onTaskSettled")
              .map(async (r) => JSON.stringify((await h.record(r.id))?.input ?? ""))
          )
        ).filter((input) => taskId !== undefined && input.includes(taskId)).length;
      over("the conversation's requests", heldHeard);
      if (!/"status":"done"/.test(heldReads[1] ?? "") || (await heardFor(heldWork?.id)) !== 0) {
        fail("an ending after the deadline reaches the running request once, on its next read", `read ${(heldReads[1] ?? "").slice(0, 200)}; onTaskSettled heard it ${await heardFor(heldWork?.id)} time(s)`);
      }

      // A request that ends without waiting again: one onTaskSettled.
      const quiet = await h.send("desk", conversation, "respond", {
        message: scripted("c-quiet", [
          { tool: "createTask", args: { goal: scripted(word("c-quiet-work"), [{ sleep: 2_500 }, { answer: "c-quiet-work" }]), assignee: "doer.a" } },
          { tool: "getTask", args: { id: "$0", wait: true, deadline: 1_000 } },
          { answer: "c-quiet" }
        ])
      });
      await h.until(async () => (await h.status(quiet)) === "completed", 20_000);
      const [quietWork] = await h.byGoal(word("c-quiet-work"));
      await h.until(async () => (await heardFor(quietWork?.id)) >= 1, 15_000);
      await sleep(3_000);
      if ((await heardFor(quietWork?.id)) !== 1) fail("a request that ended without reading it hears it once", `onTaskSettled ran ${await heardFor(quietWork?.id)} time(s)`);

      // An ending and a deadline due together: one resume, one delivery.
      const together = await h.send("desk", conversation, "respond", {
        message: scripted("c-together", [
          { tool: "createTask", args: { goal: scripted(word("c-together-work"), [{ hold: "c-together" }, { answer: "c-together-work" }]), assignee: "doer.a" } },
          { tool: "getTask", args: { id: "$0", wait: true, deadline: 1_500 } },
          { answer: "c-together" }
        ])
      });
      const parkedAt = Date.now();
      await sleep(Math.max(0, 1_500 - (Date.now() - parkedAt) - 150));
      gate("c-together").open();
      await h.until(async () => (await h.status(together)) === "completed", 20_000);
      await sleep(3_000);
      const [togetherWork] = await h.byGoal(word("c-together-work"));
      const resumes = (((await h.record(together))?.items ?? []) as Array<{ type: string }>).filter((item) => item.type === "suspension_resume").length;
      const togetherRead = (await h.toolOutputs(together, "getTask")).join(" ");
      const delivered = (togetherRead.includes('"status":"done"') ? 1 : 0) + (await heardFor(togetherWork?.id));
      if (resumes !== 1 || delivered !== 1) {
        fail("an ending and a deadline due together resume once and deliver once", `${resumes} resume(s), delivered ${delivered} time(s)`);
      }

      // The task whose request waits is cancelled: that request ends with no further model call.
      const cancelled = await h.http.open("desk", { workerId: "lead" });
      await h.send("desk", cancelled, "respond", {
        message: scripted("c-cancel-file", [
          {
            tool: "createTask",
            args: {
              goal: scripted(word("c-cancel-a"), [
                { tool: "createTask", args: { goal: scripted(word("c-cancel-b"), [{ hold: "c-cancel" }, { answer: "c-cancel-b" }]), assignee: "doer.b" } },
                { tool: "getTask", args: { id: "$0", wait: true } },
                { answer: "c-cancel-a" }
              ]),
              assignee: "doer.a"
            }
          },
          { answer: "c-cancel-file" }
        ])
      });
      // Its request parks on the piece it filed, whose own row names this task.
      await h.until(async () => {
        const piece = (await h.byGoal(word("c-cancel-b")))[0];
        return piece !== undefined && (await h.parked()).some((p) => p.reason === "wait" && JSON.stringify(p.data ?? {}).includes(piece.id));
      }, 15_000);
      const [cancelRow] = await h.byGoal(word("c-cancel-a"));
      const runRequest = cancelRow?.run?.requestId;
      // The waiting request's own model calls: its turn reads the task as filed.
      const ownCalls = () => CALLS.filter((call) => call.label === "c-cancel-a" && call.last.startsWith(word("c-cancel-a"))).length;
      const before = ownCalls();
      await h.http.act("desk", cancelled, "updateTask_tasks", { id: cancelRow?.id, status: "cancelled" });
      await h.until(async () => (runRequest === undefined ? false : !["suspended", "in_progress"].includes((await h.status(runRequest)) ?? "")), 15_000);
      // The cancel cascades to the piece; one already claimed is held on its gate,
      // which nothing else opens, so open it before waiting for the host to go idle.
      gate("c-cancel").open();
      await h.idle();
      const after = ownCalls();
      const ended = runRequest === undefined ? undefined : await h.runtime.stores.request.get(runRequest);
      const cancelledRow = await h.byId(cancelRow?.id ?? "");
      const stillWaiting = ended?.status === "suspended" || ended?.status === "in_progress";
      if (after !== before || cancelledRow?.status !== "cancelled" || cancelledRow.output !== undefined || stillWaiting) {
        fail("a cancelled task's waiting request ends with no further model call and no recorded return", `${after - before} model call(s) after the cancel; the request ${ended?.status}; the row ${cancelledRow?.status} with output ${JSON.stringify(cancelledRow?.output)}`);
      }

      // Killed mid-wait: the deadline still resumes it.
      rmSync(KILL_DB, { force: true });
      rmSync(KILL_PLAN, { force: true });
      spawnSync(process.execPath, [...process.execArgv, ...process.argv.slice(1)], {
        stdio: "inherit",
        env: { ...process.env, GOAL_PHASE: "kill", GOAL_SCRATCH: SCRATCH }
      });
      if (!existsSync(KILL_PLAN)) {
        fail("killed mid-wait, the deadline resumes it", "the second process left no plan");
      } else {
        const plan = JSON.parse(readFileSync(KILL_PLAN, "utf8")) as { asking: string; parkedAt: number; status: string };
        const restarted = buildHost(KILL_DB);
        defer(() => restarted.state.dispose().catch(() => undefined));
        const r = await restarted.connect();
        const restartedAt = Date.now();
        const resumed = await r.until(async () => (await r.status(plan.asking)) !== "suspended", KILL_DEADLINE_MS + 15_000);
        const resumedAt = Date.now();
        const due = Math.max(plan.parkedAt + KILL_DEADLINE_MS, restartedAt);
        // Resumed is the moment it left `suspended`; the read it resumed with lands as the request runs on.
        await r.until(async () => (await r.toolOutputs(plan.asking, "getTask")).join(" ").includes('"status"'), 5_000);
        const read = (await r.toolOutputs(plan.asking, "getTask")).join(" ");
        if (plan.status !== "suspended" || !resumed || resumedAt - due > 2_000 || !read.includes('"status"')) {
          fail("killed mid-wait, the deadline resumes it within due time plus 2 s", `parked as ${plan.status}; resumed ${resumed} ${resumedAt - due} ms past due; read ${read.slice(0, 200)}`);
        } else {
          evidence(`after the kill the deadline resumed the wait ${resumedAt - due} ms past due`);
        }
      }
      evidence(`the first read ${/"status":"([a-z_]+)"/.exec(reads[0] ?? "")?.[1]} on attempt 1, the second ${/"status":"([a-z_]+)"/.exec(reads[1] ?? "")?.[1]}; together: ${resumes} resume, ${delivered} delivery`);
    }),
  )
  .leg("e", "dispatcher({ wait: true }) outputs the child's output", ({ h, open, fail, over, evidence, defer }) =>
    guarded(fail, async () => {
      const conversation = await h.http.open("desk", { workerId: "lead" });
      const asked = await h.send("desk", conversation, "askProbe", { message: scripted("e-probe", [{ answer: "e-probe" }]) });
      await h.until(async () => (await h.status(asked)) === "completed", 15_000);
      const output = (await h.runtime.stores.request.get(asked))?.result?.output as { status?: string; output?: unknown } | undefined;
      if (output?.status !== "done" || !String(output.output ?? "").includes(PRODUCED.get("e-probe") ?? "<none>")) {
        fail("dispatcher({ wait: true }) outputs the child's output", `it output ${JSON.stringify(output)?.slice(0, 300)}`);
      }
      evidence(`the dispatcher output ${output?.status} with ${PRODUCED.get("e-probe")}`);
    }),
  )
  .run();
