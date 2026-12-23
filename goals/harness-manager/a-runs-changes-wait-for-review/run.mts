/**
 * Goal check — harness-manager › a run's changes wait for review.
 *
 * The DevTeam Lab's coder (the harness manager) with `reviewChanges` on, on a
 * durable SQLite host with trace observability off, its harness the DevTeam
 * stub. A run that commits waits for a person's review; the review is
 * answered as the Inbox answers it.
 *
 * Built on the goal DSL. Legs (`GOAL_LEGS=a,b,c,cprime,d,e,f,g,h`; unset runs all;
 * a and b share one host, which either opens):
 *
 *   a       a run commits: the task waits on a review naming the commits;
 *           attempt 1; the checkout free; one run
 *   b       accepted in the Inbox: completed, `review: "accepted"`, one run
 *   c       changes requested in the Inbox after a host restart: one more run
 *           on attempt 1 resuming the confirmed session with the words; it
 *           commits and waits again; accepted, two runs
 *   cprime  changes requested on a run whose harness confirmed no session:
 *           try 1 fails, try 2's brief has the words
 *   d       a run with no commits completes with no review
 *   e       a failed run fails its try with no review
 *   f       the host's deadline: completes `review: "deadline"`, no run; unset,
 *           it still waits past the sweeper's interval
 *   g       cancelled while it waits: no run, the commit and the kept file stay
 *   h       the option off: completes with no review, as before
 *
 * Controls (`GOAL_CONTROL`): `no-review` (the manager ignores the option) must
 * FAIL `a:waits`; `fail-on-revise` (a revision fails the try) must FAIL
 * `c:attempt-1`. Each is a scratch patch applied as the code loads, printed by
 * the run, and refused when it never reached the code. `--list` prints them.
 *
 * Run: pnpm tsx goals/harness-manager/a-runs-changes-wait-for-review/run.mts
 */
// Traces off before anything reads the flag: a resume must run no completed step again without them.
process.env.FSDEV_TRACE_OBSERVABILITY = "0";

import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { handler, sequencer } from "@flow-state-dev/core";
import { harnessRunInputSchema } from "@flow-state-dev/core/harness";
import type { FlowInstance, GeneratorModel, ModelResolver } from "@flow-state-dev/core/types";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { runAction } from "@flow-state-dev/engine";
import { serve } from "@flow-state-dev/node";
import { sqliteStores } from "@flow-state-dev/store-sqlite";
import { createInboxClient, taskActionName, type InboxItem } from "@flow-state-dev/orchestration/inbox";
import { RUN_STAMP, goalTmpDir, loadFixture, silentLogger, stripIntentOverrides } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";
import { sleep } from "../../lib/time.mts";
import { harnessStub, type StubRun } from "@flow-state-dev/harness-manager";
import { LAB_ORG_ID, LAB_USER_ID, openLab, type Lab } from "../../../packages/shift-manager/teams/devteam/host.mts";
import { commitAll, createBareRemote } from "../../../packages/shift-manager/teams/devteam/scratch-repo.mts";
import { LIST_TASKS_ACTION } from "../../../packages/shift-manager/src/lib/conversation-tasks.ts";
import { connect } from "../../../packages/shift-manager/src/lib/connection.ts";
import { inboxViewRef } from "@flow-state-dev/workforce/browser";
import { CONVERSATION_BOARD_COLLECTION } from "../../../packages/shift-manager/src/lib/boards.ts";
import { readyHarness } from "../../../packages/shift-manager/teams/devteam/harness.mts";

stripIntentOverrides();

interface Fixture {
  goal: string;
  file: string;
  subjects: [string, string];
  words: string;
}
const fixture = loadFixture<Fixture>(import.meta.url);

const CODER = "eng.coder";
const SHIFT_COORDINATOR = "shift-coordinator";
const STOREFRONT = { visibility: "shared", id: "storefront" } as const;
const SCRATCH = goalTmpDir("runs-changes-review");
const MANAGER = "packages/harness-manager/src/manager.ts";

const show = (value: unknown) => JSON.stringify(value);

// ---- the host -----------------------------------------------------------------------

/** What the harness slot was handed and confirmed, run by run (1-based). */
interface Seen {
  prompts: string[];
  resumes: (string | null)[];
  cwds: string[];
  /** The session each run confirmed, by its run's number. */
  confirmed: Map<number, string>;
}

/**
 * The slot, recorded: every prompt, the session each run was asked to resume,
 * and the one it confirmed. A run in `unconfirmed` confirms no session to the
 * manager, as a harness that never reported one.
 */
function recorded(slot: (feeds: any) => HarnessBlock, seen: Seen, unconfirmed: Set<number> = new Set()) {
  return (feeds: any): HarnessBlock => {
    const inner = slot({
      ...feeds,
      resume: async (ctx: unknown) => {
        const resume = await feeds.resume(ctx);
        seen.resumes.push(resume);
        return resume;
      },
      onSession: async (sessionId: string, ctx: unknown) => {
        if (unconfirmed.has(seen.prompts.length)) return;
        seen.confirmed.set(seen.prompts.length, sessionId);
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

/**
 * The Shift Coordinator's model: its first turn files one coder task with `goal`;
 * every other step answers "Noted."
 */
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
      // Best fit's route: no pick, so the Shift Coordinator's judgment takes the message.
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
  inbox(): Promise<InboxItem<unknown>[]>;
  itemOf(): Promise<InboxItem<unknown> | undefined>;
  task(): Promise<Record<string, any> | undefined>;
  act(action: string, input: unknown): Promise<{ output?: any; error?: unknown }>;
  review(answer: { verdict: "accepted" } | { verdict: "revise"; words: string }): Promise<string>;
  until<T>(read: () => Promise<T>, done: (value: T) => boolean, ms: number): Promise<T>;
  close(): Promise<void>;
}

interface Setup {
  label: string;
  slot: (feeds: any) => HarnessBlock;
  reviewChanges?: boolean;
  userDeadlineMs?: number;
}

/**
 * Open the DevTeam Lab on a durable SQLite store and serve it. The first open
 * files one coder task from a conversation; `reopen` opens the same store and
 * checkouts again, as a restarted host, and files nothing.
 */
async function open(setup: Setup, reopen?: { conversation: string; taskId: string }): Promise<Host & { conversation: string }> {
  const root = join(SCRATCH, `${setup.label}-${RUN_STAMP}`);
  const remoteLabel = `runs-changes-review-${setup.label}`;
  if (reopen === undefined) mkdirSync(join(root, "runs"), { recursive: true });
  const remote = reopen === undefined ? createBareRemote(remoteLabel, { seed: { "README.md": "# Storefront\n" } }) : remotes.get(setup.label)!;
  remotes.set(setup.label, remote);
  const lab = await openLab({
    stores: sqliteStores({ filename: join(root, "lab.sqlite") }),
    harnesses: [readyHarness(setup.slot as never)],
    runTimeoutMs: 30_000,
    workspace: { root: join(root, "runs"), remotes: { allow: ["file"] } },
    coderWorkerId: CODER,
    inventory: true,
    devtool: true,
    reviewChanges: setup.reviewChanges ?? true,
    ...(setup.userDeadlineMs === undefined ? {} : { userDeadlineMs: setup.userDeadlineMs }),
    sweepIntervalMs: 200,
    projects: [{ id: "storefront", title: "Storefront", repository: remote.url }],
    modelResolver: models(fixture.goal),
    logger: silentLogger,
    log: () => undefined,
  } as never);
  const handle = await serve(lab.state, { host: "127.0.0.1", port: 0, basePath: "/api/flows", handleSignals: false });
  const devtool = lab.state.meta.devtool!;
  const client = connect({ baseUrl: `http://127.0.0.1:${handle.port}`, userId: devtool.userId ?? LAB_USER_ID, bearerToken: devtool.bearerToken! });
  const runtime = await lab.state.getRuntime();

  const conversation = reopen?.conversation ?? `s-goal-review-${RUN_STAMP}-${setup.label}`;
  const act: Host["act"] = async (action, input) =>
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
  const review: Host["review"] = async (answer) => {
    const item = await itemOf();
    if (item === undefined) return "no item";
    try {
      await createInboxClient(client).answer(item, { value: answer } as never);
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
    inbox,
    itemOf,
    task,
    act,
    review,
    until,
    // Once: a leg closes a host it is done with, and its deferred close then finds it closed.
    close: () =>
      (closed ??= (async () => {
        await handle.close?.();
        await lab.dispose();
      })()),
  };
}
const remotes = new Map<string, { url: string }>();

/** The task's open review: a hold of the run's own stop, asking for a review. */
const reviewOf = (task: Record<string, any> | undefined) =>
  (task?.status === "running" || task?.status === "waiting") ? (task.holds ?? []).find((hold: any) => hold.source?.kind === "suspension" && hold.ask?.kind === "review") : undefined;
const questionOf = (task: Record<string, any> | undefined) =>
  (task?.status === "running" || task?.status === "waiting") ? (task.holds ?? []).find((hold: any) => hold.source?.kind === "task" && hold.ask?.kind === "question") : undefined;
const isSettled = (task: Record<string, any> | undefined) => ["done", "failed", "cancelled", "queued"].includes(task?.status);
const isWaiting = (task: Record<string, any> | undefined) => reviewOf(task) !== undefined || questionOf(task) !== undefined || isSettled(task);
const lockFree = (cwd: string | undefined) => cwd !== undefined && !existsSync(`${cwd}.lock`);
const lastSubject = (cwd: string | undefined) =>
  cwd !== undefined && existsSync(cwd) ? execFileSync("git", ["log", "--format=%s", "-1"], { cwd, encoding: "utf8" }).trim() : "";

/** A stub run that commits one line to the fixture's file with `subject`. */
function commits(subject: string) {
  return (run: StubRun) => {
    writeFileSync(join(run.cwd, fixture.file), `- ${subject}\n`, { flag: "a" });
    commitAll(run.cwd, subject);
  };
}

/** A stub coder: run `n` (1-based) does `script[n - 1]`; a run marked `fails` errors. */
function stub(script: Array<((run: StubRun) => void) | undefined>, fails: Set<number> = new Set()) {
  let n = 0;
  return harnessStub({
    finalMessage: "I made the change.",
    duringRun: async (run) => {
      n += 1;
      script[n - 1]?.(run);
    },
    statusOf: () => (fails.has(n) ? "errored" : "completed"),
  });
}

const fresh = (): Seen => ({ prompts: [], resumes: [], cwds: [], confirmed: new Map() });

// ---- the legs -----------------------------------------------------------------------

await goal("harness-manager › a run's changes wait for review", { model: "n/a" })
  // The review step passes every run through: the option ignored.
  .control("no-review", {
    legs: ["a"],
    mustFail: ["a:waits"],
    patches: [{ module: MANAGER, from: String.raw`if \(!reviewChanges \|\| decision\?\.settle !== "complete"\) return input;`, to: "if (true) return input;" }],
  })
  // A revision always fails the try, as if no session were confirmed.
  .control("fail-on-revise", {
    legs: ["c"],
    mustFail: ["c:attempt-1"],
    patches: [{ module: MANAGER, from: String.raw`if \(\(await readConfirmedSession\(ctx, state\.topic!, state\.attempt!\)\) === null\) \{`, to: "if (true) {" }],
  })
  .setup(({ defer }) => {
    defer(() => rmSync(SCRATCH, { recursive: true, force: true }));
    // Legs a and b read one host: a run that commits, waiting on its review.
    let ab: Promise<{ host: Host; seen: Seen; waiting: Record<string, any> | undefined }> | undefined;
    const opened = () =>
      (ab ??= (async () => {
        const seen = fresh();
        const host = await open({ label: "ab", slot: recorded(stub([commits(fixture.subjects[0])]).slot as never, seen) });
        defer(() => host.close());
        const waiting = await host.until(host.task, isWaiting, 30_000);
        await sleep(500);
        return { host, seen, waiting };
      })());
    return { opened };
  })
  .leg("a", "a run commits: the task waits on a review naming the commits, attempt 1, the checkout free, one run", async ({ opened, fail, check, over, evidence }) => {
    const { host, seen, waiting } = await opened();
    const hold = reviewOf(waiting);
    const item = await host.itemOf();
    over("the runs", seen.prompts);
    if (hold === undefined) fail("waits", `the task is ${waiting?.status} with questions ${show(waiting?.holds ?? [])}, output ${show(waiting?.output ?? null)}; not waiting on a review`);
    else {
      const prompt = String(hold.ask.prompt);
      check("prompt", prompt.includes("1 commit") && prompt.includes(fixture.subjects[0]), `the review's prompt ${show(prompt)} doesn't name the commit count and its subject`);
      check("inbox", item?.holds.length === 1 && item.holds[0]!.ask.kind === "review", `the Inbox's item for it has questions ${show(item?.holds.map((h) => h.ask.kind) ?? null)}`);
    }
    check("attempt-1-no-lease", waiting?.attempts === 1 && waiting?.leaseUntil == null, `attempts ${waiting?.attempts}, lease ${show(waiting?.leaseUntil)}`);
    check("checkout-free", lockFree(seen.cwds[0]), `the checkout's lock ${seen.cwds[0]}.lock is still there`);
    check("one-run", seen.prompts.length === 1, `${seen.prompts.length} harness runs`);
    evidence(`waiting on a review "${String(hold?.ask.prompt).split("\n").slice(0, 2).join(" ")}…", attempt 1, the checkout free, one run`);
  })
  .leg("b", "accepted in the Inbox: completed, review accepted, one run", async ({ opened, check, evidence }) => {
    const { host, seen, waiting } = await opened();
    // With no review to answer there is nothing to accept: leg a names why.
    if (reviewOf(waiting) === undefined) return;
    const sent = await host.review({ verdict: "accepted" });
    check("answered", sent === "ok", `the Inbox's accept was refused: ${sent}`);
    const done = await host.until(host.task, isSettled, 30_000);
    check("accepted", done?.status === "done" && done.output?.review === "accepted", `the task ended ${done?.status}, output ${show(done?.output ?? null)}`);
    check("no-run", seen.prompts.length === 1, `${seen.prompts.length} harness runs; an accept starts none`);
    check("item-closed", (await host.itemOf()) === undefined, "the task's Inbox item is still listed");
    evidence(`accepted in the Inbox, completed with review "accepted", one run`);
  })
  .leg("c", "changes requested after a host restart: one more run on attempt 1 resuming the session with the words; accepted", async ({ fail, check, over, evidence, defer }) => {
    const seen = fresh();
    const slot = recorded(stub([commits(fixture.subjects[0]), commits(fixture.subjects[1])]).slot as never, seen);
    const first = await open({ label: "c", slot });
    let host: Host = first;
    defer(() => host.close());
    const waiting = await first.until(first.task, isWaiting, 30_000);
    if (reviewOf(waiting) === undefined) return void fail("waits", `the task is ${waiting?.status}, not waiting on a review`);
    // The host restarts between the stop and the revision.
    await first.close();
    host = await open({ label: "c", slot }, { conversation: first.conversation, taskId: first.taskId });
    const sent = await host.review({ verdict: "revise", words: fixture.words });
    check("answered", sent === "ok", `the Inbox's request for changes was refused: ${sent}`);
    const again = await host.until(host.task, (t) => (reviewOf(t) !== undefined && seen.prompts.length >= 2) || isSettled(t), 30_000);
    const hold = reviewOf(again);
    if (hold === undefined || !String(hold.ask.prompt).includes("2 commits") || !String(hold.ask.prompt).includes(fixture.subjects[1])) {
      fail("reviewed-again", `after the revision the task is ${again?.status}, questions ${show(again?.holds ?? [])}`);
    } else {
      const accepted = await host.review({ verdict: "accepted" });
      check("answered", accepted === "ok", `the second accept was refused: ${accepted}`);
    }
    const done = await host.until(host.task, isSettled, 30_000);
    over("the runs", seen.prompts);
    check("attempt-1", done?.attempts === 1, `the task is on attempt ${done?.attempts}; a revision spends no try`);
    check("completed", done?.status === "done" && done.output?.review === "accepted", `the task ended ${done?.status}, output ${show(done?.output ?? null)}`);
    check("two-runs", seen.prompts.length === 2, `${seen.prompts.length} harness runs`);
    check("same-session", seen.resumes[1] === seen.confirmed.get(1) && seen.resumes[1] != null, `the revision's run resumed ${show(seen.resumes[1])}; the first confirmed ${show(seen.confirmed.get(1))}`);
    check("the-words", (seen.prompts[1] ?? "").includes(fixture.words), "the revision's run's prompt doesn't carry the words");
    evidence(`across a restart, the words reached run 2 on attempt 1, resuming ${seen.resumes[1]}; reviewed again on 2 commits; accepted`);
  })
  .leg("cprime", "changes requested where no session was confirmed: try 1 fails, try 2's brief has the words", async ({ fail, check, over, evidence, defer }) => {
    const seen = fresh();
    const host = await open({ label: "cprime", slot: recorded(stub([commits(fixture.subjects[0]), commits(fixture.subjects[1])]).slot as never, seen, new Set([1])) });
    defer(() => host.close());
    const waiting = await host.until(host.task, isWaiting, 30_000);
    if (reviewOf(waiting) === undefined) return void fail("waits", `the task is ${waiting?.status}, not waiting on a review`);
    const sent = await host.review({ verdict: "revise", words: fixture.words });
    check("answered", sent === "ok", `the request for changes was refused: ${sent}`);
    const second = await host.until(host.task, (t) => (t?.attempts ?? 0) >= 2 && isWaiting(t), 30_000);
    over("the runs", seen.prompts);
    check("try-failed", second?.attempts === 2, `the task is on attempt ${second?.attempts}; with no session to continue, the revision fails try 1`);
    check("next-brief", (seen.prompts[1] ?? "").includes(fixture.words), "try 2's brief doesn't carry the words");
    evidence("no session confirmed, try 1 failed, try 2's brief had the words");
  })
  .leg("d", "a run with no commits completes with no review", async ({ check, over, evidence, defer }) => {
    const seen = fresh();
    const host = await open({ label: "d", slot: recorded(stub([undefined]).slot as never, seen) });
    defer(() => host.close());
    const done = await host.until(host.task, isWaiting, 30_000);
    over("the runs", seen.prompts);
    check("no-review", done?.status === "done" && done.output?.review === null && reviewOf(done) === undefined, `the task is ${done?.status}, output ${show(done?.output ?? null)}`);
    evidence("no commits, completed with review null");
  })
  .leg("e", "a failed run fails its try with no review", async ({ check, over, evidence, defer }) => {
    const seen = fresh();
    const host = await open({ label: "e", slot: recorded(stub([commits(fixture.subjects[0])], new Set([1])).slot as never, seen) });
    defer(() => host.close());
    const failed = await host.until(host.task, (t) => isSettled(t) || reviewOf(t) !== undefined || (t?.attempts ?? 0) >= 2, 30_000);
    over("the runs", seen.prompts);
    check("no-review", reviewOf(failed) === undefined, "a failed run waits on a review");
    check("try-failed", failed?.status === "pending" || failed?.status === "errored" || (failed?.attempts ?? 0) >= 2, `the task is ${failed?.status} on attempt ${failed?.attempts}`);
    evidence(`the failed run failed its try (${failed?.status}, attempt ${failed?.attempts}), no review`);
  })
  .leg("f", "at the host's deadline: completes with review deadline, no run; unset, it still waits past the sweeper's interval", async ({ check, over, evidence, defer }) => {
    const seen = fresh();
    const host = await open({ label: "f", userDeadlineMs: 1_500, slot: recorded(stub([commits(fixture.subjects[0])]).slot as never, seen) });
    defer(() => host.close());
    const done = await host.until(host.task, isSettled, 30_000);
    over("the runs", seen.prompts);
    check("deadline", done?.status === "done" && done.output?.review === "deadline", `the task is ${done?.status}, output ${show(done?.output ?? null)}`);
    check("no-run", seen.prompts.length === 1, `${seen.prompts.length} harness runs`);
    await host.close();
    const unset = fresh();
    const open2 = await open({ label: "f-unset", slot: recorded(stub([commits(fixture.subjects[0])]).slot as never, unset) });
    defer(() => open2.close());
    await open2.until(open2.task, isWaiting, 30_000);
    await sleep(2_000);
    const still = await open2.task();
    check("no-deadline", reviewOf(still) !== undefined && unset.prompts.length === 1, `with no deadline set, the task is ${still?.status} after ten sweeps, ${unset.prompts.length} runs`);
    evidence(`at the host's deadline, completed with review "deadline", no run; with none, still waiting after ten sweeps`);
  })
  .leg("g", "cancelled while it waits: no run, the commit and the kept file stay", async ({ check, over, evidence, defer }) => {
    const seen = fresh();
    const kept = `kept ${RUN_STAMP}\n`;
    const host = await open({
      label: "g",
      slot: recorded(
        stub([
          (run) => {
            commits(fixture.subjects[0])(run);
            const project = join(dirname(run.cwd), "project");
            if (existsSync(project)) writeFileSync(join(project, "notes.md"), kept);
          },
        ]).slot as never,
        seen,
      ),
    });
    defer(() => host.close());
    const waiting = await host.until(host.task, isWaiting, 30_000);
    check("waits", reviewOf(waiting) !== undefined, `the task is ${waiting?.status}`);
    const cancelled = await host.act(taskActionName("updateTask", CONVERSATION_BOARD_COLLECTION), { id: host.taskId, status: "cancelled" });
    check("cancelled", cancelled.output?.ok === true, `the cancel was refused: ${show(cancelled.output ?? cancelled.error)}`);
    const done = await host.until(host.task, (t) => t?.status === "cancelled" && (t.holds ?? []).length === 0, 10_000);
    await sleep(1_000);
    over("the runs", seen.prompts);
    check("closed", done?.status === "cancelled" && (done.holds ?? []).length === 0, `the task is ${done?.status} with questions ${show(done?.holds ?? [])}`);
    check("no-run", seen.prompts.length === 1, `${seen.prompts.length} runs after the cancel`);
    check("branch-commit", lastSubject(seen.cwds[0]) === fixture.subjects[0], `the checkout's last commit is ${show(lastSubject(seen.cwds[0]))}`);
    const stored = Object.entries(await host.lab.stored("org")).filter(([key]) => key.includes("project-files/") && key.endsWith("notes.md"));
    if (seen.cwds[0] !== undefined && existsSync(join(dirname(seen.cwds[0]), "project"))) check("kept-files", stored.length > 0, "the run's kept file is not saved");
    check("item-closed", (await host.itemOf()) === undefined, "the cancelled task's Inbox item is still listed");
    evidence(`cancelled while it waited; the review closed, no run, the commit on its branch, ${stored.length} kept file(s) saved`);
  })
  .leg("h", "the option off: completes with no review, as before", async ({ check, over, evidence, defer }) => {
    const seen = fresh();
    const host = await open({ label: "h", reviewChanges: false, slot: recorded(stub([commits(fixture.subjects[0])]).slot as never, seen) });
    defer(() => host.close());
    const done = await host.until(host.task, isWaiting, 30_000);
    over("the runs", seen.prompts);
    check("as-before", done?.status === "done" && done.output?.review === null, `the task is ${done?.status}, output ${show(done?.output ?? null)}`);
    evidence("without the option, completed with review null");
  })
  .run();
