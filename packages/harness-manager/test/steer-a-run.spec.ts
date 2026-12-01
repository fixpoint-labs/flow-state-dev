/**
 * Steering a coding run (FIX-2086), in process: a real `createFlowState`, a
 * real board, real fenced settlement and a real git checkout. Only the
 * harness is a stub, and it records what each step was handed.
 */
import type { HarnessFeeds } from "@flow-state-dev/core/harness";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { afterAll, describe, expect, it } from "vitest";
import { heard } from "./heard";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { z } from "zod";
import { defineFlow, dispatcher, handler } from "@flow-state-dev/core";
import { HARNESS_ACCESS_LEVELS, harnessRunHandleSchema, harnessRunInputSchema } from "@flow-state-dev/core/harness";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import {
  defineTaskCollection,
  getOrCreateTaskCollection,
  resolveResourceCollection,
  type Task,
} from "@flow-state-dev/orchestration/tasks";
import { taskBoard } from "@flow-state-dev/orchestration/task-board";
import {
  harnessManager,
  harnessSessionDoor,
  harnessTalkTurn,
  harnessTaskInputSchema,
  runOwnerClaimOrder,
  STEER_POLL_MS,
} from "../src";
import { MAX_STEERS } from "@flow-state-dev/orchestration/internal";
import { harnessTaskId } from "../src/workspace";
import { seedRepo } from "./fixtures";

const BOARD_ID = "eng.feature.work";
const ORG_ID = "org_steer";
const ALICE = "alice";
const ISSUE = "FIX-1";
const PHASE = "implement";
const TASK_ID = harnessTaskId(ISSUE, PHASE);
const FOLLOW_UP_ID = `${TASK_ID}-f1`;

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

/**
 * What one harness step does: work until stopped, work 400 ms and finish,
 * finish at once, work 1.5 s and finish without ever confirming a session, or
 * work just past one steer poll and finish, or fail at once.
 */
type Step =
  /** Writes `notes.md` in its checkout, then works until stopped (a plan harness's leak). */
  | "writes-until-stopped"
  /** Removes `notes.md` again, then finishes. */
  | "reverts"
  | "until-stopped"
  | "finish-later"
  | "finished"
  | "no-session-later"
  | "finish-past-a-poll"
  | "throws"
  | "steerable"
  | "ends-while-taking";

/**
 * How a `steerable` step's run answers each line handed to it live, in order
 * (FIX-2254): took it, refused it, or never answered before it was stopped.
 */
type LiveAnswer = "delivered" | "refused" | "never";

/** A `steerable` step's live steer: what it was handed, and how it answers. */
interface Live {
  answers: LiveAnswer[];
  /** How many lines the step works until it has been handed. */
  lines: number;
  handed: string[];
  /**
   * For `ends-while-taking`: resolves once a live take has written the row
   * and is still on its way back, the moment that step withdraws and ends.
   */
  takeWritten?: Promise<void>;
}

interface SeenStep {
  prompt: string;
  resume: string | null;
  session: string;
  request: string;
  /** The checkout the step ran in, and whether its lock was held while it ran. */
  cwd: string;
  locked: boolean;
  /** The git dirs the step was fed, for a sandboxed harness. */
  gitDirs: readonly string[] | null;
}

function stubHarness(
  script: Step[],
  seen: SeenStep[],
  started: () => void,
  whenStopped: Array<() => Promise<void>> = [],
  live: Live = { answers: [], lines: 1, handed: [] },
  declares?: boolean,
) {
  return (feeds: HarnessFeeds): HarnessBlock =>
    Object.assign(handler({
      name: "stub-harness",
      inputSchema: harnessRunInputSchema,
      outputSchema: harnessRunHandleSchema,
      execute: async (input, ctx) => {
        const resume = await feeds.resume(ctx as never);
        const step = script[seen.length] ?? "finished";
        const session = resume ?? `sess_${seen.length + 1}`;
        const cwd = await feeds.cwd(ctx as never);
        seen.push({
          prompt: input.prompt,
          resume,
          session,
          request: (ctx as { request: { identity: { id: string } } }).request.identity.id,
          cwd,
          locked: existsSync(`${cwd}.lock`),
          gitDirs: (await feeds.gitDirs?.(ctx as never)) ?? null,
        });
        if (step === "throws") throw new Error("the harness failed");
        if (step === "writes-until-stopped") writeFileSync(join(cwd, "notes.md"), "a plan\n");
        if (step === "reverts") rmSync(join(cwd, "notes.md"), { force: true });
        if (step !== "no-session-later") await feeds.onSession(session, ctx as never);
        started();
        const handle = {
          source: "stub/test",
          status: "completed" as const,
          sessionId: session,
          url: null,
          dispatchedAt: Date.now(),
          outcome: "finished" as const,
          finalMessage: "done",
          usage: null,
          cost: null,
        };
        if (step === "until-stopped" || step === "writes-until-stopped") {
          // Works until its signal fires; its rejection is its process having exited.
          const signal = (ctx as { signal: AbortSignal }).signal;
          await new Promise<void>((resolve) => {
            if (signal.aborted) return resolve();
            signal.addEventListener("abort", () => resolve(), { once: true });
          });
          // What happens to the task while the stopped process exits.
          await whenStopped.shift()?.();
          throw new DOMException("Aborted", "AbortError");
        }
        if (step === "steerable") {
          // Offers a live steer and works until it has been handed its lines,
          // then finishes, withdrawing the offer first, as a harness does.
          const signal = (ctx as { signal: AbortSignal }).signal;
          let reached = () => {};
          const enough = new Promise<void>((resolve) => (reached = resolve));
          feeds.onSteerable?.((text) => {
            live.handed.push(text);
            if (live.handed.length >= live.lines) reached();
            const answer = live.answers.shift() ?? "delivered";
            return answer === "never" ? new Promise(() => {}) : Promise.resolve(answer);
          }, ctx as never);
          const stopped = new Promise<void>((resolve) => signal.addEventListener("abort", () => resolve(), { once: true }));
          await Promise.race([enough, stopped, new Promise((resolve) => setTimeout(resolve, 8_000))]);
          // A moment for a refusal's stop to land, as a turn that is still running would.
          await Promise.race([stopped, new Promise((resolve) => setTimeout(resolve, 300))]);
          feeds.onSteerable?.(null, ctx as never);
          if (signal.aborted) throw new DOMException("Aborted", "AbortError");
        }
        if (step === "ends-while-taking") {
          // Offers a live steer, then ends the moment a take of it has written
          // the row, before that take is back to hand the line over.
          feeds.onSteerable?.((text) => {
            live.handed.push(text);
            return Promise.resolve("delivered");
          }, ctx as never);
          await live.takeWritten;
          feeds.onSteerable?.(null, ctx as never);
        }
        if (step === "finish-later") await new Promise((resolve) => setTimeout(resolve, 400));
        if (step === "finish-past-a-poll") await new Promise((resolve) => setTimeout(resolve, STEER_POLL_MS + 150));
        if (step === "no-session-later") {
          // Its process exits when its signal fires, like any harness that stops on abort.
          const signal = (ctx as { signal: AbortSignal }).signal;
          const aborted = await new Promise<boolean>((resolve) => {
            const timer = setTimeout(() => resolve(false), 1_500);
            signal.addEventListener("abort", () => (clearTimeout(timer), resolve(true)), { once: true });
          });
          if (aborted) throw new DOMException("Aborted", "AbortError");
        }
        return handle;
      },
    }), declares === undefined ? {} : { stopsOnAbort: declares }) as unknown as HarnessBlock;
}

/**
 * `stopsOnAbort` is the manager's option, absent when not given; `declares`
 * is the harness block's own `stopsOnAbort` (FIX-2312), unstamped when not given.
 */
function host(options: { script: Step[]; stopsOnAbort?: boolean; declares?: boolean; live?: Omit<Live, "handed">; plan?: true }) {
  const dir = mkdtempSync(join(tmpdir(), "harness-manager-steer-"));
  dirs.push(dir);
  const sourceRepo = join(dir, "repo");
  mkdirSync(sourceRepo, { recursive: true });
  seedRepo(sourceRepo);

  const ledger = defineTaskCollection({ id: BOARD_ID, scope: "org" as const, stateSchema: harnessTaskInputSchema });
  const seen: SeenStep[] = [];
  const live: Live = { answers: [], lines: 1, ...options.live, handed: [] };
  const starts: Array<() => void> = [];
  const started = () => starts.shift()?.();
  const stepStarted = () => new Promise<void>((resolve) => starts.push(resolve));
  // Run inside the phase's done-condition, one per call: what lands while the verdict is read.
  const duringVerdict: Array<() => Promise<void>> = [];
  const whenStopped: Array<() => Promise<void>> = [];
  const manager = harnessManager({
    boardCollectionId: BOARD_ID,
    boardCollection: ledger,
    tenant: undefined,
    mode: {
      name: PHASE,
      instructions: async (run) => `Work on ${run.issue}, attempt ${run.attempt}.`,
      doneWhen: {
        check: async () => {
          await duringVerdict.shift()?.();
          return true;
        },
      },
    },
    workspace: localRepoWorkspaceHost({ root: join(dir, "checkouts"), repo: sourceRepo, baseRef: "main", provisionTimeoutMs: 10_000 }),
    runTimeoutMs: 20_000,
    ownership: { pollMs: 25 },
    ...(options.stopsOnAbort === undefined ? {} : { stopsOnAbort: options.stopsOnAbort }),
    harness:
      options.plan === true
        ? (feeds) => Object.assign(stubHarness(options.script, seen, started, whenStopped, live, options.declares)(feeds), { enforcesAccess: HARNESS_ACCESS_LEVELS })
        : stubHarness(options.script, seen, started, whenStopped, live, options.declares),
    // A plan harness: its own level is read-only, and its turns are checked for writes.
    ...(options.plan === true ? { harnessAccess: "read-only" as const } : {}),
  });
  const board = taskBoard({
    name: "steer-board",
    boardId: "steer-board",
    mode: "delegation",
    collection: ledger,
    concurrency: 1,
    claimOrder: runOwnerClaimOrder(),
    workers: { coder: dispatcher({ name: "steer-board-dispatch", action: "work", session: "per-task" }) },
  });
  const seed = handler({
    name: "steer-seed",
    inputSchema: z.object({}),
    outputSchema: z.object({ id: z.string() }),
    uses: [board.capability],
    execute: async (_input, ctx) => {
      const tasks = (ctx as { cap: Record<string, any> }).cap["steer-board"];
      if ((await tasks.getTask(TASK_ID)) === undefined) {
        await tasks.createTask({ id: TASK_ID, goal: "the feature", input: { issue: ISSUE, phase: PHASE }, assignee: "coder", maxAttempts: 3 });
      }
      return { id: TASK_ID };
    },
  });
  // A steer from the person, as `updateTask({ message })` writes one.
  const steer = handler({
    name: "steer-write",
    inputSchema: z.object({ message: z.string() }),
    outputSchema: z.unknown(),
    uses: [board.capability],
    execute: async (input, ctx) => {
      const tasks = await getOrCreateTaskCollection({
        ctx: ctx as never,
        backing: "resource",
        collectionId: BOARD_ID,
        collection: resolveResourceCollection(ctx as never, BOARD_ID)!,
      });
      return tasks.steer!(TASK_ID, { message: input.message, from: "user", by: ALICE });
    },
  });
  const cancel = handler({
    name: "steer-cancel",
    inputSchema: z.object({}),
    outputSchema: z.unknown(),
    uses: [board.capability],
    execute: async (_input, ctx) => {
      const tasks = await getOrCreateTaskCollection({
        ctx: ctx as never,
        backing: "resource",
        collectionId: BOARD_ID,
        collection: resolveResourceCollection(ctx as never, BOARD_ID)!,
      });
      return tasks.cancel(TASK_ID);
    },
  });
  // A follow-up of the task, held so no drain starts it: it waits, unclaimed, with no run link.
  const followUp = handler({
    name: "steer-follow-up",
    inputSchema: z.object({}),
    outputSchema: z.unknown(),
    uses: [board.capability],
    execute: async (_input, ctx) => {
      const tasks = (ctx as { cap: Record<string, any> }).cap["steer-board"];
      await tasks.createTask({ id: FOLLOW_UP_ID, goal: "the follow-up", input: { issue: ISSUE, phase: PHASE }, assignee: "coder", followUpOf: TASK_ID, held: true });
      return { id: FOLLOW_UP_ID };
    },
  });
  // The follow-up let go, as starting it from the board does: the next drain runs it.
  const releaseFollowUp = handler({
    name: "steer-release-follow-up",
    inputSchema: z.object({}),
    outputSchema: z.unknown(),
    uses: [board.capability],
    execute: async (_input, ctx) => {
      const tasks = await getOrCreateTaskCollection({
        ctx: ctx as never,
        backing: "resource",
        collectionId: BOARD_ID,
        collection: resolveResourceCollection(ctx as never, BOARD_ID)!,
      });
      return tasks.release(FOLLOW_UP_ID);
    },
  });
  const doorBoard = async (ctx: BlockContext) => ({
    tasks: await getOrCreateTaskCollection({
      ctx,
      backing: "resource",
      collectionId: BOARD_ID,
      collection: resolveResourceCollection(ctx, BOARD_ID)!,
    }),
    runOf: () => ({ issue: ISSUE, mode: { name: PHASE } }),
  });
  // The coding flow's own door: a line in the run's session.
  const message = harnessSessionDoor({
    name: "steer-host",
    uses: [board.capability],
    harness: stubHarness(options.script, seen, started),
    board: doorBoard,
  });
  // The door's talk half on its own, as a coder runs it for a message (FIX-2160).
  const talk = harnessTalkTurn({
    name: "steer-host-talk",
    uses: [board.capability],
    harness: stubHarness(options.script, seen, started),
    board: doorBoard,
  });
  const flow = defineFlow({
    kind: "steer-host",
    actions: { seed: { block: seed }, drain: { block: board.drain }, steer: { block: steer }, cancel: { block: cancel }, followUp: { block: followUp }, releaseFollowUp: { block: releaseFollowUp }, message, talk: { block: talk } },
    internal: { actions: { ...heard } },
    task: { actions: { work: { block: manager } } },
  } as never)({ id: "steer-host" } as never);
  const state = createFlowState({
    flows: [flow],
    stores: { test: { primary: inMemoryStores() } },
    defaultProfile: "test",
    dispatchDrainTimeoutMs: 60_000,
  } as never);
  const runtime = async () => (state as unknown as { getRuntime(): Promise<{ stores: any; runtimeConfig: object }> }).getRuntime();

  const act = async (action: string, input: unknown = {}, sessionId = `s_${ALICE}`) => {
    const rt = await runtime();
    return (await runAction({
      flow,
      actionName: action,
      input,
      userId: ALICE,
      orgId: ORG_ID,
      sessionId,
      stores: rt.stores,
      runtimeConfig: { ...rt.runtimeConfig },
    } as never)) as { output?: any; error?: any };
  };
  const row = async (id = TASK_ID): Promise<Task> =>
    (await (await runtime()).stores.resourceState.get("org", ORG_ID, `${BOARD_ID}/${id}`))?.state as Task;
  const until = async (predicate: (task: Task) => boolean, what: string, timeoutMs = 30_000, id = TASK_ID): Promise<Task> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const current = await row(id);
      if (current !== undefined && predicate(current)) return current;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}; row is ${JSON.stringify(current)}`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  /**
   * A steer written straight to the stored row, past the checks `steer`
   * makes: the only way a task holds more steers than `MAX_STEERS`.
   */
  const steerPastTheCap = async (n: number) => {
    const stores = (await runtime()).stores;
    const stored = await stores.resourceState.get("org", ORG_ID, `${BOARD_ID}/${TASK_ID}`);
    const steers = [...(stored.state.steers ?? []), { id: `raw_${n}`, message: `steer ${n}`, from: "user", by: ALICE, at: Date.now() }];
    await stores.resourceState.set("org", ORG_ID, `${BOARD_ID}/${TASK_ID}`, { ...stored.state, steers }, stored.version);
  };
  /** Another claim of the row, as a reclaim after a lapsed lease leaves it: the next attempt holds it. */
  const claimedAgain = async () => {
    const stores = (await runtime()).stores;
    const stored = await stores.resourceState.get("org", ORG_ID, `${BOARD_ID}/${TASK_ID}`);
    await stores.resourceState.set("org", ORG_ID, `${BOARD_ID}/${TASK_ID}`, { ...stored.state, attempts: stored.state.attempts + 1 }, stored.version);
  };
  return {
    act,
    row,
    until,
    runtime,
    steerPastTheCap,
    seen,
    live,
    stepStarted,
    duringVerdict,
    whenStopped,
    claimedAgain,
    dispose: () => state.dispose(),
  };
}

describe("a steer reaches a coding run", () => {
  it("stops a step on a harness that stops on abort, and the same request resumes the coding session with the steer", async () => {
    const h = host({ script: ["until-stopped", "finished"], stopsOnAbort: true });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      const steered = await h.act("steer", { message: "Use the v2 API instead." });
      expect(steered.output).toEqual({ outcome: "recorded" });
      const done = await h.until((t) => t.status === "completed", "the run to complete", 10_000 + STEER_POLL_MS);

      expect(h.seen).toHaveLength(2);
      // The next step resumes the session the stopped step confirmed, with the steer.
      expect(h.seen[1]).toMatchObject({ resume: "sess_1" });
      expect(h.seen[1]!.prompt).toContain("Use the v2 API instead.");
      expect(h.seen[1]!.prompt).toContain("stopped");
      expect(h.seen[0]!.prompt).not.toContain("Use the v2 API instead.");
      // The same request, on attempt 1: the stop used no attempt and settled nothing.
      expect(h.seen[1]!.request).toBe(h.seen[0]!.request);
      expect(done).toMatchObject({ attempts: 1 });
      expect(done.steers).toEqual([expect.objectContaining({ takenBy: 1 })]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-2878. A steer loops into another turn before the verdict: a later turn could undo the first's write.
  it("fails a plan run whose turn wrote before a steer stopped it, though the next turn put it back", async () => {
    const h = host({ script: ["writes-until-stopped", "reverts", "reverts", "reverts"], stopsOnAbort: true, plan: true });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;
      await h.act("steer", { message: "Look at the v2 API too." });
      // The attempt fails (a retry is owed, and this host drains no more) rather than complete.
      const ended = await h.until((t) => t.status !== "in_progress", "the attempt to end", 10_000 + STEER_POLL_MS);
      expect(ended.status, JSON.stringify(ended)).not.toBe("completed");
      expect(ended.feedback ?? ended.error).toMatch(/plan run wrote .*notes\.md/);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("stops a step on a harness that declares stopsOnAbort, with no manager option", async () => {
    const h = host({ script: ["until-stopped", "finished"], declares: true });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      await h.act("steer", { message: "Use the v2 API instead." });
      const done = await h.until((t) => t.status === "completed", "the run to complete", 10_000 + STEER_POLL_MS);

      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]!.prompt).toContain("Use the v2 API instead.");
      expect(h.seen[1]!.request).toBe(h.seen[0]!.request);
      expect(done).toMatchObject({ attempts: 1 });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("leaves a step running on a harness that declares stopsOnAbort when the manager is told not to stop", async () => {
    // The host's word wins: told off, the manager stops nothing for a steer.
    const h = host({ script: ["until-stopped", "finished"], stopsOnAbort: false, declares: true });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      await h.act("steer", { message: "Use the v2 API instead." });
      await new Promise((resolve) => setTimeout(resolve, 3 * STEER_POLL_MS));
      expect(h.seen).toHaveLength(1);
      expect((await h.row()).steers?.[0]?.takenBy).toBeUndefined();
      await h.act("cancel");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("waits for a step's own end on a harness that doesn't stop on abort, then runs the next step with the steer", async () => {
    const h = host({ script: ["finish-later", "finished"], stopsOnAbort: false });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      await h.act("steer", { message: "Add a changelog line." });
      const done = await h.until((t) => t.status === "completed", "the run to complete");

      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]).toMatchObject({ resume: "sess_1" });
      expect(h.seen[1]!.prompt).toContain("Add a changelog line.");
      expect(h.seen[1]!.prompt).not.toContain("stopped");
      expect(h.seen[1]!.request).toBe(h.seen[0]!.request);
      expect(done).toMatchObject({ attempts: 1 });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("runs one more step for a steer that lands while the verdict is read, on a board with no late-steer turn of its own", async () => {
    // This board names no turn for a late steer, so a steer the run never
    // took would be settled over: the manager takes it before it settles.
    const h = host({ script: ["finished", "finished"], stopsOnAbort: false });
    try {
      h.duringVerdict.push(async () => {
        await h.act("steer", { message: "Also bump the version." });
      });
      await h.act("seed");
      await h.act("drain");
      const done = await h.until((t) => t.status === "completed", "the run to complete");

      expect(h.seen).toHaveLength(2);
      expect(h.seen[0]!.prompt).not.toContain("Also bump the version.");
      expect(h.seen[1]!.prompt).toContain("Also bump the version.");
      expect(h.seen[1]).toMatchObject({ resume: "sess_1", request: h.seen[0]!.request });
      expect(done).toMatchObject({ attempts: 1 });
      expect(done.steers).toEqual([expect.objectContaining({ takenBy: 1 })]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it.each([
    ["cancelled", "the task is cancelled"],
    ["claimed again", "another attempt claims the task"],
  ] as const)("runs no more steps for a stopped step once its task is %s", async (what, _how) => {
    const h = host({ script: ["until-stopped", "finished", "finished"], stopsOnAbort: true });
    try {
      h.whenStopped.push(async () => {
        if (what === "cancelled") await h.act("cancel");
        else await h.claimedAgain();
      });
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      await h.act("steer", { message: "Use the v2 API instead." });
      await h.until((t) => (what === "cancelled" ? t.status === "cancelled" : t.attempts === 2), `the task ${what}`, 10_000 + STEER_POLL_MS);
      // Past a poll, a step and its follow-up: no step ran on a task this attempt no longer holds.
      await new Promise((resolve) => setTimeout(resolve, 2 * STEER_POLL_MS));

      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("stops polling the row when the step ends while a poll is still reading it", async () => {
    const h = host({ script: ["finish-past-a-poll"], stopsOnAbort: true });
    try {
      // Reads of the task, slowed while the step runs so the first poll
      // is mid-read when the step ends.
      const resourceState = (await h.runtime()).stores.resourceState;
      const get = resourceState.get.bind(resourceState);
      let slow = false;
      let reads = 0;
      resourceState.get = async (...args: [string, string, string]) => {
        if (args[2] === `${BOARD_ID}/${TASK_ID}`) {
          reads += 1;
          if (slow) await new Promise((resolve) => setTimeout(resolve, 400));
        }
        return get(...args);
      };
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;
      slow = true;
      setTimeout(() => (slow = false), STEER_POLL_MS + 100);
      await h.until((t) => t.status === "completed", "the run to complete", 10_000 + STEER_POLL_MS);

      // Two poll periods after the run: nothing reads its row.
      const after = reads;
      await new Promise((resolve) => setTimeout(resolve, 2.5 * STEER_POLL_MS));
      expect(reads - after).toBe(0);
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it(`fails the attempt rather than run a step for steers past the ${MAX_STEERS}th`, async () => {
    // Unreachable through \`steer\`: a task keeps at most MAX_STEERS steers and
    // each step takes one or follows a stop for one. A row written past that
    // still can't step a run for good.
    const h = host({ script: [], stopsOnAbort: false });
    try {
      for (let n = 1; n <= MAX_STEERS + 1; n += 1) h.duringVerdict.push(() => h.steerPastTheCap(n));
      await h.act("seed");
      await h.act("drain");
      const failed = await h.until((t) => t.status !== "in_progress" && t.feedback !== undefined, "the attempt to fail", 60_000);

      // Its first step and one per steer up to the cap, then the attempt fails
      // (and is retried), leaving the steer past the cap untaken.
      expect(failed).toMatchObject({ status: "pending", attempts: 1 });
      expect(failed.feedback).toContain(`already taken ${MAX_STEERS} steps for steers`);
      expect(h.seen).toHaveLength(MAX_STEERS + 1);
      expect(failed.steers!.filter((steer) => steer.takenBy === undefined).map((steer) => steer.id)).toEqual([`raw_${MAX_STEERS + 1}`]);
    } finally {
      await h.dispose();
    }
  }, 120_000);

  it("doesn't stop a step whose harness hasn't confirmed a session: the steer costs no attempt", async () => {
    const h = host({ script: ["no-session-later"], stopsOnAbort: true });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      await h.act("steer", { message: "Use the v2 API instead." });
      const done = await h.until((t) => t.status === "completed" || t.status === "errored", "the run to end", 10_000 + STEER_POLL_MS);

      expect(done).toMatchObject({ status: "completed", attempts: 1 });
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("carries a steer sent before the attempt started in its first prompt, and runs one step", async () => {
    const h = host({ script: ["finished"], stopsOnAbort: true });
    try {
      await h.act("seed");
      await h.act("steer", { message: "Keep the old flag." });
      await h.act("drain");
      const done = await h.until((t) => t.status === "completed", "the run to complete");

      expect(h.seen).toHaveLength(1);
      expect(h.seen[0]!.prompt).toContain("Keep the old flag.");
      expect(done).toMatchObject({ attempts: 1 });
    } finally {
      await h.dispose();
    }
  }, 60_000);
});

describe("a steer reaches a run that takes it live (FIX-2254)", () => {
  it.each([false, true])(
    "hands the steer into the running turn: one step, no stop, attempt 1, taken once (stopsOnAbort %s)",
    async (stopsOnAbort) => {
      const h = host({ script: ["steerable"], stopsOnAbort, live: { answers: ["delivered"], lines: 1 } });
      try {
        await h.act("seed");
        const first = h.stepStarted();
        await h.act("drain");
        await first;

        await h.act("steer", { message: "Use the v2 API instead." });
        const done = await h.until((t) => t.status === "completed", "the run to complete", 10_000 + STEER_POLL_MS);

        expect(h.live.handed).toHaveLength(1);
        expect(h.live.handed[0]).toContain("Use the v2 API instead.");
        // No second step: the turn in flight took the line.
        expect(h.seen).toHaveLength(1);
        expect(h.seen[0]!.prompt).not.toContain("Use the v2 API instead.");
        expect(done).toMatchObject({ attempts: 1 });
        expect(done.steers).toEqual([expect.objectContaining({ takenBy: 1, takenIn: expect.stringMatching(/^live:/) })]);
      } finally {
        await h.dispose();
      }
    },
    60_000,
  );

  it("sends a line the run refused to the next step, once, with the same words", async () => {
    const h = host({ script: ["steerable", "finished"], stopsOnAbort: false, live: { answers: ["refused"], lines: 1 } });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      await h.act("steer", { message: "Add a changelog line." });
      const done = await h.until((t) => t.status === "completed", "the run to complete", 10_000 + STEER_POLL_MS);

      expect(h.live.handed).toHaveLength(1);
      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]).toMatchObject({ resume: "sess_1", request: h.seen[0]!.request });
      expect(h.seen[1]!.prompt).toContain("Add a changelog line.");
      expect(h.seen[1]!.prompt.split("Add a changelog line.")).toHaveLength(2);
      expect(done).toMatchObject({ attempts: 1 });
      expect(done.steers).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("carries a line whose live take was still writing when the step ended to the next step", async () => {
    let written = () => {};
    const takeWritten = new Promise<void>((resolve) => (written = resolve));
    const h = host({ script: ["ends-while-taking", "finished"], stopsOnAbort: false, live: { answers: [], lines: 1, takeWritten } });
    try {
      // A live take's write lands, then holds a moment before it returns:
      // the step ends inside that moment.
      const stores = (await h.runtime()).stores;
      const set = stores.resourceState.set.bind(stores.resourceState);
      let held = false;
      stores.resourceState.set = async (...args: any[]) => {
        const result = await set(...args);
        const steers = (args[3] as { steers?: Array<{ takenIn?: string }> } | undefined)?.steers ?? [];
        if (!held && steers.some((steer) => steer.takenIn?.startsWith("live:"))) {
          held = true;
          written();
          // Longer than the verdict takes, so the settle's own check can't pick the line up either.
          await new Promise((resolve) => setTimeout(resolve, 2_000));
        }
        return result;
      };
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      await h.act("steer", { message: "Keep the old flag as an alias." });
      const done = await h.until((t) => t.status === "completed", "the run to complete", 10_000 + STEER_POLL_MS);

      // Never handed to the ended turn: the next step took it in its prompt.
      expect(h.live.handed).toHaveLength(0);
      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]!.prompt).toContain("Keep the old flag as an alias.");
      expect(done).toMatchObject({ attempts: 1 });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("hands a later step's line live alone, never again with a line an earlier step took", async () => {
    // The first step refuses A, so the second carries it in its prompt. B,
    // sent live to the second step, is handed on its own.
    const h = host({ script: ["steerable", "steerable"], stopsOnAbort: false, live: { answers: ["refused", "delivered"], lines: 2 } });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      const second = h.stepStarted();
      await h.act("steer", { message: "A: rename the flag." });
      await second;
      expect(h.seen[1]!.prompt).toContain("A: rename the flag.");
      await h.act("steer", { message: "B: update the docs." });
      const done = await h.until((t) => t.status === "completed", "the run to complete", 20_000 + STEER_POLL_MS);

      expect(h.live.handed).toHaveLength(2);
      expect(h.live.handed[1]).toContain("B: update the docs.");
      expect(h.live.handed[1]).not.toContain("A: rename the flag.");
      expect(done).toMatchObject({ attempts: 1 });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("stops the step for a refused line on a harness that stops on abort, and the next step carries it", async () => {
    const h = host({ script: ["steerable", "finished"], stopsOnAbort: true, live: { answers: ["refused"], lines: 2 } });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      await h.act("steer", { message: "Use the v2 API instead." });
      const done = await h.until((t) => t.status === "completed", "the run to complete", 10_000 + STEER_POLL_MS);

      // Handed live first: the stop follows the refusal, not the steer.
      expect(h.live.handed).toHaveLength(1);
      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]!.prompt).toContain("Use the v2 API instead.");
      expect(h.seen[1]!.prompt).toContain("stopped");
      expect(done).toMatchObject({ attempts: 1 });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("carries a line still waiting on its answer when the step is stopped, noting the run may already hold it", async () => {
    // The first line is never answered; the second is refused, which stops
    // the step. Neither may be dropped.
    const h = host({ script: ["steerable", "finished"], stopsOnAbort: true, live: { answers: ["never", "refused"], lines: 2 } });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      await h.act("steer", { message: "First: rename the flag." });
      await h.until((t) => t.steers?.[0]?.takenBy === 1, "the first line to be taken", 10_000);
      await h.act("steer", { message: "Second: update the docs." });
      const done = await h.until((t) => t.status === "completed", "the run to complete", 15_000 + STEER_POLL_MS);

      expect(h.live.handed).toHaveLength(2);
      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]!.prompt).toContain("First: rename the flag.");
      expect(h.seen[1]!.prompt).toContain("Second: update the docs.");
      // In the order they were sent, though the second was answered first: a later line can correct an earlier one.
      expect(h.seen[1]!.prompt.indexOf("First: rename the flag.")).toBeLessThan(h.seen[1]!.prompt.indexOf("Second: update the docs."));
      expect(h.seen[1]!.prompt).toContain("may already hold");
      expect(done).toMatchObject({ attempts: 1 });
    } finally {
      await h.dispose();
    }
  }, 60_000);
});

describe("a line typed in a coding run's session", () => {
  it("steers the run while its task is open", async () => {
    const h = host({ script: ["finish-later", "finished"], stopsOnAbort: false });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;
      const running = await h.until((t) => t.run !== undefined, "the run to link");

      const line = await h.act("message", { message: "Rename the flag too." }, running.run!.sessionId);

      expect(line.error).toBeUndefined();
      expect(line.output).toEqual({ steered: TASK_ID });
      const done = await h.until((t) => t.status === "completed", "the run to complete");
      expect(h.seen[1]!.prompt).toContain("Rename the flag too.");
      expect(done.steers).toEqual([expect.objectContaining({ from: "user", by: ALICE, takenBy: 1 })]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("steers a follow-up still waiting to start, as the worker door does, rather than talk", async () => {
    const h = host({ script: ["finished", "finished"], stopsOnAbort: false });
    try {
      await h.act("seed");
      await h.act("drain");
      const done = await h.until((t) => t.status === "completed", "the run to complete");
      const filed = await h.act("followUp");
      expect(filed.error).toBeUndefined();

      const line = await h.act("message", { message: "And update the docs." }, done.run!.sessionId);

      expect(line.error).toBeUndefined();
      expect(line.output).toEqual({ steered: FOLLOW_UP_ID });
      // No talk ran: the line waits on the follow-up for its first prompt.
      expect(h.seen).toHaveLength(1);

      // Started, the follow-up continues the root's run, with the line in its first prompt.
      expect((await h.act("releaseFollowUp")).error).toBeUndefined();
      await h.act("drain");
      const followed = await h.until((t) => ["completed", "errored", "failed"].includes(t.status), "the follow-up to end", 30_000, FOLLOW_UP_ID);
      expect(followed.status, followed.error).toBe("completed");
      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]!.prompt).toContain("And update the docs.");
      expect(h.seen[1]).toMatchObject({ resume: "sess_1", cwd: h.seen[0]!.cwd });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("is talk once the task has finished: one harness run resumes its coding session, and the task doesn't change", async () => {
    const h = host({ script: ["finished", "finished"], stopsOnAbort: false });
    try {
      await h.act("seed");
      await h.act("drain");
      const done = await h.until((t) => t.status === "completed", "the run to complete");
      const before = JSON.stringify(await h.row());

      const line = await h.act("message", { message: "What did you change?" }, done.run!.sessionId);

      expect(line.error).toBeUndefined();
      expect(line.output).toEqual({ reply: "done", taskId: TASK_ID });
      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]).toMatchObject({ prompt: "What did you change?", resume: "sess_1" });
      expect(JSON.stringify(await h.row())).toBe(before);
      // The talk held the checkout while it ran, and let it go when it ended.
      expect(h.seen[1]).toMatchObject({ cwd: h.seen[0]!.cwd, locked: true });
      expect(existsSync(`${h.seen[1]!.cwd}.lock`)).toBe(false);
      // The talk is fed the same git dirs as the run, from what the run recorded,
      // so a sandboxed harness can still commit and push in the checkout.
      expect(h.seen[0]!.gitDirs!.length).toBeGreaterThan(1);
      expect(h.seen[0]!.gitDirs![0]).toContain(`${sep}worktrees${sep}`);
      expect(h.seen[1]!.gitDirs).toEqual(h.seen[0]!.gitDirs);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("lets the checkout go when the talk's harness fails", async () => {
    const h = host({ script: ["finished", "throws"], stopsOnAbort: false });
    try {
      await h.act("seed");
      await h.act("drain");
      const done = await h.until((t) => t.status === "completed", "the run to complete");

      const line = await h.act("message", { message: "What did you change?" }, done.run!.sessionId);

      expect(line.error).toBeDefined();
      expect(h.seen[1]).toMatchObject({ cwd: h.seen[0]!.cwd, locked: true });
      // A follow-up claimed next isn't kept waiting on a talk that is over.
      expect(existsSync(`${h.seen[1]!.cwd}.lock`)).toBe(false);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("is refused in a session no run of the task worked in", async () => {
    const h = host({ script: ["finished"], stopsOnAbort: false });
    try {
      await h.act("seed");
      const line = await h.act("message", { message: "Hello?" }, "s_elsewhere");
      expect(String(line.error?.message ?? line.error)).toContain("hasn't started here");
      expect(h.seen).toHaveLength(0);
    } finally {
      await h.dispose();
    }
  }, 60_000);
});

describe("a message about a coding task, through the talk turn (FIX-2160)", () => {
  it("answers a finished task from its coding session, and returns the reply as the turn's output", async () => {
    const h = host({ script: ["finished", "finished"], stopsOnAbort: false });
    try {
      await h.act("seed");
      await h.act("drain");
      const done = await h.until((t) => t.status === "completed", "the run to complete");
      const before = JSON.stringify(await h.row());

      const turn = await h.act("talk", { message: "Which files changed?" }, done.run!.sessionId);

      expect(turn.error).toBeUndefined();
      // A call to a coder task reads this reply (FIX-2239), so it must be the run's final text.
      expect(turn.output).toEqual({ reply: "done", taskId: TASK_ID });
      expect(h.seen[1]).toMatchObject({ prompt: "Which files changed?", resume: "sess_1" });
      expect(JSON.stringify(await h.row())).toBe(before);
      expect(existsSync(`${h.seen[1]!.cwd}.lock`)).toBe(false);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("refuses a task still open, and never steers it: a message is not a steer", async () => {
    const h = host({ script: ["finish-later", "finished"], stopsOnAbort: false });
    try {
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;
      const running = await h.until((t) => t.run !== undefined, "the run to link");

      const turn = await h.act("talk", { message: "Rename the flag too." }, running.run!.sessionId);

      expect(String(turn.error?.message ?? turn.error)).toContain("still running");
      const done = await h.until((t) => t.status === "completed", "the run to complete");
      // The control is the door's own line above, which steers the same open task.
      expect(done.steers ?? []).toEqual([]);
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);
});

describe("a cancelled coding run (FIX-2349)", () => {
  it("stops the harness soon after its running task is cancelled, not at the lease's next renewal or the run's deadline", async () => {
    // The harness works until its signal fires, like a Claude Code run that
    // keeps running commands. The lease's own stop comes only at its next
    // renewal (a third of 120 s) and the deadline at 20 s: both past the bound.
    const h = host({ script: ["until-stopped", "finished"], stopsOnAbort: false });
    try {
      let stoppedAt = 0;
      h.whenStopped.push(async () => {
        stoppedAt = Date.now();
      });
      await h.act("seed");
      const first = h.stepStarted();
      await h.act("drain");
      await first;

      const cancelledAt = Date.now();
      await h.act("cancel");
      const bound = 3 * STEER_POLL_MS;
      while (stoppedAt === 0 && Date.now() - cancelledAt < bound + 2_000) await new Promise((resolve) => setTimeout(resolve, 50));

      expect(stoppedAt).not.toBe(0);
      expect(stoppedAt - cancelledAt).toBeLessThan(bound);
      // Past a poll: the stopped run took no further step, and the cancel stands.
      await new Promise((resolve) => setTimeout(resolve, 2 * STEER_POLL_MS));
      expect(h.seen).toHaveLength(1);
      expect((await h.row()).status).toBe("cancelled");
    } finally {
      await h.dispose();
    }
  }, 60_000);
});
