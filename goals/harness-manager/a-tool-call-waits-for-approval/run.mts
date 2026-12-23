/**
 * Goal check — harness-manager › a tool call waits for approval.
 *
 * The DevTeam Lab's coder (the harness manager) with `approveTools` on, on a
 * durable SQLite host with trace observability off, its harness the
 * package's stub making scripted tool calls through the approval feed. A call
 * the harness asks about stops the run and waits on the person as the task's
 * hold; the answer goes through the Inbox client, as Shift Manager's Inbox
 * sends it, and resumes the coding session that asked.
 *
 * Built on the goal DSL. Legs (`GOAL_LEGS=a,b,c,d`; unset runs all but r; b and c
 * share a's host, which whichever runs first opens):
 *
 *   a  a run makes a shell call: the task waits on one approval naming the
 *      tool, the command and the folder; the Inbox lists it; the call did not run
 *   c  the host restarts, Allow in the Inbox: the next step resumes the
 *      session that asked, on attempt 1
 *   b  the command ran once, after the answer; an edit to a file waits and
 *      passes the same way (Allow for this run), and the task completes
 *   d  Deny in the Inbox with a note: the command never ran, the session was
 *      told with the note, and the run went on to complete
 *   r  the same on real Claude Code; runs only when named (`GOAL_LEGS=r`)
 *
 * Controls (`GOAL_CONTROL`): `no-approval` (the feed is never handed) must
 * FAIL `a:waits`; `grant-ignored` (a grant never matches) must FAIL
 * `b:ran-after`. Each is a scratch patch applied as the code loads, printed by
 * the run, and refused when it never reached the code. `--list` prints them.
 *
 * Run: pnpm tsx goals/harness-manager/a-tool-call-waits-for-approval/run.mts
 */
// Traces off before anything reads the flag: a resume must run no completed step again without them.
process.env.FSDEV_TRACE_OBSERVABILITY = "0";

import type { HarnessToolApprovalHook } from "@flow-state-dev/core/harness";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { handler, sequencer } from "@flow-state-dev/core";
import { harnessRunInputSchema } from "@flow-state-dev/core/harness";
import type { FlowInstance, GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { runAction } from "@flow-state-dev/engine";
import { serve } from "@flow-state-dev/node";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { createInboxClient, type InboxItem } from "@flow-state-dev/orchestration/inbox";
import { RUN_STAMP, goalTmpDir, loadFixture, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { ALLOW_FOR_RUN, harnessStub, type HarnessStub, type StubRun } from "@flow-state-dev/harness-manager";
import { sleep } from "../../lib/time.mts";
import { claudeCodeAgent, type ClaudeCodeAgentOptions } from "@flow-state-dev/claude-code";
import { claudeCodeEnv, readyHarness } from "../../../packages/shift-manager/teams/devteam/harness.mts";
import { LAB_ORG_ID, LAB_USER_ID, openLab, type Lab } from "../../../packages/shift-manager/teams/devteam/host.mts";
import { createBareRemote } from "../../../packages/shift-manager/teams/devteam/scratch-repo.mts";
import { LIST_TASKS_ACTION } from "../../../packages/shift-manager/src/lib/conversation-tasks.ts";
import { connect } from "../../../packages/shift-manager/src/lib/connection.ts";
import { inboxViewRef } from "@flow-state-dev/workforce/browser";

stripIntentOverrides();

/**
 * The approval feed is claude-code's `onToolApproval`, structurally: neither
 * package imports the other, and a slot that spreads `...feeds` into
 * `claudeCodeAgent` passes it on. Red at typecheck when either side drifts.
 */
const feedFits = (hook: HarnessToolApprovalHook): ClaudeCodeAgentOptions["onToolApproval"] => hook;
void feedFits;

interface Fixture {
  goal: string;
  marker: string;
  edit: string;
  note: string;
  /** Leg r's task, for real Claude Code: one shell command that writes `marker`. */
  real: { goal: string; marker: string };
}
const fixture = loadFixture<Fixture>(import.meta.url);

const CODER = "eng.coder";
const SHIFT_COORDINATOR = "shift-coordinator";
const STOREFRONT = { visibility: "shared", id: "storefront" } as const;
// Leg r runs real Claude Code, so it runs only when named: `GOAL_LEGS=r`.
const NAMED_R = (process.env.GOAL_LEGS ?? "").split(",").map((leg) => leg.trim()).includes("r");
const SCRATCH = goalTmpDir("tool-call-approval");
const MANAGER = "packages/harness-manager/src/manager.ts";
const APPROVAL = "packages/harness-manager/src/tool-approval.ts";

const show = (value: unknown) => JSON.stringify(value);

// ---- the host -----------------------------------------------------------------------

/** What the harness slot was handed, run by run (0-based), and the session each confirmed. */
interface Seen {
  prompts: string[];
  resumes: (string | null)[];
  cwds: string[];
  confirmed: string[];
}

/**
 * The slot, recorded: every prompt, the session each run was asked to resume,
 * and the one it confirmed. The approval feed reaches the stub untouched.
 */
function recorded(slot: (feeds: any) => HarnessBlock, seen: Seen) {
  return (feeds: any): HarnessBlock => {
    const inner = slot({
      ...feeds,
      resume: async (ctx: unknown) => {
        const resume = await feeds.resume(ctx);
        seen.resumes.push(resume);
        return resume;
      },
      onSession: async (sessionId: string, ctx: unknown) => {
        seen.confirmed.push(sessionId);
        return feeds.onSession(sessionId, ctx);
      },
    });
    const before = handler({
      name: "goal-before-run",
      inputSchema: harnessRunInputSchema.passthrough(),
      outputSchema: harnessRunInputSchema.passthrough(),
      execute: async (input, ctx) => {
        seen.prompts.push(input.prompt);
        seen.cwds.push(await feeds.cwd(ctx));
        return input;
      },
    });
    return sequencer({ name: "goal-recorded-harness", inputSchema: harnessRunInputSchema.passthrough() })
      .step(before)
      .step(inner as never) as unknown as HarnessBlock;
  };
}

/** The Shift Coordinator's model files one coder task with `goal`. */
function models(goal: string): ModelResolver {
  let filed = false;
  const judgment: GeneratorModel = {
    modelId: "goal/judgment",
    async generate() {
      throw new Error("the owned tool loop calls generateStep");
    },
    async generateStep() {
      if (filed) return { text: "Noted.", finishReason: "stop" };
      filed = true;
      return { toolCalls: [{ toolCallId: "file", toolName: "createTask", args: { goal, assignee: CODER, input: { project: STOREFRONT } } }], finishReason: "tool-calls" };
    },
  } as unknown as GeneratorModel;
  const helper: GeneratorModel = {
    modelId: "goal/helper",
    async generate() {
      throw new Error("the owned tool loop calls generateStep");
    },
    async generateStep() {
      return { text: "Noted.", finishReason: "stop" };
    },
  } as unknown as GeneratorModel;
  const noRoute = {
    specificationVersion: "v4",
    provider: "goal",
    modelId: "goal/no-route",
    supportedQuestionTypes: ["choice", "score", "boolean"],
    async doEvaluate() {
      throw new Error("no route in this check");
    },
  };
  return Object.assign((_id: string, block?: string) => (block?.startsWith("coordinator-judgment") ? judgment : helper), {
    resolveId: (id: string) => id,
    resolveEvaluationModel: () => noRoute,
  }) as unknown as ModelResolver;
}

interface Host {
  lab: Lab;
  taskId: string;
  conversation: string;
  itemOf(): Promise<InboxItem<unknown> | undefined>;
  task(): Promise<Record<string, any> | undefined>;
  answer(answer: { approved: boolean; data?: unknown }): Promise<string>;
  until<T>(read: () => Promise<T>, done: (value: T) => boolean, ms: number): Promise<T>;
  close(): Promise<void>;
}

const remotes = new Map<string, { url: string }>();

/**
 * Open the DevTeam Lab on a durable SQLite store with `approveTools` on and
 * serve it. The first open files one coder task from a conversation; `reopen`
 * opens the same store and checkouts again, as a restarted host.
 */
async function open(label: string, slot: (feeds: any) => HarnessBlock, reopen?: { conversation: string; taskId: string }, goal: string = fixture.goal): Promise<Host> {
  const root = join(SCRATCH, `${label}-${RUN_STAMP}`);
  if (reopen === undefined) mkdirSync(join(root, "runs"), { recursive: true });
  const remote = reopen === undefined ? createBareRemote(`tool-call-approval-${label}`, { seed: { "README.md": "# Storefront\n" } }) : remotes.get(label)!;
  remotes.set(label, remote);
  const lab = await openLab({
    stores: sqliteStores({ filename: join(root, "lab.sqlite") }),
    // The recording wrapper is a sequencer, which hides the stub's own `stopsOnAbort`: declared on the block again.
    harnesses: [readyHarness(((feeds: never) => Object.assign(slot(feeds), { stopsOnAbort: true })) as never)],
    runTimeoutMs: label === "r" ? 180_000 : 30_000,
    workspace: { root: join(root, "runs"), remotes: { allow: ["file"] } },
    coderWorkerId: CODER,
    inventory: true,
    devtool: true,
    approveTools: true,
    sweepIntervalMs: 200,
    projects: [{ id: "storefront", title: "Storefront", repository: remote.url }],
    modelResolver: models(goal),
    logger: silentLogger,
    log: () => undefined,
  } as never);
  const handle = await serve(lab.state, { host: "127.0.0.1", port: 0, basePath: "/api/flows", handleSignals: false });
  const devtool = lab.state.meta.devtool!;
  const client = connect({ baseUrl: `http://127.0.0.1:${handle.port}`, userId: devtool.userId ?? LAB_USER_ID, bearerToken: devtool.bearerToken! });
  const runtime = await lab.state.getRuntime();

  const conversation = reopen?.conversation ?? `s-goal-approval-${RUN_STAMP}-${label}`;
  const act = async (action: string, input: unknown) =>
    (await runAction({
      orgId: LAB_ORG_ID,
      flow: runtime.registry.get("coordinator") as FlowInstance,
      actionName: action,
      input,
      userId: LAB_USER_ID,
      sessionId: conversation,
      stores: runtime.stores,
      runtimeConfig: runtime.runtimeConfig,
    } as never)) as { output?: any; error?: unknown };
  const until: Host["until"] = async (read, done, ms) => {
    let last = await read();
    for (const deadline = Date.now() + ms; !done(last) && Date.now() < deadline; last = await read()) await sleep(250);
    return last;
  };

  let taskId = reopen?.taskId;
  if (taskId === undefined) {
    const created = await lab.door("POST", "coordinator/sessions", { body: { userId: LAB_USER_ID, sessionId: conversation, state: { workerId: SHIFT_COORDINATOR } } });
    if (created.status !== 201) throw new Error(`setup: opening the conversation answered ${created.status}`);
    const filed = await act("respond", { message: "Please have the coder do this." });
    if (filed.error !== undefined) throw new Error(`setup: the conversation's turn failed: ${show(filed.error)}`);
    const listed = await until(async () => ((await act(LIST_TASKS_ACTION, {})).output?.tasks ?? []) as Array<Record<string, any>>, (tasks) => tasks.length > 0, 10_000);
    taskId = listed[0]?.id as string | undefined;
    if (taskId === undefined) throw new Error("setup: the conversation filed no task for the coder");
  }
  const id = taskId;

  const inbox = async (): Promise<InboxItem<unknown>[]> => {
    // Shift Manager's Inbox: the inbox view's items, as `useInbox` reads them.
    return (await client.view(inboxViewRef, {})).value.items as InboxItem<unknown>[];
  };
  const itemOf = async () => (await inbox()).find((item) => item.task?.taskId === id);
  const task = async () => {
    const read = await act("getTask_tasks", { id });
    return read.output?.ok === true ? (read.output.task as Record<string, any>) : undefined;
  };
  const answer: Host["answer"] = async (given) => {
    const item = await itemOf();
    if (item === undefined) return "no item";
    try {
      await createInboxClient(client).answer(item, given);
      return "ok";
    } catch (error) {
      return (error as Error).message;
    }
  };
  let closed: Promise<void> | undefined;
  return {
    lab,
    conversation,
    taskId: id,
    itemOf,
    task,
    answer,
    until,
    // Once: a leg closes a host it restarts, and its deferred close then finds it closed.
    close: () =>
      (closed ??= (async () => {
        await handle.close?.();
        await lab.dispose();
      })()),
  };
}

/** The task's open approval: a hold of the run's own stop, asking for an approval. */
const approvalOf = (task: Record<string, any> | undefined) =>
  (task?.status === "running" || task?.status === "waiting") ? (task.holds ?? []).find((hold: any) => hold.source?.kind === "suspension" && hold.ask?.kind === "approval") : undefined;
const isSettled = (task: Record<string, any> | undefined) => ["done", "failed", "cancelled", "queued"].includes(task?.status);
const isWaiting = (task: Record<string, any> | undefined) => approvalOf(task) !== undefined || isSettled(task);
/** An approval other than `than`'s, or the task settled. */
const nextApproval = (than: Record<string, any> | undefined) => (task: Record<string, any> | undefined) =>
  (approvalOf(task) !== undefined && approvalOf(task).id !== than?.id) || isSettled(task);

/** The scripted coder: one shell command that writes the fixture's marker, then one edit to a file. */
function coder(): HarnessStub {
  return harnessStub({
    finalMessage: "Marked as tested.",
    toolCalls: [
      {
        toolName: "Bash",
        input: { command: `touch ${fixture.marker}` },
        run: (run: StubRun) => writeFileSync(join(run.cwd, fixture.marker), `${Date.now()}\n`, { flag: "a" }),
      },
      {
        toolName: "Edit",
        input: { file_path: fixture.edit, old_string: "", new_string: "tested\n" },
        run: (run: StubRun) => {
          mkdirSync(dirname(join(run.cwd, fixture.edit)), { recursive: true });
          writeFileSync(join(run.cwd, fixture.edit), "tested\n");
        },
      },
    ],
  });
}

/** How many times the marker was written: the command's own record, in its folder. */
const markerWrites = (cwd: string | undefined) =>
  cwd !== undefined && existsSync(join(cwd, fixture.marker)) ? readFileSync(join(cwd, fixture.marker), "utf8").trim().split("\n").filter(Boolean) : [];

const fresh = (): Seen => ({ prompts: [], resumes: [], cwds: [], confirmed: [] });

// ---- the legs -----------------------------------------------------------------------

/** Leg a's host: a run that asked about its shell call, waiting. */
interface Asked {
  first: Host;
  seen: Seen;
  stub: HarnessStub;
  slot: (feeds: any) => HarnessBlock;
  waiting: Record<string, any> | undefined;
  hold: any;
}
/** Leg c's restart and Allow, over leg a's host. */
interface Allowed {
  host: Host;
  answeredAt: number;
  sent: string;
  edit: Record<string, any> | undefined;
}

await goal("harness-manager › a tool call waits for approval", { model: "n/a" })
  // The manager never hands the feed.
  .control("no-approval", {
    legs: ["a"],
    mustFail: ["a:waits"],
    // With no feed nothing asks, so the command runs unanswered.
    alsoRed: ["a:not-ran"],
    patches: [{ module: MANAGER, from: String.raw`\.\.\.\(approveTools \? \{ onToolApproval: askAboutToolCall \} : \{\}\),`, to: "...({})," }],
  })
  // `grantMatches` never matches.
  .control("grant-ignored", {
    legs: ["a", "c", "b"],
    mustFail: ["b:ran-after"],
    // The allowed call never matches its grant, so it asks again in place of the edit.
    alsoRed: ["b:edit-waits"],
    patches: [{ module: APPROVAL, from: String.raw`return grant\.toolName === call\.toolName && grant\.key === call\.key;`, to: "return false;" }],
  })
  .setup(({ defer }) => {
    defer(() => rmSync(SCRATCH, { recursive: true, force: true }));
    let asked: Promise<Asked> | undefined;
    let allowed: Promise<Allowed | undefined> | undefined;
    /** The run that asked, opened once for legs a, c and b. */
    const ask = () =>
      (asked ??= (async () => {
        const seen = fresh();
        const stub = coder();
        const slot = recorded(stub.slot as never, seen);
        const first = await open("acb", slot);
        defer(() => first.close());
        const waiting = await first.until(first.task, isWaiting, 30_000);
        await sleep(500);
        return { first, seen, stub, slot, waiting, hold: approvalOf(waiting) };
      })());
    /** The host restarts between the stop and the answer, then Allow in the Inbox; undefined when nothing waits. */
    const allow = () =>
      (allowed ??= (async () => {
        const { first, slot, hold } = await ask();
        if (hold === undefined) return undefined;
        await first.close();
        const host = await open("acb", slot, { conversation: first.conversation, taskId: first.taskId });
        defer(() => host.close());
        const answeredAt = Date.now();
        const sent = await host.answer({ approved: true });
        const edit = await host.until(host.task, nextApproval(hold), 30_000);
        return { host, answeredAt, sent, edit };
      })());
    return { ask, allow };
  })
  .leg("a", "a shell call waits on one approval naming the tool, the command and the folder; the call did not run", async ({ ask, fail, check, evidence }) => {
    const { first, seen, waiting, hold } = await ask();
    const item = await first.itemOf();
    const cwd = seen.cwds[0];
    if (hold === undefined) fail("waits", `the task is ${waiting?.status} with holds ${show(waiting?.holds ?? [])}; not waiting on an approval`);
    else {
      const prompt = String(hold.ask.prompt);
      check(
        "prompt",
        prompt.includes("Bash") && prompt.includes(`touch ${fixture.marker}`) && cwd !== undefined && prompt.includes(cwd),
        `the approval's prompt ${show(prompt)} doesn't name the tool, the command and the folder ${cwd}`,
      );
      check("inbox", item?.holds.length === 1 && item.holds[0]!.ask.kind === "approval", `the Inbox's item for it has holds ${show(item?.holds.map((h) => h.ask.kind) ?? null)}`);
    }
    check("not-ran", markerWrites(cwd).length === 0, "the command ran before anyone answered");
    check("attempt-1", waiting?.attempts === 1, `attempt ${waiting?.attempts}`);
    check("one-run", seen.prompts.length === 1, `${seen.prompts.length} harness runs`);
    evidence(`waiting on "${String(hold?.ask.title)}" naming Bash, \`touch ${fixture.marker}\` and the folder; one Inbox item; the command unrun; one run`);
  })
  .leg("c", "the host restarts, Allow in the Inbox: the next step resumes the session that asked, on attempt 1", async ({ ask, allow, check, evidence }) => {
    const { seen } = await ask();
    const allowed = await allow();
    // Nothing waited to be allowed: leg a names why.
    if (allowed === undefined) return;
    check("answered", allowed.sent === "ok", `the Inbox's Allow was refused: ${allowed.sent}`);
    check(
      "same-session",
      seen.prompts.length >= 2 && seen.resumes[1] != null && seen.resumes[1] === seen.confirmed[0],
      `the step after the answer resumed ${show(seen.resumes[1] ?? null)}; the run that asked confirmed ${show(seen.confirmed[0] ?? null)}`,
    );
    check("attempt-1", allowed.edit?.attempts === 1, `the task is on attempt ${allowed.edit?.attempts}; an answer spends no try`);
    evidence(`across a restart, Allow in the Inbox resumed ${seen.resumes[1]} on attempt 1`);
  })
  .leg("b", "the command ran once, after the answer; an edit waits and passes on Allow for this run; the task completes", async ({ ask, allow, fail, check, evidence }) => {
    const { seen, stub } = await ask();
    const allowed = await allow();
    if (allowed === undefined) return;
    const { host, answeredAt, edit } = allowed;
    const editHold = approvalOf(edit);
    const writes = markerWrites(seen.cwds[1] ?? seen.cwds[0]);
    const bashAllowed = stub.toolCalls.filter((call) => call.toolName === "Bash" && call.decision === "allow");
    check(
      "ran-after",
      writes.length === 1 && Number(writes[0]) >= answeredAt && bashAllowed.length === 1,
      `the command wrote its marker ${writes.length} time(s) (${show(writes)}), answered at ${answeredAt}; the harness allowed it ${bashAllowed.length} time(s)`,
    );
    if (editHold === undefined || !String(editHold.ask.prompt).includes(fixture.edit)) {
      return void fail("edit-waits", `after the command, the task is ${edit?.status} with holds ${show(edit?.holds ?? [])}; the edit doesn't wait on an approval naming ${fixture.edit}`);
    }
    const forRun = await host.answer({ approved: true, data: ALLOW_FOR_RUN.data });
    check("answered", forRun === "ok", `the Inbox's Allow for this run was refused: ${forRun}`);
    const done = await host.until(host.task, isSettled, 30_000);
    // One try: the run that asked, the step each answer resumed, nothing more.
    check("completed", done?.status === "done" && done.attempts === 1, `the task ended ${done?.status} on attempt ${done?.attempts}`);
    check("three-runs", seen.prompts.length === 3, `${seen.prompts.length} harness runs; the run that asked and one per answer is three`);
    const edited = seen.cwds.at(-1);
    check("edit-ran", edited !== undefined && existsSync(join(edited, fixture.edit)), `the edit's file ${fixture.edit} isn't in the run's folder`);
    evidence(`the command ran once, after the answer; the edit to ${fixture.edit} waited and passed on Allow for this run; completed in ${seen.prompts.length} runs`);
  })
  .leg("d", "Deny in the Inbox with a note: the command never ran, the session was told, and the run completed", async ({ fail, check, evidence, defer }) => {
    const seen = fresh();
    const stub = coder();
    const host = await open("d", recorded(stub.slot as never, seen));
    defer(() => host.close());
    const waiting = await host.until(host.task, isWaiting, 30_000);
    const hold = approvalOf(waiting);
    if (hold === undefined) return void fail("waits", `the task is ${waiting?.status}, not waiting on an approval`);
    const sent = await host.answer({ approved: false, data: { note: fixture.note } });
    check("answered", sent === "ok", `the Inbox's Deny was refused: ${sent}`);
    // The run goes on to its edit, which waits in turn: allowed, the run completes.
    const next = await host.until(host.task, nextApproval(hold), 30_000);
    if (approvalOf(next) !== undefined) await host.answer({ approved: true });
    const done = await host.until(host.task, isSettled, 30_000);
    check(
      "never-ran",
      markerWrites(seen.cwds[0]).length === 0 && !stub.toolCalls.some((call) => call.toolName === "Bash" && call.decision === "allow"),
      "the denied command ran",
    );
    check("told", (seen.prompts[1] ?? "").includes(fixture.note), `the step after the Deny wasn't told the note: ${show(seen.prompts[1] ?? null)}`);
    check("went-on", done?.status === "done" && done.attempts === 1, `the task ended ${done?.status} on attempt ${done?.attempts}`);
    evidence("denied with a note, the command never ran, the session was told, and the run completed on attempt 1");
  })
  .leg("r", "the same on real Claude Code, default mode, Bash not pre-allowed (only when named)", async ({ fail, check, evidence, say, defer }) => {
    if (!NAMED_R) return say("leg r runs real Claude Code: name it with GOAL_LEGS=r");
    const seen = fresh();
    const slot = recorded(
      ({ mcpTools: _mcp, ...feeds }: any) =>
        claudeCodeAgent({
          ...feeds,
          env: claudeCodeEnv(),
          detached: true,
          allowedTools: ["Read"],
          permissionMode: "default",
          systemPrompt: "You are a coding agent working in the directory you have been placed in. Do exactly what your task says, and nothing else.",
        } as never) as unknown as HarnessBlock,
      seen,
    );
    const first = await open("r", slot, undefined, fixture.real.goal);
    let host: Host = first;
    defer(() => host.close());
    const waiting = await first.until(first.task, isWaiting, 180_000);
    const hold = approvalOf(waiting);
    const marker = () => seen.cwds[0] !== undefined && existsSync(join(seen.cwds[0], fixture.real.marker));
    if (hold === undefined) fail("waits", `the task is ${waiting?.status} with holds ${show(waiting?.holds ?? [])}; not waiting on an approval`);
    else check("prompt", String(hold.ask.prompt).includes("Bash") && String(hold.ask.prompt).includes(fixture.real.marker), `the approval's prompt ${show(hold.ask.prompt)} doesn't name Bash and the command`);
    check("not-ran", !marker(), "the marker is there before anyone answered");
    if (hold === undefined) return;
    await first.close();
    host = await open("r", slot, { conversation: first.conversation, taskId: first.taskId }, fixture.real.goal);
    const answeredAt = Date.now();
    const sent = await host.answer({ approved: true });
    check("answered", sent === "ok", `the Inbox's Allow was refused: ${sent}`);
    const after = await host.until(async () => ({ task: await host.task(), ran: marker() }), (v) => v.ran || isSettled(v.task) || nextApproval(hold)(v.task), 180_000);
    const latencyMs = Date.now() - answeredAt;
    check("same-session", seen.resumes[1] != null && seen.resumes[1] === seen.confirmed[0], `the step after the answer resumed ${show(seen.resumes[1] ?? null)}; the run that asked confirmed ${show(seen.confirmed[0] ?? null)}`);
    check("ran-after", after.ran, `no marker after Allow; the task is ${after.task?.status} with holds ${show(after.task?.holds ?? [])}`);
    const done = await host.until(host.task, isSettled, 180_000);
    evidence(`real Claude Code waited on Bash \`touch ${fixture.real.marker}\` unrun; across a restart Allow resumed ${seen.resumes[1]} and the marker appeared ${latencyMs} ms after the answer; the task ended ${done?.status}`);
  })
  .run();
