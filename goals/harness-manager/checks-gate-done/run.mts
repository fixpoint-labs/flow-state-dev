/**
 * Goal check — harness-manager › a run is done only when its checks pass.
 *
 * harness-manager on a real engine, a real task board with fenced settlement,
 * a real git checkout cut from a scratch repository, and real check commands.
 * Only the harness is a stub, scripted per leg to commit a change the check
 * rejects, the fix, or a run stopped at its limit. The check is the scratch
 * repository's own `node check.mjs`: red, printing the fixture's marker, until
 * `state.txt` holds the fixture's good state.
 *
 * Built on the goal DSL. Legs (`GOAL_LEGS=a,b,c,d,e`; unset runs all; a and b
 * share one host, which either opens):
 *
 *   a   run 1 commits code the check rejects: the task is not done after
 *       attempt 1, and the run record holds the command, exit 3 and a tail
 *       with the marker
 *   b   attempt 2's brief carries that tail; run 2 commits the fix and the
 *       task waits on review with `data.checks` 1 of 1 passed
 *   c   a run that stopped at its limit runs no command
 *   d   a command past `timeoutMs` is stopped, recorded as timed out, and
 *       the attempt is not done
 *   e   `harnessSessionFlow` with `verify`: a red check is on the turn's
 *       record, and the turn is not failed
 *
 * Controls (`GOAL_CONTROL`): `no-checks` (the helper hands the phase back
 * unchanged) must FAIL `a:not-done`; `drop-reason` (the manager ignores the
 * verdict's reason) must FAIL `b:brief-has-tail`. Each is a scratch patch
 * applied as the code loads, printed by the run, and refused when it never
 * reached the code. `--list` prints them.
 *
 * Run: pnpm tsx goals/harness-manager/checks-gate-done/run.mts
 */
process.env.FSDEV_TRACE_OBSERVABILITY = "0";
delete process.env.FSDEV_DEFAULT_MODEL;

import type { HarnessFeeds } from "@flow-state-dev/core/harness";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { DEFAULT_ORG_ID, defineFlow, dispatcher, handler } from "@flow-state-dev/core";
import { harnessRunHandleSchema, harnessRunInputSchema } from "@flow-state-dev/core/harness";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { defineTaskCollection, type SuspensionHold, type Task } from "@flow-state-dev/orchestration/tasks";
import { taskBoard } from "@flow-state-dev/orchestration/task-board";
import { taskSettledEntry } from "@flow-state-dev/orchestration";
import {
  commandCheck,
  harnessManager,
  harnessSessionFlow,
  harnessTaskInputSchema,
  runOwnerClaimOrder,
  runTopic,
  type HarnessSessionState,
  type ModeSpec,
} from "@flow-state-dev/harness-manager";
import { harnessTaskId } from "@flow-state-dev/harness-manager/checkout";
import { RUN_STAMP, goalTmpDir, loadFixture } from "../../lib/index.mts";
import { goal } from "../../lib/goal.mts";

interface Fixture {
  marker: string;
  goodState: string;
  verifyMarker: string;
}
const fixture = loadFixture<Fixture>(import.meta.url);

const SCRATCH = goalTmpDir("checks-gate-done");
const MANAGER = "packages/harness-manager/src/manager.ts";
const COMMAND_CHECK = "packages/harness-manager/src/command-check.ts";

const show = (value: unknown) => JSON.stringify(value);
const git = (cwd: string, ...args: string[]) => execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd, stdio: "pipe" });

// ---- the scratch repository: its check is red until state.txt holds the good state ---

function scratchRepo(label: string): string {
  const repo = join(SCRATCH, `${label}-${RUN_STAMP}`, "repo");
  mkdirSync(repo, { recursive: true });
  git(repo, "init", "-q", "--initial-branch=main", ".");
  writeFileSync(
    join(repo, "check.mjs"),
    `import { readFileSync } from "node:fs";\n` +
      `let s = ""; try { s = readFileSync("state.txt", "utf8").trim(); } catch {}\n` +
      `if (s !== ${JSON.stringify(fixture.goodState)}) { console.error(${JSON.stringify(fixture.marker)} + ": state is " + JSON.stringify(s)); process.exit(3); }\n` +
      `console.log("all good");\n`,
  );
  writeFileSync(join(repo, "hang.mjs"), "setInterval(() => {}, 1000);\n");
  git(repo, "add", ".");
  git(repo, "commit", "-q", "-m", "the project and its check");
  return repo;
}

// ---- the stub harness: commits per its script, records each prompt -----------------

type Step = "breaks" | "fixes" | "stops-at-limit";

function stub(script: Step[], prompts: string[]) {
  return (feeds: HarnessFeeds): HarnessBlock =>
    handler({
      name: "goal-stub-harness",
      inputSchema: harnessRunInputSchema,
      outputSchema: harnessRunHandleSchema,
      execute: async (input, ctx) => {
        const n = prompts.length + 1;
        prompts.push(input.prompt);
        const step = script[n - 1] ?? "breaks";
        const cwd = await feeds.cwd(ctx as never);
        await feeds.onSession(`sess_${n}`, ctx as never);
        writeFileSync(join(cwd, "state.txt"), step === "fixes" ? `${fixture.goodState}\n` : "broken\n");
        git(cwd, "add", "state.txt");
        git(cwd, "commit", "-q", "-m", `Step ${n}`);
        return {
          source: "stub/goal",
          status: "completed" as const,
          sessionId: `sess_${n}`,
          url: null,
          dispatchedAt: Date.now(),
          outcome: step === "stops-at-limit" ? ("stopped-at-limit" as const) : ("finished" as const),
          finalMessage: "done",
          usage: null,
          cost: null,
        };
      },
    }) as unknown as HarnessBlock;
}

// ---- the host: one manager, one board, one task ------------------------------------

const BOARD = "goal.checks";
const ORG = "org_goal_checks";
const USER = "alice";
const ISSUE = "FIX-1";
const PHASE = "implement";
const TASK = harnessTaskId(ISSUE, PHASE);

async function open(options: { label: string; script: Step[]; commands: string[]; timeoutMs: number; reviewChanges?: boolean }) {
  const repo = scratchRepo(options.label);
  const prompts: string[] = [];
  const base: ModeSpec = {
    name: PHASE,
    instructions: (run) =>
      [`Work on ${run.issue}.`, ...(run.feedback === undefined ? [] : ["# Why the last attempt stopped", run.feedback])].join("\n\n"),
    doneWhen: { check: (run) => run.stopReport === "finished" },
  };
  const ledger = defineTaskCollection({ id: BOARD, scope: "org" as const, stateSchema: harnessTaskInputSchema });
  const manager = harnessManager({
    boardCollectionId: BOARD,
    boardCollection: ledger,
    tenant: undefined,
    mode: commandCheck(base, { commands: options.commands, timeoutMs: options.timeoutMs }),
    workspace: localRepoWorkspaceHost({ root: join(repo, "..", "checkouts"), repo, baseRef: "main", provisionTimeoutMs: 20_000 }),
    runTimeoutMs: 30_000,
    ownership: { pollMs: 25 },
    harness: stub(options.script, prompts),
    ...(options.reviewChanges === true ? { reviewChanges: true } : {}),
  });
  const board = taskBoard({
    name: "goal-board",
    boardId: "goal-board",
    mode: "delegation",
    collection: ledger,
    concurrency: 1,
    claimOrder: runOwnerClaimOrder(),
    workers: { coder: dispatcher({ name: "goal-board-dispatch", action: "work", session: "per-task" }) },
  });
  const seed = handler({
    name: "goal-seed",
    inputSchema: z.object({}),
    outputSchema: z.object({ id: z.string() }),
    uses: [board.mixin],
    execute: async (_input, ctx) => {
      const tasks = (ctx as { fns: Record<string, any> }).fns["goal-board"];
      if ((await tasks.getTask(TASK)) === undefined) {
        await tasks.createTask({ id: TASK, goal: "the feature", input: { issue: ISSUE, phase: PHASE }, assignee: "coder", maxAttempts: 2 });
      }
      return { id: TASK };
    },
  });
  const heard = taskSettledEntry({ block: handler({ name: "goal-heard", inputSchema: z.unknown(), outputSchema: z.unknown(), execute: () => ({}) }) });
  const flow = defineFlow({
    kind: "checks-goal",
    actions: { seed: { block: seed }, drain: { block: board.drain } },
    internal: { actions: { onTaskSettled: heard } },
    task: { actions: { work: { block: manager } } },
  } as never)({ id: "checks-goal" } as never);
  const state = createFlowState({
    flows: [flow],
    stores: { goal: { primary: inMemoryStores() } },
    defaultProfile: "goal",
    dispatchDrainTimeoutMs: 60_000,
    durable: true,
  } as never);
  const runtime = async () => (state as unknown as { getRuntime(): Promise<{ stores: any; runtimeConfig: object }> }).getRuntime();
  const act = async (action: string) => {
    const rt = await runtime();
    return runAction({ flow, actionName: action, input: {}, userId: USER, orgId: ORG, sessionId: `s_${USER}`, stores: rt.stores, runtimeConfig: { ...rt.runtimeConfig } } as never);
  };
  const task = async (): Promise<Task> => (await (await runtime()).stores.resourceState.get("org", ORG, `${BOARD}/${TASK}`))?.state as Task;
  const record = async (): Promise<any> =>
    (await (await runtime()).stores.resourceState.get("user", `${USER}:~org:${ORG}`, `runs/${runTopic(BOARD, ISSUE, PHASE)}`))?.state;
  const until = async (predicate: (t: Task) => boolean, what: string, ms = 45_000): Promise<Task> => {
    const deadline = Date.now() + ms;
    for (;;) {
      const current = await task();
      if (current !== undefined && predicate(current)) return current;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}; the task is ${show(current)}`);
      await new Promise((r) => setTimeout(r, 25));
    }
  };
  const review = (t: Task) => t.holds?.find((h): h is SuspensionHold => h.source.kind === "suspension" && h.ask.kind === "review");
  const suspension = async (hold: SuspensionHold) =>
    (await (await runtime()).stores.suspensions.get(hold.source.requestId, hold.source.suspensionId)) as { data?: any } | null;
  await state.getRouter();
  await act("seed");
  await act("drain");
  return { act, task, record, until, review, suspension, prompts, dispose: () => state.dispose() };
}

/** Wait for the first try to come back to the board. */
const backOnBoard = (t: Task) => t.status === "queued" && t.attempts === 1;

// ---- the session leg: `verify` on a turn ------------------------------------------

async function sessionTurn(): Promise<{ error: unknown; turn: any }> {
  const dir = join(SCRATCH, `session-${RUN_STAMP}`);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, "red.mjs"), `console.error(${JSON.stringify(fixture.verifyMarker)}); process.exit(1);`);
  const stores = createInMemoryStores();
  const now = Date.now();
  const sessionId = "s-verify";
  await stores.session.set(
    sessionId,
    { id: sessionId, flowKind: "verify-goal", userId: "u", orgId: DEFAULT_ORG_ID, metadata: undefined, latestRequestId: undefined, state: { model: "stub" }, version: 0, createdAt: now, updatedAt: now, journal: [] } as never,
    "any" as never,
  );
  const agent = () =>
    handler({
      name: "goal-session-harness",
      inputSchema: z.object({ prompt: z.string() }),
      execute: async () => ({ source: "stub/goal", status: "completed", sessionId: null, url: null, dispatchedAt: 0, outcome: "finished", finalMessage: null }),
    }) as unknown as HarnessBlock;
  const result = (await runAction({
    flow: harnessSessionFlow({
      kind: "verify-goal",
      workspace: { provision: async () => dir, locate: () => dir, branch: () => null },
      agent,
      verify: { commands: ["node red.mjs"], timeoutMs: 20_000 },
    }),
    actionName: "turn",
    input: { prompt: "change it" },
    userId: "u",
    orgId: DEFAULT_ORG_ID,
    sessionId,
    stores,
    runtimeConfig: {},
  } as never)) as { error?: unknown };
  const state = (await stores.session.get(sessionId))?.state as HarnessSessionState;
  return { error: result.error, turn: Object.values(state.turns ?? {})[0] };
}

// ---- the legs ----------------------------------------------------------------------

await goal("harness-manager › a run is done only when its checks pass", { model: "n/a" })
  // `commandCheck` hands the phase back unchanged.
  .control("no-checks", {
    legs: ["a"],
    mustFail: ["a:not-done"],
    // With no check the run records none.
    alsoRed: ["a:recorded"],
    patches: [{ module: COMMAND_CHECK, from: String.raw`  const own = mode\.doneWhen\.timeoutMs \?\? NETWORK_CALL_TIMEOUT_MS;`, to: "  return mode;\n  const own = 0;" }],
  })
  // The manager ignores the verdict's reason.
  .control("drop-reason", {
    legs: ["b"],
    mustFail: ["b:brief-has-tail"],
    patches: [{ module: MANAGER, from: String.raw`notDoneReason = verdict\.done \? undefined : verdict\.reason;`, to: "notDoneReason = undefined;" }],
  })
  .setup(({ defer }) => {
    defer(() => rmSync(SCRATCH, { recursive: true, force: true }));
    // Legs a and b read one host: run 1 breaks the check, run 2 fixes it.
    let ab: Promise<{ host: Awaited<ReturnType<typeof open>>; after: Task }> | undefined;
    const attempted = () =>
      (ab ??= (async () => {
        const host = await open({ label: "ab", script: ["breaks", "fixes"], commands: ["node check.mjs"], timeoutMs: 20_000, reviewChanges: true });
        defer(() => host.dispose());
        const after = await host.until((t) => backOnBoard(t) || t.status === "done" || t.status === "waiting" && host.review(t) !== undefined, "attempt 1 to settle");
        return { host, after };
      })());
    return { attempted };
  })
  .leg("a", "run 1 commits code the check rejects: not done after attempt 1, and the run record holds the command, exit 3 and the tail", async ({ attempted, check, fail, evidence }) => {
    const { host, after } = await attempted();
    // a: the run's code fails the check, so attempt 1 is not done.
    check("not-done", backOnBoard(after), `attempt 1 settled as ${after.status} (attempts ${after.attempts}), not back on the board`);
    const red = (await host.record())?.checks;
    if (!(Array.isArray(red) && red[0]?.command === "node check.mjs" && red[0]?.exitCode === 3)) fail("recorded", `the run record's checks are ${show(red)}`);
    else if (check("tail", String(red[0].tail).includes(fixture.marker), `the recorded tail lacks the marker: ${show(red[0].tail)}`)) {
      evidence("attempt 1 not done; run record: `node check.mjs` exit 3, tail has the marker");
    }
  })
  .leg("b", "attempt 2's brief carries that tail; run 2 commits the fix and waits on review with checks 1 of 1 passed", async ({ attempted, check, evidence }) => {
    const { host, after } = await attempted();
    // Attempt 1 never came back to the board: leg a names why.
    if (!backOnBoard(after)) return;
    await host.act("drain");
    const held = await host.until((t) => t.attempts === 2 && host.review(t) !== undefined, "attempt 2's review");
    const brief = host.prompts[1] ?? "";
    check("brief-has-tail", brief.includes("`node check.mjs` exited 3") && brief.includes(fixture.marker), `attempt 2's brief lacks the command or its output: ${show(brief.slice(0, 400))}`);
    const data = (await host.suspension(host.review(held)!))?.data;
    const checks = data?.checks;
    check("review-checks", Array.isArray(checks) && checks.length === 1 && checks[0]?.exitCode === 0, `the review's data.checks is ${show(checks)}`);
    check("review-prompt", host.review(held)!.ask.prompt.includes("Checks 1/1 passed."), `the review's prompt: ${show(host.review(held)!.ask.prompt)}`);
    evidence("attempt 2's brief named the command and carried the marker; review data.checks 1/1 passed");
  })
  .leg("c", "a run that stopped at its limit runs no command", async ({ check, evidence, defer }) => {
    const host = await open({ label: "c", script: ["stops-at-limit"], commands: ["node check.mjs"], timeoutMs: 20_000 });
    defer(() => host.dispose());
    await host.until(backOnBoard, "attempt 1 back on the board");
    const checks = (await host.record())?.checks;
    if (check("no-command", checks == null, `a run stopped at its limit ran checks: ${show(checks)}`)) evidence("a run stopped at its limit ran no command");
  })
  .leg("d", "a command past timeoutMs is stopped, recorded as timed out, and the attempt is not done", async ({ check, evidence, defer }) => {
    const host = await open({ label: "d", script: ["fixes"], commands: ["node hang.mjs", "node check.mjs"], timeoutMs: 1_500 });
    defer(() => host.dispose());
    const after = await host.until((t) => backOnBoard(t) || t.status === "done", "attempt 1 to settle");
    const checks = (await host.record())?.checks;
    check("not-done", backOnBoard(after), `a check past its budget settled the task ${after.status}`);
    if (check("timed-out", checks?.[0]?.timedOut === true && checks?.[1]?.skipped === true, `the run record's checks are ${show(checks)}`)) {
      evidence("`node hang.mjs` stopped at 1.5 s and recorded timed out, the next skipped; not done");
    }
  })
  .leg("e", "harnessSessionFlow with verify: a red check is on the turn's record, and the turn is not failed", async ({ check, evidence }) => {
    const { error, turn } = await sessionTurn();
    check("turn-stands", error === undefined, `a red check failed the turn: ${show(error)}`);
    const checks = turn?.checks;
    if (check("on-the-turn", checks?.[0]?.exitCode === 1 && String(checks[0].tail).includes(fixture.verifyMarker), `the turn's checks are ${show(checks)}`)) {
      evidence("a red verify check is on the turn's record, and the turn stands");
    }
  })
  .run();
