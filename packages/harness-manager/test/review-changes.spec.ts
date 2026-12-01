/**
 * A coding run that made changes waits for a person's review (FIX-2163), in
 * process: a real `createFlowState` with durable execution, a real board, real
 * fenced settlement, a real git checkout, and answers through the engine's
 * answer route as a screen sends them. Only the harness is a stub, and it
 * records what each step was handed.
 */
import type { HarnessFeeds } from "@flow-state-dev/core/harness";
import { localRepoWorkspaceHost } from "@flow-state-dev/workspace";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { heard } from "./heard";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { pathToFileURL } from "node:url";
import { localWorkspaceHost } from "@flow-state-dev/workspace";
import { delimiter, join } from "node:path";
import { z } from "zod";
import { defineFlow, dispatcher, handler } from "@flow-state-dev/core";
import {
  OBSERVED_PULL_REQUESTS,
  harnessRunHandleSchema,
  harnessRunInputSchema,
} from "@flow-state-dev/core/harness";
import type { BlockContext, ResourceCollectionRef } from "@flow-state-dev/core/types";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { createFlowState, inMemoryStores, runAction, type StoreAdapter } from "@flow-state-dev/engine";
import {
  defineTaskCollection,
  getOrCreateTaskCollection,
  openHolds,
  resolveResourceCollection,
  type SuspensionHold,
  type Task,
  type TaskCollectionRef,
} from "@flow-state-dev/orchestration/tasks";
import { cancelAndResume, openOwnHolds, releaseUserStop } from "@flow-state-dev/orchestration/internal";
import { taskBoard } from "@flow-state-dev/orchestration/task-board";
import {
  harnessManager,
  harnessRunChangesView,
  HarnessRunChangesRefused,
  harnessTaskInputSchema,
  MAX_ANSWER_CHARS,
  runOwnerClaimOrder,
  type HarnessJudgeVerdict,
} from "../src";
import { harnessTaskId } from "../src/workspace";
import { RunFileNotChanged } from "@flow-state-dev/workspace";
import { reviewDetail } from "../src/browser";
import { REVIEWS_OPEN, openReviewSchedule, openReviewsCollection, reviewLandingSchedules } from "../src/review-landing";
import type { ScheduleIndex, ScheduleIndexEntry } from "@flow-state-dev/scheduled";
import type { ScheduleTicker } from "@flow-state-dev/engine/host";
import { seedRepo } from "./fixtures";
import { CONVERSATIONS, claimHost, cleanUpHosts, mergeTeammateWork } from "./claim-host";

const BOARD_ID = "eng.feature.work";
const FLOW = "review-host";
const ORG_ID = "org_review";
const ALICE = "alice";
const ISSUE = "FIX-1";
const PHASE = "implement";
const TASK_ID = harnessTaskId(ISSUE, PHASE);

const dirs: string[] = [];
afterAll(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
  cleanUpHosts();
});

/** What one harness step does: commit a file, commit nothing, commit without confirming a session, or fail. */
type Step =
  | "commits"
  | "no-commit"
  | "commits-no-session"
  | "throws"
  | "commits-renames"
  | "merges-base"
  // The run pushes its commit to the remote itself: then commits nothing more, commits again, or rewrites it.
  | "commits-pushes"
  | "commits-pushes-commits"
  | "commits-pushes-amends"
  // The run commits and pushes its commit onto the remote's main itself, before any review is asked.
  | "commits-lands"
  // The run switches to a branch it names, commits and pushes there, leaving the task's branch at its base.
  | "switches-commits-pushes"
  | "switches-commits-pushes-commits";

interface SeenStep {
  prompt: string;
  resume: string | null;
  request: string;
  cwd: string;
}

/** The branch a `switches-commits-pushes` run names for itself. */
const OWN_BRANCH = "teammates/its-own-name";

/** The line a teammate puts first in `tracked.txt` on the upstream, while a `merges-base` run adds one last. */
const TEAMMATE_LINE = "a teammate's line";

function stubHarness(script: Step[], seen: SeenStep[], upstream: string, finalMessage = "done") {
  return (feeds: HarnessFeeds): HarnessBlock =>
    handler({
      name: "stub-harness",
      inputSchema: harnessRunInputSchema,
      outputSchema: harnessRunHandleSchema,
      execute: async (input, ctx) => {
        const resume = await feeds.resume(ctx as never);
        const n = seen.length + 1;
        const step = script[seen.length] ?? "no-commit";
        const cwd = await feeds.cwd(ctx as never);
        seen.push({ prompt: input.prompt, resume, request: (ctx as { request: { identity: { id: string } } }).request.identity.id, cwd });
        if (step === "throws") throw new Error("the harness failed");
        if (step.startsWith("switches-")) execFileSync("git", ["checkout", "-q", "-b", OWN_BRANCH], { cwd });
        const session = resume ?? `sess_${n}`;
        if (step !== "commits-no-session") await feeds.onSession(session, ctx as never);
        if (step === "commits-lands") {
          writeFileSync(join(cwd, `change-${n}.txt`), `change ${n}\n`);
          execFileSync("git", ["add", "."], { cwd });
          execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", `Change ${n}`], { cwd });
          execFileSync("git", ["push", "-q", upstream, "HEAD:refs/heads/main"], { cwd });
        }
        if (step === "commits" || step === "commits-no-session" || step === "commits-renames" || step.startsWith("commits-pushes") || step.startsWith("switches-")) {
          writeFileSync(join(cwd, `change-${n}.txt`), `change ${n}\n`);
          execFileSync("git", ["add", "."], { cwd });
          execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", `Change ${n}`], { cwd });
        }
        if (step.startsWith("commits-pushes") || step.startsWith("switches-")) {
          execFileSync("git", ["push", "-q", upstream, "HEAD:refs/heads/" + execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], { cwd, encoding: "utf8" }).trim()], { cwd });
          if (step === "commits-pushes-commits" || step === "switches-commits-pushes-commits") {
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--allow-empty", "-m", `Change ${n}, after the push`], { cwd });
          }
          if (step === "commits-pushes-amends") {
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "--amend", "-m", `Change ${n}, rewritten`], { cwd });
          }
        }
        // The run adds a line to a file, then merges the base a teammate moved on, with a line in the same file.
        if (step === "merges-base") {
          const git = (at: string, ...args: string[]) =>
            execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: at, encoding: "utf8" });
          writeFileSync(join(cwd, "tracked.txt"), `${readFileSync(join(cwd, "tracked.txt"), "utf8")}the run's line\n`);
          git(cwd, "commit", "-q", "-am", `Change ${n}`);
          const mate = mkdtempSync(join(tmpdir(), "harness-manager-mate-"));
          dirs.push(mate);
          git(mate, "clone", "-q", upstream, "work");
          const work = join(mate, "work");
          writeFileSync(join(work, "tracked.txt"), `${TEAMMATE_LINE}\n${readFileSync(join(work, "tracked.txt"), "utf8")}`);
          git(work, "commit", "-q", "-am", "a teammate's change");
          git(work, "push", "-q", "origin", "HEAD:main");
          git(cwd, "fetch", "-q", upstream, "main");
          git(cwd, "merge", "-q", "--no-edit", "-m", "merge main", "FETCH_HEAD");
        }
        // The run moves its work to a branch it names itself, as a coder did to get past a refused push.
        if (step === "commits-renames") execFileSync("git", ["branch", "-m", "teammates/tidy-task-list"], { cwd });
        return {
          source: "stub/test",
          status: "completed" as const,
          sessionId: session,
          url: null,
          dispatchedAt: Date.now(),
          outcome: "finished" as const,
          finalMessage,
          usage: null,
          cost: null,
        };
      },
    }) as unknown as HarnessBlock;
}

/** A schedule index in memory: a claim hands back every entry due, as a store's would. */
function memoryScheduleIndex(): ScheduleIndex & { entries: Map<string, ScheduleIndexEntry> } {
  const entries = new Map<string, ScheduleIndexEntry>();
  const id = (entry: { cell: string; key: string }) => `${entry.cell}\n${entry.key}`;
  return {
    entries,
    upsert: async (entry) => void entries.set(id(entry), { ...entry }),
    ensure: async (entry) => void (entries.has(id(entry)) ? undefined : entries.set(id(entry), { ...entry })),
    remove: async (entry) => void entries.delete(id(entry)),
    claimDue: async (now, limit = 100) => {
      const due = [...entries.values()].filter((entry) => entry.nextFireAt <= now).slice(0, limit);
      for (const entry of due) entries.set(id(entry), { ...entry, nextFireAt: now + 300_000 });
      return due;
    },
  };
}

/** A judge that answers `verdict`, read by the manager on a board read from the claim. */
function scriptedJudge(verdict: HarnessJudgeVerdict) {
  return {
    floor: 0.7,
    block: handler({ name: "scripted-judge", inputSchema: z.unknown(), outputSchema: z.unknown(), execute: () => verdict }),
  };
}

function host(options: {
  script: Step[];
  reviewChanges?: boolean;
  durable?: boolean;
  userDeadlineMs?: number;
  remote?: boolean;
  clone?: boolean;
  landAttempts?: number;
  awaitPullRequests?: boolean;
  /** `origin` is a bare repository on disk that `main` tracks, so a teammate can move the base on. */
  upstream?: boolean;
  /** What every run ends with; "done" when unset. */
  finalMessage?: string;
}) {
  const dir = mkdtempSync(join(tmpdir(), "harness-manager-review-"));
  dirs.push(dir);
  const sourceRepo = join(dir, "repo");
  mkdirSync(sourceRepo, { recursive: true });
  seedRepo(sourceRepo);
  // A bare repository on disk as `origin`, set before the host pins it, for an accept that pushes.
  const remote = join(dir, "origin.git");
  if (options.remote === true || options.clone === true || options.upstream === true) {
    execFileSync("git", ["clone", "-q", "--bare", sourceRepo, remote]);
    execFileSync("git", ["remote", "set-url", "origin", remote], { cwd: sourceRepo });
  }
  if (options.upstream === true) {
    execFileSync("git", ["fetch", "-q", "origin"], { cwd: sourceRepo });
    execFileSync("git", ["branch", "-q", "--set-upstream-to=origin/main", "main"], { cwd: sourceRepo });
  }

  const ledger = defineTaskCollection({ id: BOARD_ID, scope: "org" as const, stateSchema: harnessTaskInputSchema });
  // FIX-3022: the host's own schedule index for the open reviews, every entry due whenever the test ticks.
  const index = memoryScheduleIndex();
  let ticker: ScheduleTicker | undefined;
  const seen: SeenStep[] = [];
  // The bare `origin` stands for a GitHub repository, as an operator's mirror would.
  const workspace =
    options.clone === true
      ? // Each run a clone of the remote, not a worktree of a repository on this machine: nothing to land.
        localWorkspaceHost({
          root: join(dir, "checkouts"),
          remotes: { allow: ["file"] },
          source: () => ({ kind: "repo", repo: pathToFileURL(remote).href, baseRef: "main" }),
          provisionTimeoutMs: 10_000,
          pullRequestRepo: () => "github.com/acme/widgets",
        })
      : localRepoWorkspaceHost({ root: join(dir, "checkouts"), repo: sourceRepo, baseRef: "main", provisionTimeoutMs: 10_000, pullRequestRepo: () => "github.com/acme/widgets" });
  const manager = harnessManager({
    boardCollectionId: BOARD_ID,
    boardCollection: ledger,
    tenant: undefined,
    mode: { name: PHASE, instructions: async (run) => `Work on ${run.issue}, attempt ${run.attempt}.`, doneWhen: { check: async () => true } },
    workspace,
    runTimeoutMs: 20_000,
    ownership: { pollMs: 25 },
    harness: stubHarness(options.script, seen, remote, options.finalMessage),
    ...(options.reviewChanges === false ? {} : { reviewChanges: true }),
    ...(options.landAttempts === undefined ? {} : { landAttempts: options.landAttempts }),
    ...(options.awaitPullRequests === true ? { awaitPullRequests: true } : {}),
    reviewLanding: { index },
  });
  const board = taskBoard({
    name: "review-board",
    boardId: "review-board",
    mode: "delegation",
    collection: ledger,
    concurrency: 1,
    claimOrder: runOwnerClaimOrder(),
    workers: { coder: dispatcher({ name: "review-board-dispatch", action: "work", session: "per-task" }) },
  });
  const seed = handler({
    name: "review-seed",
    inputSchema: z.object({}),
    outputSchema: z.object({ id: z.string() }),
    uses: [board.capability],
    execute: async (_input, ctx) => {
      const tasks = (ctx as { cap: Record<string, any> }).cap["review-board"];
      if ((await tasks.getTask(TASK_ID)) === undefined) {
        await tasks.createTask({ id: TASK_ID, goal: "the feature", input: { issue: ISSUE, phase: PHASE }, assignee: "coder", maxAttempts: 2 });
      }
      return { id: TASK_ID };
    },
  });
  const cancel = handler({
    name: "review-cancel",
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
      return cancelAndResume(ctx as never, tasks, TASK_ID);
    },
  });
  // A followed pull request's close reaching the task's stop, as a delivered close ends one (FIX-3008).
  const release = handler({
    name: "review-release",
    inputSchema: z.object({ event: z.string(), key: z.string() }),
    outputSchema: z.unknown(),
    uses: [board.capability],
    execute: async (input, ctx) => {
      const tasks = await getOrCreateTaskCollection({
        ctx: ctx as never,
        backing: "resource",
        collectionId: BOARD_ID,
        collection: resolveResourceCollection(ctx as never, BOARD_ID)!,
      });
      return releaseUserStop(ctx as never, tasks.get(TASK_ID)!, input);
    },
  });
  // FIX-3022: each open review's schedule, in an index of the host's own, fires the check of its base; each fetch counted.
  let baseTips = 0;
  const landing = reviewLandingSchedules({
    collection: openReviewsCollection(index),
    index,
    workspace: {
      baseTip: async (target) => {
        baseTips += 1;
        return workspace.baseTip!(target);
      },
    },
    ledgers: async (ledgerId, ctx) => {
      // A ledger the host can't read fails the read, as a store error would.
      if (ledgerId !== BOARD_ID) throw new Error(`no ledger ${ledgerId}`);
      return getOrCreateTaskCollection({ ctx, backing: "resource", collectionId: ledgerId, collection: resolveResourceCollection(ctx, ledgerId)! });
    },
    resources: { [BOARD_ID]: ledger },
  });
  // An open review on a ledger the check can't read, beside the run's own.
  const openElsewhere = handler({
    name: "review-open-elsewhere",
    inputSchema: z.object({ topic: z.string() }),
    outputSchema: z.object({}),
    resources: { [REVIEWS_OPEN]: openReviewsCollection(index) },
    execute: async ({ topic }, ctx) => {
      const open = (ctx.resources as unknown as Record<string, ResourceCollectionRef<any>>)[REVIEWS_OPEN]!;
      await open.create(topic, openReviewSchedule({ topic, taskId: "elsewhere", collectionId: "unreadable-ledger", cwd: "/nowhere" }, 5), { replace: true });
      return {};
    },
  });
  // What the run changed, read from its session as a review screen reads it (FIX-2384).
  const changes = harnessRunChangesView({
    name: "review-host",
    uses: [board.capability],
    board: async (ctx: BlockContext) => ({
      tasks: await getOrCreateTaskCollection({
        ctx,
        backing: "resource",
        collectionId: BOARD_ID,
        collection: resolveResourceCollection(ctx, BOARD_ID)!,
      }),
      runOf: () => ({ issue: ISSUE, mode: { name: PHASE } }),
    }),
  });
  const flow = defineFlow({
    kind: FLOW,
    actions: { seed: { block: seed }, drain: { block: board.drain }, cancel: { block: cancel }, release: { block: release }, openElsewhere: { block: openElsewhere } },
    schedules: landing.schedules,
    resources: landing.resources,
    views: { changes },
    internal: { actions: { ...heard } },
    task: { actions: { work: { block: manager } } },
  } as never)({ id: FLOW } as never);
  const state = createFlowState({
    flows: [flow],
    stores: { test: { primary: inMemoryStores() } },
    defaultProfile: "test",
    dispatchDrainTimeoutMs: 60_000,
    // Every route call is Alice's, in her organization, as the run's session is bound.
    resolvePrincipal: () => ({ userId: ALICE, orgId: ORG_ID }),
    // The app's schedule tick, which a test beats by hand.
    scheduler: { start: (t: ScheduleTicker) => ((ticker = t), { stop: async () => undefined }) },
    durable: options.durable ?? true,
    ...(options.userDeadlineMs === undefined ? {} : { userDeadlineMs: options.userDeadlineMs, durabilityRetention: { sweepIntervalMs: 200 } }),
  } as never);
  const runtime = async () => (state as unknown as { getRuntime(): Promise<{ stores: any; runtimeConfig: object }> }).getRuntime();

  const act = async (action: string, input: unknown = {}) => {
    const rt = await runtime();
    return (await runAction({
      flow,
      actionName: action,
      input,
      userId: ALICE,
      orgId: ORG_ID,
      sessionId: `s_${ALICE}`,
      stores: rt.stores,
      runtimeConfig: { ...rt.runtimeConfig },
    } as never)) as { output?: any; error?: any };
  };
  const row = async (): Promise<Task> =>
    (await (await runtime()).stores.resourceState.get("org", ORG_ID, `${BOARD_ID}/${TASK_ID}`))?.state as Task;
  const until = async (predicate: (task: Task) => boolean, what: string, timeoutMs = 30_000): Promise<Task> => {
    const deadline = Date.now() + timeoutMs;
    for (;;) {
      const current = await row();
      if (current !== undefined && predicate(current)) return current;
      if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}; row is ${JSON.stringify(current)}`);
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  };
  /** The row's open review, as a screen reads it off `questions`. */
  const review = (task: Task): SuspensionHold | undefined =>
    task.holds?.find((hold): hold is SuspensionHold => hold.source.kind === "suspension" && hold.ask.kind === "review");
  /** The engine's record of the open review: the stop's data, as a screen reads it from the run's session. */
  const stop = async (hold: SuspensionHold) =>
    (await runtime()).stores.suspensions.get(hold.source.requestId, hold.source.suspensionId) as Promise<{ data?: unknown } | null>;
  const waiting = (task: Task) => task.status === "in_progress" && review(task) !== undefined;
  /** Answer the open review through the engine's answer route, as a screen does. */
  const answer = async (data: unknown): Promise<Response> => {
    const hold = review(await row())!;
    const router = await state.getRouter();
    const path = [FLOW, "requests", hold.source.requestId, "answer"];
    return router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-org-id": ORG_ID },
        body: JSON.stringify({ suspensionId: hold.source.suspensionId, action: "submit", data, userId: ALICE }),
      }),
      { params: { path } } as never,
    );
  };
  /** What a check of the base delivers to end the open review: the work-landed releaser its stop names. */
  const landedEvent = (task: Task) => {
    const named = review(task)?.source.closedBy?.find((releaser) => releaser.by === "event" && releaser.event === "landed");
    if (named === undefined) throw new Error("the review names no work-landed event");
    return { event: "landed", key: named.key! };
  };
  /** The open review's stop, as the engine keeps it: its `data` is what a review screen draws. */
  const reviewData = async (task: Task): Promise<Record<string, unknown> | undefined> => {
    const hold = review(task)!;
    return (await (await runtime()).stores.suspensions.get(hold.source.requestId, hold.source.suspensionId))?.data;
  };
  /** The `changes` view, on the run's own session, through the engine's view route. */
  const readChanges = async (input: Record<string, unknown>, sessionId?: string): Promise<{ status: number; body: any }> => {
    const router = await state.getRouter();
    const path = [FLOW, sessionId ?? (await row()).run!.sessionId, "views", "changes"];
    const res = await router.POST(
      new Request(`http://localhost/api/flows/${path.join("/")}`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-org-id": ORG_ID },
        body: JSON.stringify({ userId: ALICE, input }),
      }),
      { params: { path } } as never,
    );
    return { status: res.status, body: await res.json() };
  };
  const start = async () => {
    // The router builds the durability sweeper, which ends a stop at its deadline.
    await state.getRouter();
    await act("seed");
    await act("drain");
  };
  /** Wait for a failed try to go back on the board, and hand out the next one. */
  const retry = async () => {
    await until((t) => t.status === "pending", "the failed try back on the board");
    await act("drain");
  };
  /** The run session's pull request record (FIX-2268), as a reader of the session reads it. */
  const pullRequests = async (sessionId: string) =>
    Object.keys(await (await runtime()).stores.resourceState.getByPrefix("session", sessionId, `${OBSERVED_PULL_REQUESTS}/`));
  // The task's run record: user-scoped, keyed by the run's topic on this board.
  const recordAt = ["user", `${ALICE}:~org:${ORG_ID}`, `runs/${BOARD_ID}/${ISSUE}/${PHASE}`] as const;
  /** The task's run record, as the manager left it. */
  const runRecord = async () => (await (await runtime()).stores.resourceState.get(...recordAt))?.state as Record<string, unknown> | undefined;
  /** Write the task's run record before it runs, as an earlier turn of the task left it. */
  const seedRunRecord = async (record: Record<string, unknown>) =>
    (await runtime()).stores.resourceState.set(...recordAt, { taskId: TASK_ID, ...record } as never, "any");
  /** The message items of the run's session, oldest first, as a screen reads them. */
  const runMessages = async (): Promise<Array<{ role?: string; text: string }>> => {
    const sessionId = (await row()).run!.sessionId;
    const requests = await (await runtime()).stores.request.list({ sessionId, withItems: true });
    return (requests as Array<{ createdAt: number; items?: any[] }>)
      .sort((a, b) => a.createdAt - b.createdAt)
      .flatMap((request) => request.items ?? [])
      .filter((item) => item.type === "message")
      .map((item) => ({ role: item.role, text: (item.content ?? []).map((part: { text?: string }) => part.text ?? "").join("") }));
  };
  /** Every status line any request wrote, oldest first. */
  const statuses = async (): Promise<string[]> => {
    const requests = (await (await runtime()).stores.request.list({ withItems: true })) as Array<{ items?: Array<Record<string, any>> }>;
    return requests
      .flatMap((request) => request.items ?? [])
      .filter((item) => item.type === "status")
      .map((item) => String(item.message ?? item.content ?? ""));
  };
  /** One beat of the app's schedule tick, every open review's schedule due: how many bases it fetched, and the reviews still scheduled. */
  const tick = async (fetches: number) => {
    const before = baseTips;
    const previous = process.env.CRON_SECRET;
    process.env.CRON_SECRET = "review-landing-test";
    try {
      for (const entry of index.entries.values()) entry.nextFireAt = 0;
      const report = await ticker!.tick();
      // A fire is accepted and runs on: waited for by the bases it fetches.
      const deadline = Date.now() + 15_000;
      while (baseTips - before < fetches && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 25));
      return { baseTips: baseTips - before, fired: report.dispatched.map((fire) => fire.status), open: [...index.entries.values()].map((entry) => entry.key) };
    } finally {
      if (previous === undefined) delete process.env.CRON_SECRET;
      else process.env.CRON_SECRET = previous;
    }
  };
  return {
    act,
    tick,
    index,
    row,
    until,
    statuses,
    review,
    stop,
    reviewData,
    landedEvent,
    readChanges,
    waiting,
    answer,
    start,
    retry,
    seen,
    sourceRepo,
    remote,
    pullRequests,
    runRecord,
    seedRunRecord,
    runMessages,
    dispose: () => state.dispose(),
  };
}

describe("a coding run that made changes waits for a person's review", () => {
  it("holds the task on a review naming the commits and that no judge read it, with the checkout free", async () => {
    const h = host({ script: ["commits"] });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const hold = h.review(held)!;
      expect(hold.ask.prompt).toContain("1 commit on");
      expect(hold.ask.prompt).toContain("- Change 1");
      expect(hold.ask.prompt).toContain("No judge read this run.");
      expect(hold.ask.prompt).toContain("information, not approval");
      // The browser reader takes the stop's own data as the review card's props, so its field names can't drift apart.
      const detail = reviewDetail((await h.stop(hold))?.data);
      expect(detail).toEqual({
        branch: expect.any(String),
        commits: 1,
        subjects: ["Change 1"],
        // The log behind the subjects, newest first: what the review's commit timeline draws.
        log: [{ sha: expect.stringMatching(/^[0-9a-f]{40}$/), subject: "Change 1", author: "t", at: expect.any(String), merge: false }],
        judge: null,
        // This host can land an accept either way.
        lands: ["pull-request", "merge"],
        landFailed: null,
        landAttempts: [],
        checks: null,
        // What was asked, the run's own summary, and what it changed (FIX-2782): no pull request, and the round is the whole branch.
        goal: "the feature",
        answer: "done",
        // The answer has none of the report's headings, so it has no report: a card shows it whole.
        report: null,
        pullRequests: [],
        // Nothing open from the branch, so a `pull-request` accept opens one.
        openPullRequest: null,
        pullRequest: null,
        openPullRequestTip: null,
        // This host doesn't wait on pull requests: Done completes the task.
        awaitsPullRequests: false,
        round: null,
        files: [{ path: "change-1.txt", added: 1, removed: 0 }],
        fileCount: 1,
        added: 1,
        removed: 0,
      });
      expect(hold.ask.prompt).toContain(`1 commit on ${detail!.branch}`);
      expect(held.attempts).toBe(1);
      expect(h.seen).toHaveLength(1);
      expect(existsSync(`${h.seen[0]!.cwd}.lock`)).toBe(false);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-3019.
  it("keeps a long final message's report on the review and the output, so a card can still read it", async () => {
    // The report sits at the end of a message past the answer's cap: a cut that kept the head would lose it.
    const report = "## What changed\nThe flag is renamed.\n\n## Checks\n- passed: pnpm test — 12 passing\n- not done: browser check — no browser here\n\n## Worth knowing\n- The old flag still reads.";
    const finalMessage = `I renamed the flag.\n\n${"Working through the call sites one by one.\n".repeat(300)}\n${report}`;
    expect(finalMessage.length).toBeGreaterThan(MAX_ANSWER_CHARS);
    const h = host({ script: ["commits"], finalMessage });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const data = await h.reviewData(held);
      expect((data!.answer as string).length).toBeLessThanOrEqual(MAX_ANSWER_CHARS);
      expect(data!.answer).toMatch(/^I renamed the flag\./);
      expect(reviewDetail(data)!.report).toEqual({
        lead: expect.stringMatching(/^I renamed the flag\.[\s\S]*left out to fit/),
        changed: "The flag is renamed.",
        checks: [
          { status: "passed", text: "pnpm test — 12 passing" },
          { status: "not done", text: "browser check — no browser here" },
        ],
        notes: ["The old flag still reads."],
        extra: [],
      });
      // The output keeps the same cut answer, the one the judge and the Inbox read.
      await h.answer({ verdict: "accepted" });
      const done = await h.until((t) => t.status === "completed", "the accept to complete it");
      expect((done.output as { answer: string }).answer).toBe(data!.answer);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("opens a file the run and the merged-in base both changed with only the run's lines, as its pull request shows it", async () => {
    // The patch a person opens is the pull request's: the base's lines the run merged in are not the run's.
    const h = host({ script: ["merges-base"], upstream: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      expect(await h.reviewData(held)).toMatchObject({ files: [{ path: "tracked.txt", added: 1, removed: 0 }], fileCount: 1 });
      const opened = await h.readChanges({ path: "tracked.txt" });
      expect(opened.status).toBe(200);
      expect(opened.body.output.patch.patch).toContain("+the run's line");
      // The teammate's line is context the run's hunk sits beside, never a line the run added.
      expect(opened.body.output.patch.patch).not.toContain(`+${TEAMMATE_LINE}`);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("shows the reviewer each file the run changed, and reads one file's patch from the run's session", async () => {
    // A person accepts what they saw: the files and lines are on the stop
    // itself, and a file's patch is one read away (FIX-2384).
    const h = host({ script: ["commits"] });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      expect(h.review(held)!.ask.prompt).toContain("1 file changed (+1 −0).");
      expect(await h.reviewData(held)).toMatchObject({
        commits: 1,
        files: [{ path: "change-1.txt", added: 1, removed: 0 }],
        fileCount: 1,
        added: 1,
        removed: 0,
        // Each commit as a timeline draws it.
        log: [{ subject: "Change 1", merge: false }],
      });

      const listed = await h.readChanges({});
      expect(listed.status, JSON.stringify(listed.body)).toBe(200);
      expect(listed.body.output).toMatchObject({
        taskId: TASK_ID,
        diff: { files: [{ path: "change-1.txt", added: 1, removed: 0 }], verified: true },
        patch: null,
        // The run's commits, read live beside the files, for a screen that shows them while it runs.
        commits: { count: 1, verified: true, log: [{ subject: "Change 1", merge: false }] },
      });
      const opened = await h.readChanges({ path: "change-1.txt" });
      expect(opened.body.output).toMatchObject({ diff: null, patch: { path: "change-1.txt", truncated: false, verified: true } });
      expect(opened.body.output.patch.patch).toContain("+change 1");
      // While it runs, the working tree's files count too, marked uncommitted.
      writeFileSync(join(h.seen[0]!.cwd, "scratch.txt"), "wip\n");
      const live = await h.readChanges({ uncommitted: true });
      expect(live.body.output.diff.files).toContainEqual({ path: "scratch.txt", added: 1, removed: 0, uncommitted: true });
      expect((await h.readChanges({ path: "scratch.txt", uncommitted: true })).body.output.patch.patch).toContain("+wip");
      // Only a file the run changed opens: any other path is refused, never read.
      expect(await h.readChanges({ path: "README.md" })).toMatchObject({ status: 422, body: { message: new RunFileNotChanged("README.md").message } });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("reads no changes for a session that ran no task, or for a task another session ran", async () => {
    const h = host({ script: ["commits"] });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      // A session reads only the run it ran: naming a task can't reach another session's checkout.
      expect(await h.readChanges({}, `s_${ALICE}`)).toMatchObject({
        status: 422,
        body: { message: new HarnessRunChangesRefused("not-started").message },
      });
      expect(await h.readChanges({ taskId: "some-other-task" })).toMatchObject({
        status: 422,
        body: { message: new HarnessRunChangesRefused("not-this-session").message },
      });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("completes on an accept with no further harness run, its output saying a person accepted", async () => {
    const h = host({ script: ["commits"] });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      expect((await h.answer({ verdict: "accepted" })).status).toBe(202);
      const done = await h.until((t) => t.status === "completed", "the accept to complete it");
      expect(done.output).toMatchObject({ commits: 1, review: "accepted" });
      expect(done.attempts).toBe(1);
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("takes a revision's words into the same coding session on the same attempt, then reviews again", async () => {
    const h = host({ script: ["commits", "commits"] });
    try {
      await h.start();
      const first = await h.until(h.waiting, "the first review");
      expect((await h.answer({ verdict: "revise", words: "Keep the old flag name." })).status).toBe(202);
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== h.review(first)!.id, "the second review");
      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]).toMatchObject({ resume: "sess_1", request: h.seen[0]!.request });
      expect(h.seen[1]!.prompt).toContain("Keep the old flag name.");
      expect(h.review(again)!.ask.prompt).toContain("2 commits on");
      // The revision's round starts where the first review left off, so only its own commit is this round's.
      expect(reviewDetail(await h.reviewData(again))?.round).toEqual({
        commits: 1,
        subjects: ["Change 2"],
        log: [{ sha: expect.stringMatching(/^[0-9a-f]{40}$/), subject: "Change 2", author: "t", at: expect.any(String), merge: false }],
      });
      expect(again.attempts).toBe(1);

      await h.answer({ verdict: "accepted" });
      const done = await h.until((t) => t.status === "completed", "the second accept");
      expect(done).toMatchObject({ attempts: 1, output: expect.objectContaining({ review: "accepted", commits: 2 }) });
      expect(h.seen).toHaveLength(2);
      expect(done.steers).toEqual([expect.objectContaining({ message: "Keep the old flag name.", from: "user", takenBy: 1 })]);
      // The words show in the run's session as the person's own line, as typed,
      // never as a line of the run's (FIX-2574).
      const lines = await h.runMessages();
      expect(lines.filter((line) => line.text.includes("Keep the old flag name."))).toEqual([
        { role: "user", text: "Keep the old flag name." },
      ]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("refuses a revision with no words, and the review stays open", async () => {
    const h = host({ script: ["commits"] });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      expect((await h.answer({ verdict: "revise", words: " " })).status).toBe(400);
      expect(h.waiting(await h.row())).toBe(true);
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("fails the try on a revision when the harness confirmed no session, and the next try's brief has the words", async () => {
    const h = host({ script: ["commits-no-session", "no-commit"] });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      await h.answer({ verdict: "revise", words: "Rename the flag." });
      await h.retry();
      // The branch still has the first try's commit, so the second try is reviewed too.
      const again = await h.until((t) => t.attempts === 2 && h.waiting(t), "the second try's review");
      await h.answer({ verdict: "accepted" });
      const done = await h.until((t) => t.status === "completed", "the second try to complete");
      expect(again.steers).toEqual([expect.objectContaining({ message: "Rename the flag.", takenBy: 2 })]);
      expect(done.attempts).toBe(2);
      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]!.resume).toBeNull();
      expect(h.seen[1]!.prompt).toContain("Rename the flag.");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-2782: a round on a branch that already had commits listed them all, so a person couldn't tell this round's work from the earlier.
  it("lists this round's commits apart from the branch's earlier ones, on the review's data and its prompt", async () => {
    const h = host({ script: ["commits-no-session", "commits"] });
    try {
      await h.start();
      const first = await h.until(h.waiting, "the first try's review");
      // The first round is the whole branch: nothing earlier to set it apart from.
      expect(reviewDetail(await h.reviewData(first))?.round).toBeNull();
      await h.answer({ verdict: "revise", words: "Rename the flag." });
      await h.retry();
      const again = await h.until((t) => t.attempts === 2 && h.waiting(t), "the second try's review");
      const detail = reviewDetail(await h.reviewData(again));
      expect(detail).toMatchObject({ commits: 2, subjects: ["Change 2", "Change 1"], round: { commits: 1, subjects: ["Change 2"] } });
      expect(h.review(again)!.ask.prompt).toContain("1 commit this round:\n- Change 2");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // A round that committed nothing has no work of its own to set apart: an empty round would hide the branch's commits.
  it("shows the branch's commits when a round on it added none", async () => {
    const h = host({ script: ["commits-no-session", "no-commit"] });
    try {
      await h.start();
      await h.until(h.waiting, "the first try's review");
      await h.answer({ verdict: "revise", words: "Rename the flag." });
      await h.retry();
      const again = await h.until((t) => t.attempts === 2 && h.waiting(t), "the second try's review");
      const detail = reviewDetail(await h.reviewData(again));
      expect(detail).toMatchObject({ commits: 1, subjects: ["Change 1"], round: null });
      expect(h.review(again)!.ask.prompt).not.toContain("this round");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("completes a run with no commits with no review", async () => {
    const h = host({ script: ["no-commit"] });
    try {
      await h.start();
      const done = await h.until((t) => t.status === "completed", "the run to complete");
      expect(done.output).toMatchObject({ commits: 0, review: null });
      expect(h.review(done)).toBeUndefined();
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("fails the try of a failed run with no review", async () => {
    const h = host({ script: ["throws", "no-commit"] });
    try {
      await h.start();
      await h.retry();
      const done = await h.until((t) => t.status === "completed", "the retry to complete");
      expect(done.attempts).toBe(2);
      expect(done.holds ?? []).toEqual([]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("completes at the host's deadline for a user's stop, its output saying nobody reviewed it", async () => {
    const h = host({ script: ["commits"], userDeadlineMs: 1_000 });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      const done = await h.until((t) => t.status === "completed", "the deadline to complete it", 20_000);
      expect(done.output).toMatchObject({ commits: 1, review: "deadline" });
      expect(done.attempts).toBe(1);
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("closes the review on a cancel, starts no run, and keeps the branch's commit", async () => {
    const h = host({ script: ["commits", "commits"] });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      await h.act("cancel");
      const done = await h.until((t) => t.status === "cancelled" && (t.holds ?? []).length === 0, "the cancel to close the review");
      await new Promise((resolve) => setTimeout(resolve, 500));
      expect(done.status).toBe("cancelled");
      expect(h.seen).toHaveLength(1);
      const cwd = h.seen[0]!.cwd;
      expect(execFileSync("git", ["log", "--format=%s", "-1"], { cwd, encoding: "utf8" }).trim()).toBe("Change 1");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("completes on the verdict, as before, on a manager built without the option", async () => {
    const h = host({ script: ["commits"], reviewChanges: false });
    try {
      await h.start();
      const done = await h.until((t) => t.status === "completed", "the run to complete");
      expect(done.output).toMatchObject({ commits: 1, review: null });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("refuses the run before any harness step on a host with no durable execution", async () => {
    const h = host({ script: ["commits"], durable: false });
    try {
      await h.start();
      const done = await h.until((t) => t.status !== "pending" && t.status !== "in_progress", "the refusal");
      expect(done.status).toBe("cancelled");
      expect(JSON.stringify(done.error ?? done.feedback ?? null)).toContain("durable execution");
      expect(h.seen).toHaveLength(0);
    } finally {
      await h.dispose();
    }
  }, 60_000);
});

describe("a judged run on a board read from the claim, with review on", () => {
  const verdict = (v: "done" | "not-done" | "ask", confidence: number, reason: string) => ({ verdict: v, confidence, reason });

  it("names the judge's verdict, confidence and reason in the review, as information", async () => {
    const lab = claimHost({
      mode: "claim",
      durable: true,
      script: [{ answer: "added the line", commits: 1 }],
      manager: { judge: scriptedJudge(verdict("done", 0.86, "the line is in")), reviewChanges: true },
    });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    const row = await lab.row(CONVERSATIONS, "t1", "conv-a");
    const hold = row.holds?.find((h) => h.source.kind === "suspension");
    expect(row.status).toBe("in_progress");
    expect(hold?.ask).toMatchObject({ kind: "review" });
    expect(hold?.ask.prompt).toContain("The judge: done (0.86): the line is in");
    expect(hold?.ask.prompt).toContain("- call1 commit 0");
  }, 60_000);

  it("shows the reviewer only the run's own work after the run merged the moved-on base in", async () => {
    // What the person accepts is the pull request: the base's commits the run merged in are not in it.
    const lab = claimHost({
      mode: "claim",
      durable: true,
      upstream: true,
      script: [{ answer: "added the line", commits: 1, during: async () => mergeTeammateWork(lab.upstream, lab.seen.at(-1)!.cwd) }],
      manager: { reviewChanges: true },
    });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    const task = await lab.row(CONVERSATIONS, "t1", "conv-a");
    const prompt = task.holds?.find((h) => h.source.kind === "suspension")?.ask.prompt;
    expect(prompt).toContain("2 commits on");
    expect(prompt).toContain("1 file changed (+1 −0).");
    expect(prompt).not.toContain("a teammate's change");
  }, 60_000);

  it("shows the reviewer only the run's own work after the run merged the moved-on base in, on a host that names no base", async () => {
    // A host over a person's own checkout cuts from the branch it has checked out (`HEAD`): the review still reads as the pull request would.
    const lab = claimHost({
      mode: "claim",
      durable: true,
      upstream: true,
      checkedOutBase: true,
      script: [{ answer: "added the line", commits: 1, during: async () => mergeTeammateWork(lab.upstream, lab.seen.at(-1)!.cwd) }],
      manager: { reviewChanges: true },
    });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    const task = await lab.row(CONVERSATIONS, "t1", "conv-a");
    const prompt = task.holds?.find((h) => h.source.kind === "suspension")?.ask.prompt;
    expect(prompt).toContain("2 commits on");
    expect(prompt).toContain("1 file changed (+1 −0).");
    expect(prompt).not.toContain("a teammate's change");
  }, 60_000);

  it("shows the reviewer only the run's own work for a run cut from a local-only preview branch that merged the base in", async () => {
    // The run records the preview as the branch it was cut on. That branch has no
    // upstream, so its tip alone is no base: the remote's default branch is.
    const lab = claimHost({
      mode: "claim",
      durable: true,
      upstream: true,
      checkedOutBase: true,
      previewBranch: true,
      script: [{ answer: "added the line", commits: 1, during: async () => mergeTeammateWork(lab.upstream, lab.seen.at(-1)!.cwd) }],
      manager: { reviewChanges: true },
    });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    const task = await lab.row(CONVERSATIONS, "t1", "conv-a");
    const prompt = task.holds?.find((h) => h.source.kind === "suspension")?.ask.prompt;
    expect(prompt).toContain("2 commits on");
    expect(prompt).not.toContain("a teammate's change");
    expect(prompt).not.toContain("work only the preview has");
  }, 60_000);

  // FIX-2847.
  it("ends the run that reaches its review after its task was cancelled, so no stopped run is left counted", async () => {
    // The judge reads after the harness step, where no poll of the row stops the run: a cancel
    // pressed while it reads lands before the run stops for its review, which nothing mirrors.
    let cancel: () => Promise<unknown> = async () => {};
    const judge = {
      floor: 0.7,
      block: handler({
        name: "cancelling-judge",
        inputSchema: z.unknown(),
        outputSchema: z.unknown(),
        execute: async () => {
          await cancel();
          return verdict("done", 0.9, "the line is in");
        },
      }),
    };
    const lab = claimHost({ mode: "claim", durable: true, script: [{ answer: "added the line", commits: 1 }], manager: { judge, reviewChanges: true } });
    cancel = () => lab.act("cancel", { ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1" });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect((await lab.row(CONVERSATIONS, "t1", "conv-a")).status).toBe("cancelled");
    // The run's request, in the task's own session: a stop nobody can answer leaves it `suspended`
    // for good, and a session's runs count it as background work still running.
    const sessionId = "s_task_tasks_conv-a_t1";
    const store = (await (lab.stores as StoreAdapter).resolve(["primary"])).request!;
    const requests = () => store.list({ sessionId });
    await vi.waitFor(async () => {
      const statuses = (await requests()).map((r) => r.status);
      expect(statuses.length).toBeGreaterThan(0);
      expect(statuses.filter((s) => s === "suspended" || s === "in_progress")).toEqual([]);
    }, { timeout: 10_000, interval: 50 });
  }, 60_000);

  // FIX-2847. The cases below force what lands between the check's read of the row and its write
  // that mirrors the run's stop: the write is refused, and no mirror holds the stop.
  /** A host whose claim gate runs `meanwhile` once, just before its write that mirrors the review stop. */
  type SetKeptOpenBy = NonNullable<TaskCollectionRef["setKeptOpenBy"]>;
  const hostWithGap = (
    meanwhile: (ref: TaskCollectionRef, id: string, claim: Parameters<SetKeptOpenBy>[2]["claim"]) => Promise<void>,
    ran: { done: boolean },
    /** Stand in for another of the gate ledger's verbs, once the gap has run. */
    after?: (target: TaskCollectionRef, key: string | symbol) => unknown,
  ) =>
    claimHost({
      mode: "claim",
      durable: true,
      script: [{ answer: "added the line", commits: 1 }],
      manager: { reviewChanges: true },
      gateLedger: (ref) =>
        new Proxy(ref, {
          get(target, key, receiver) {
            const stand = ran.done ? after?.(target, key) : undefined;
            if (stand !== undefined) return stand;
            if (key !== "setKeptOpenBy") return Reflect.get(target, key, receiver);
            return async (...args: Parameters<SetKeptOpenBy>) => {
              const [id, , options] = args;
              if (options?.hold === undefined || ran.done) return target.setKeptOpenBy!(...args);
              ran.done = true;
              await meanwhile(target, id, options.claim);
              return target.setKeptOpenBy!(...args);
            };
          },
        }),
    });
  /** No request of the first attempt is left `suspended` (or running): the stop was ended. */
  const firstAttemptEnds = async (lab: ReturnType<typeof claimHost>) => {
    const store = (await (lab.stores as StoreAdapter).resolve(["primary"])).request!;
    await vi.waitFor(async () => {
      const statuses = (await store.list({ sessionId: "s_task_tasks_conv-a_t1" })).map((r) => r.status);
      expect(statuses.length).toBeGreaterThan(0);
      expect(statuses.filter((s) => s === "suspended" || s === "in_progress")).toEqual([]);
    }, { timeout: 10_000, interval: 50 });
  };
  const LATER = 10 * 60_000;

  it("ends the run's review stop when its task is cancelled after the check read the row and before it mirrored the stop", async () => {
    const ran = { done: false };
    const lab = hostWithGap(async (ref, id) => void (await ref.cancel(id, "cancelled by the test, between the read and the write")), ran);
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(ran.done).toBe(true);
    const task = await lab.row(CONVERSATIONS, "t1", "conv-a");
    expect(task.status).toBe("cancelled");
    expect(task.holds?.some((h) => h.source.kind === "suspension") ?? false).toBe(false);
    await firstAttemptEnds(lab);
  }, 60_000);

  it("ends the old attempt's review stop when a later attempt takes the row in that gap, and leaves the later attempt's row alone", async () => {
    const ran = { done: false };
    let taken: Task | undefined;
    const lab = hostWithGap(async (ref, id) => {
      // The lease lapses, a sweep reclaims the row, and the next claim takes it: a second attempt.
      await ref.reclaim(Date.now() + LATER);
      taken = JSON.parse(JSON.stringify(await ref.claim("other-drain", { leaseDurationMs: LATER, eligibility: (t) => t.id === id }))) as Task;
    }, ran);
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(taken).toMatchObject({ status: "in_progress", attempts: 2 });
    await firstAttemptEnds(lab);
    // The second attempt's row, as its claim left it: not cancelled, no mirror, its lease its own.
    const task = await lab.row(CONVERSATIONS, "t1", "conv-a");
    expect(task).toMatchObject({ status: "in_progress", attempts: 2, leaseUntil: taken!.leaseUntil });
    expect(task.holds?.some((h) => h.source.kind === "suspension") ?? false).toBe(false);
  }, 60_000);

  it("takes the row back and mirrors the review stop when only its claim's lease lapsed in that gap", async () => {
    // No reclaim moved the row: it is still this attempt's and turn's. Cancelling the stop here would
    // let the run's resume, admitted on the same attempt, complete the task on a review nobody gave.
    const ran = { done: false };
    const lab = hostWithGap(async (ref, id, claim) => {
      // The claim's lease ends in the past: the write that follows finds it lapsed.
      const renewed = await ref.renewLease(id, Date.now() - 1, { claim });
      expect(renewed.outcome).toBe("recorded");
    }, ran);
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(ran.done).toBe(true);
    // The review waits for its person, on the row, as it does with no lapse: no lease, nothing settled.
    const task = await lab.row(CONVERSATIONS, "t1", "conv-a");
    expect(task).toMatchObject({ status: "in_progress", attempts: 1, keptOpenBy: "suspended" });
    expect(task.leaseUntil).toBeUndefined();
    expect(task.holds?.find((h) => h.source.kind === "suspension")?.ask).toMatchObject({ kind: "review" });
  }, 60_000);

  /** The claim's lease ends in the past: the hold write that follows finds it lapsed. */
  const lapse = async (ref: TaskCollectionRef, id: string, claim: Parameters<SetKeptOpenBy>[2]["claim"]) => {
    expect((await ref.renewLease(id, Date.now() - 1, { claim })).outcome).toBe("recorded");
  };

  it("ends the review stop as superseded when the lease lapsed and the takeover's renewal gives no verdict", async () => {
    const ran = { done: false };
    const lab = hostWithGap(lapse, ran, (_target, key) => (key === "renewLease" ? async () => undefined : undefined));
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(ran.done).toBe(true);
    await firstAttemptEnds(lab);
    const task = await lab.row(CONVERSATIONS, "t1", "conv-a");
    expect(task.holds?.some((h) => h.source.kind === "suspension") ?? false).toBe(false);
    // Not cancelled, nothing settled: the row is left on its lapsed lease for the sweep to reclaim.
    expect(task).toMatchObject({ status: "in_progress", attempts: 1 });
    expect(task.leaseUntil).toBeLessThan(Date.now());
  }, 60_000);

  it("ends the review stop as superseded when the lease lapsed on a row with no lease span to take it back for", async () => {
    // A row claimed before the span was stored: no `leaseDurationMs`, and a deadline no later than its last write.
    const ran = { done: false };
    const legacy = (stored: Task | undefined): Task | undefined => {
      if (stored === undefined) return undefined;
      const { leaseDurationMs: _span, ...row } = JSON.parse(JSON.stringify(stored)) as Task;
      return { ...row, updatedAt: row.leaseUntil ?? row.updatedAt };
    };
    // Every read of the gate's ledger sees the legacy row from the gap on, as a stored one would read.
    const lab = hostWithGap(lapse, ran, (target, key) =>
      key === "getCommitted"
        ? async (id: string) => legacy(await target.getCommitted!(id))
        : key === "get"
          ? (id: string) => legacy(target.get(id) as Task | undefined)
          : undefined,
    );
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    expect(ran.done).toBe(true);
    await firstAttemptEnds(lab);
    const task = await lab.row(CONVERSATIONS, "t1", "conv-a");
    expect(task.holds?.some((h) => h.source.kind === "suspension") ?? false).toBe(false);
    // Not cancelled, nothing settled: the row is left on its lapsed lease for the sweep to reclaim.
    expect(task).toMatchObject({ status: "in_progress", attempts: 1 });
    expect(task.leaseUntil).toBeLessThan(Date.now());
  }, 60_000);

  it("keeps the review stop when the lease lapsed and the takeover's renewal fails, and says why", async () => {
    // Not a refusal: the store failed, and the attempt may still own the row. Ending the stop as
    // superseded here could let the task finish with no review, so the stop stays for the person.
    const ran = { done: false };
    const warned: string[] = [];
    const spy = vi.spyOn(console, "warn").mockImplementation((...args: unknown[]) => void warned.push(args.map(String).join(" ")));
    const errored = vi.spyOn(console, "error").mockImplementation((...args: unknown[]) => void warned.push(args.map(String).join(" ")));
    try {
      const lab = hostWithGap(lapse, ran, (_target, key) =>
        key === "renewLease"
          ? async () => {
              throw new Error("the store is down");
            }
          : undefined,
      );
      await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
      await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
      expect(ran.done).toBe(true);
      // Past every try the superseded cancel would make: the stop is still there to answer.
      await new Promise((resolve) => setTimeout(resolve, 1_500));
      const store = (await (lab.stores as StoreAdapter).resolve(["primary"])).request!;
      const statuses = (await store.list({ sessionId: "s_task_tasks_conv-a_t1" })).map((r) => r.status);
      expect(statuses).toContain("suspended");
      expect((await lab.row(CONVERSATIONS, "t1", "conv-a")).status).toBe("in_progress");
      expect(warned.some((line) => line.includes("the store is down"))).toBe(true);
    } finally {
      spy.mockRestore();
      errored.mockRestore();
    }
  }, 60_000);

  it.each([
    ["a confident not-done", verdict("not-done", 0.9, "the line is missing"), "The judge: not-done (0.90): the line is missing"],
    ["a confident ask", verdict("ask", 0.9, "which repository did you mean?"), "The judge: ask (0.90): which repository did you mean?"],
    ["a not-done under its floor", verdict("not-done", 0.3, "not sure"), "The judge: not-done (0.30), under its floor: not sure"],
  ])("asks for review on %s, the judge's reading shown as advice, holding no question", async (_what, read, line) => {
    const lab = claimHost({
      mode: "claim",
      durable: true,
      script: [{ answer: "added the line", commits: 1 }],
      manager: { judge: scriptedJudge(read), reviewChanges: true },
    });
    await lab.seed({ ledgerId: CONVERSATIONS, partition: "conv-a", id: "t1", goal: "add a changelog line", input: {} });
    await lab.runAttempt(CONVERSATIONS, "t1", "conv-a");
    const task = await lab.row(CONVERSATIONS, "t1", "conv-a");
    expect(task).toMatchObject({ status: "in_progress", attempts: 1 });
    expect(openOwnHolds(task)).toEqual([]);
    const review = task.holds?.find((h) => h.source.kind === "suspension");
    expect(review?.ask.kind).toBe("review");
    expect(review?.ask.prompt).toContain(line);
  }, 60_000);
});

describe("an accepted run's work lands where the person chose (FIX-2543)", () => {
  const PR_URL = "https://github.com/acme/widgets/pull/42";
  const PATH = process.env.PATH;
  let ghLog: string;
  /** While this file exists, `gh pr create` fails the way GitHub refuses a pull request into a deleted base. */
  let failCreate: string;
  const ghCalls = () => (existsSync(ghLog) ? readFileSync(ghLog, "utf8").trim().split("\n") : []);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();
  const isAncestor = (cwd: string, commit: string, ref: string) => {
    try {
      git(cwd, "merge-base", "--is-ancestor", commit, ref);
      return true;
    } catch {
      return false;
    }
  };

  // `gh` is a stub on PATH: it logs each call, finds no pull request open, and prints a link for one it opens.
  beforeAll(() => {
    const bin = mkdtempSync(join(tmpdir(), "harness-manager-land-gh-"));
    dirs.push(bin);
    ghLog = join(bin, "calls.log");
    failCreate = join(bin, "fail-create");
    writeFileSync(
      join(bin, "gh"),
      `#!/usr/bin/env node
const args = process.argv.slice(2);
require("node:fs").appendFileSync(${JSON.stringify(ghLog)}, args.join(" ") + "\\n");
if (args[1] === "create" && require("node:fs").existsSync(${JSON.stringify(failCreate)})) {
  process.stderr.write("pull request create failed: GraphQL: Base sha can't be blank, Base ref must be a branch (createPullRequest)\\n");
  process.exit(1);
}
process.stdout.write(args[0] === "pr" && args[1] === "create" ? ${JSON.stringify(PR_URL)} + "\\n" : "[]");
`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    process.env.PATH = `${bin}${delimiter}${PATH ?? ""}`;
  });
  afterAll(() => {
    process.env.PATH = PATH;
  });

  it("offers no way to land a run cloned from a remote, so the review keeps its plain Accept, which completes it", async () => {
    const h = host({ script: ["commits"], clone: true });
    const calls = ghCalls().length;
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      expect(reviewDetail((await h.stop(h.review(held)!))?.data)).toMatchObject({ lands: [], landFailed: null });
      expect((await h.answer({ verdict: "accepted" })).status).toBe(202);
      const done = await h.until((t) => t.status === "completed", "the plain accept to complete it");
      expect(done.output).toMatchObject({ landed: null });
      // Nothing was pushed or opened (the run's own pull-request lookup may still ask GitHub).
      expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr "))).toEqual([]);
    } finally {
      await h.dispose();
    }
  });

  it("offers both ways on the review: open a pull request, or merge locally", async () => {
    const h = host({ script: ["commits"], remote: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      expect(reviewDetail((await h.stop(h.review(held)!))?.data)).toMatchObject({ lands: ["pull-request", "merge"], landFailed: null });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("on Open a PR, pushes the run's branch, opens its pull request, and puts the link on the task and the session's record", async () => {
    const h = host({ script: ["commits"], remote: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const branch = reviewDetail((await h.stop(h.review(held)!))?.data)!.branch!;
      expect((await h.answer({ verdict: "accepted", land: "pull-request" })).status).toBe(202);
      const done = await h.until((t) => t.status === "completed", "the accept to land and complete it");

      // pushed: the run's commit is on the remote's copy of its branch.
      expect(git(h.remote, "rev-parse", `refs/heads/${branch}`)).toBe(git(h.seen[0]!.cwd, "rev-parse", "HEAD"));
      // opened: gh was asked to open it from the run's branch into the base.
      expect(ghCalls().some((call) => call.startsWith("pr create") && call.includes(`--head acme:${branch}`) && call.includes("--repo github.com/acme/widgets") && call.includes("--base main"))).toBe(true);
      expect(done.output).toMatchObject({
        review: "accepted",
        landed: { kind: "pull-request", url: PR_URL, number: 42, branch, base: "main" },
      });
      expect(await h.pullRequests(done.run!.sessionId!)).toEqual([`${OBSERVED_PULL_REQUESTS}/github.com/acme/widgets/42`]);
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("on Merge locally, lands the run's commit on the base branch of the person's checkout, and says the branch and commit", async () => {
    const h = host({ script: ["commits"] });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      const commit = git(h.seen[0]!.cwd, "rev-parse", "HEAD");
      expect((await h.answer({ verdict: "accepted", land: "merge" })).status).toBe(202);
      const done = await h.until((t) => t.status === "completed", "the accept to merge and complete it");

      expect(isAncestor(h.sourceRepo, commit, "refs/heads/main")).toBe(true);
      expect(done.output).toMatchObject({
        review: "accepted",
        landed: { kind: "merge", branch: "main", commit: git(h.sourceRepo, "rev-parse", "main"), checkout: h.sourceRepo },
      });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("stops a merge that conflicts, asks again with the error and nothing changed, and a pull request after it lands", async () => {
    // One try: the failure goes straight back to the person.
    const h = host({ script: ["commits"], remote: true, landAttempts: 1 });
    try {
      await h.start();
      const first = await h.until(h.waiting, "the review");
      // The person's main changed the same file meanwhile.
      writeFileSync(join(h.sourceRepo, "change-1.txt"), "the person's own line\n");
      git(h.sourceRepo, "add", "change-1.txt");
      git(h.sourceRepo, "-c", "user.name=p", "-c", "user.email=p@p", "commit", "-q", "-m", "The person's change");
      const main = git(h.sourceRepo, "rev-parse", "main");
      const commit = git(h.seen[0]!.cwd, "rev-parse", "HEAD");

      await h.answer({ verdict: "accepted", land: "merge" });
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== h.review(first)!.id, "the review asked again");

      expect(again.status).toBe("in_progress");
      expect(h.review(again)!.ask.prompt).toContain("Merging locally failed");
      expect(h.review(again)!.ask.prompt).toContain("change-1.txt");
      expect(reviewDetail((await h.stop(h.review(again)!))?.data)?.landFailed).toMatchObject({ land: "merge" });
      // Nothing resolved and nothing lost: main is where it was, the run's commit still on its branch.
      expect(git(h.sourceRepo, "rev-parse", "main")).toBe(main);
      expect(git(h.sourceRepo, "status", "--porcelain", "--untracked-files=no")).toBe("");
      expect(git(h.seen[0]!.cwd, "rev-parse", "HEAD")).toBe(commit);

      await h.answer({ verdict: "accepted", land: "pull-request" });
      const done = await h.until((t) => t.status === "completed", "the pull request after the conflict");
      expect(done.output).toMatchObject({ landed: { kind: "pull-request", url: PR_URL } });
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("asks again when the push fails, keeping the run's commit, and a retry once the remote is back lands", async () => {
    const h = host({ script: ["commits"], remote: true, landAttempts: 1 });
    try {
      await h.start();
      const first = await h.until(h.waiting, "the review");
      rmSync(h.remote, { recursive: true, force: true });

      await h.answer({ verdict: "accepted", land: "pull-request" });
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== h.review(first)!.id, "the review asked again");
      expect(h.review(again)!.ask.prompt).toContain("Opening the pull request failed");
      expect(existsSync(h.seen[0]!.cwd)).toBe(true);

      // Back as it was: with its main, which the pull request goes into.
      execFileSync("git", ["init", "-q", "--bare", h.remote]);
      git(h.seen[0]!.cwd, "push", "-q", h.remote, "HEAD~1:refs/heads/main");
      await h.answer({ verdict: "accepted", land: "pull-request" });
      const done = await h.until((t) => t.status === "completed", "the retry to land");
      expect(done.output).toMatchObject({ landed: { kind: "pull-request", url: PR_URL } });
      expect(git(h.remote, "rev-parse", `refs/heads/${(done.output as { branch: string }).branch}`)).toBe(git(h.seen[0]!.cwd, "rev-parse", "HEAD"));
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-2658: Open a PR failed once and gave up. The push was refused (GH005),
  // and on Retry the run's branch was gone: the coder had moved the work to a
  // branch of its own and opened the pull request from there.
  /** Refuse the remote's first `times` pushes the way GitHub refused the long branch. */
  const refusePushes = (remote: string, times: number) => {
    const count = join(remote, "refused");
    writeFileSync(
      join(remote, "hooks", "pre-receive"),
      `#!/bin/sh\nn=$(cat '${count}' 2>/dev/null || echo 0)\nif [ "$n" -lt ${times} ]; then echo $((n+1)) > '${count}'; echo "error: GH005: Sorry, refs longer than 255 bytes are not allowed." >&2; exit 1; fi\n`,
    );
    chmodSync(join(remote, "hooks", "pre-receive"), 0o755);
  };

  it("hands a refused push to the coding session with the person's note, and opens the pull request when it stops, without asking again", async () => {
    const h = host({ script: ["commits", "no-commit"], remote: true });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      refusePushes(h.remote, 1);
      await h.answer({ verdict: "accepted", land: "pull-request", words: "Keep trying until the PR is pushed." });
      const done = await h.until((t) => t.status === "completed", "the landing to recover on its own");

      // One more step of the same session, told the exact error and the person's words.
      expect(h.seen).toHaveLength(2);
      expect(h.seen[1]!.resume).toBe("sess_1");
      expect(h.seen[1]!.prompt).toContain("GH005");
      expect(h.seen[1]!.prompt).toContain("Keep trying until the PR is pushed.");
      expect(done.output).toMatchObject({ review: "accepted", landed: { kind: "pull-request", url: PR_URL } });
      expect(await h.pullRequests(done.run!.sessionId!)).toEqual([`${OBSERVED_PULL_REQUESTS}/github.com/acme/widgets/42`]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("lands the branch the run moved its work to, when its own branch is gone", async () => {
    const h = host({ script: ["commits-renames"], remote: true });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      await h.answer({ verdict: "accepted", land: "pull-request" });
      const done = await h.until((t) => t.status === "completed", "the landing from the moved branch");

      expect(done.output).toMatchObject({ landed: { kind: "pull-request", branch: "teammates/tidy-task-list", url: PR_URL } });
      expect(git(h.remote, "rev-parse", "refs/heads/teammates/tidy-task-list")).toBe(git(h.seen[0]!.cwd, "rev-parse", "HEAD"));
      expect(await h.pullRequests(done.run!.sessionId!)).toEqual([`${OBSERVED_PULL_REQUESTS}/github.com/acme/widgets/42`]);
      // Nothing for the coder to fix: one step.
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("stops after its tries, and the review it asks again lists each one", async () => {
    const h = host({ script: ["commits"], remote: true });
    try {
      await h.start();
      const first = await h.until(h.waiting, "the review");
      refusePushes(h.remote, 99);
      await h.answer({ verdict: "accepted", land: "pull-request" });
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== h.review(first)!.id, "the review asked again", 45_000);

      // Three tries: the first, and two after a step of the coding session each.
      expect(h.seen).toHaveLength(3);
      const detail = reviewDetail((await h.stop(h.review(again)!))?.data);
      expect(detail?.landAttempts).toHaveLength(3);
      expect(detail?.landAttempts?.every((attempt) => attempt.land === "pull-request" && attempt.message.includes("GH005"))).toBe(true);
      expect(detail?.landFailed).toMatchObject({ land: "pull-request" });
      // Nothing forced, nothing lost.
      expect(() => git(h.remote, "rev-parse", `refs/heads/${detail!.branch}`)).toThrow();
      expect(existsSync(h.seen[0]!.cwd)).toBe(true);
    } finally {
      await h.dispose();
    }
  }, 90_000);

  // FIX-2858: GitHub refused the pull request, the failure was handed to the
  // coding session, and the coder opened one itself with gh, outside the landing.
  it("asks the person again when GitHub refuses the pull request, and hands the coding session nothing", async () => {
    const h = host({ script: ["commits", "no-commit"], remote: true });
    try {
      await h.start();
      const first = await h.until(h.waiting, "the review");
      writeFileSync(failCreate, "");
      await h.answer({ verdict: "accepted", land: "pull-request" });
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== h.review(first)!.id, "the review asked again");

      // No step of the coding session: only landing opens the pull request.
      expect(h.seen).toHaveLength(1);
      const detail = reviewDetail((await h.stop(h.review(again)!))?.data);
      expect(detail?.landAttempts).toHaveLength(1);
      expect(detail?.landFailed).toMatchObject({ land: "pull-request" });
      expect(h.review(again)!.ask.prompt).toContain("Opening the pull request failed");
    } finally {
      rmSync(failCreate, { force: true });
      await h.dispose();
    }
  }, 60_000);

  // FIX-3022. The run's commit reached main by a push while the review waited, and the card still offered Merge locally.
  it("closes the review with no accept, landed on its base, when the run's commits reach the base while it waits", async () => {
    const h = host({ script: ["commits"], upstream: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      expect(reviewDetail(await h.reviewData(held))?.lands).toContain("merge");
      const commit = git(h.seen[0]!.cwd, "rev-parse", "HEAD");
      // Someone pushes the run's commit to the remote's main, outside the review, and a check of the base says so.
      git(h.seen[0]!.cwd, "push", "-q", h.remote, `${commit}:refs/heads/main`);
      expect((await h.act("release", h.landedEvent(held))).output).toBe("released");
      const done = await h.until((t) => t.status === "completed", "the review to settle on the landed work", 20_000);
      expect(done.output).toMatchObject({ review: null, landed: { kind: "in-base", base: "main", commit } });
      // No card is left to offer Merge locally, or any way to land.
      expect(h.review(done)).toBeUndefined();
      expect(await h.statuses()).toContain("The run's commits are already on main, so the review is closed: the work landed there.");
      // Nobody answered it, nothing was merged into the person's checkout, and no run started.
      expect(isAncestor(h.sourceRepo, commit, "refs/heads/main")).toBe(false);
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // A run holds the credentials that push and merge: work it put on the base itself, before the card, is never
  // taken as landed. The card is asked, and its end by the landed event asks it again.
  it("asks the review, and never closes it as landed, when the run itself put its commits on the base before the review", async () => {
    const h = host({ script: ["commits-lands"], upstream: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const first = h.review(held)!;
      await h.act("release", h.landedEvent(held));
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== first.id, "the review asked again");
      expect(again.status).toBe("in_progress");
      expect(again.output ?? null).toBeNull();
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("ends as cancelled, never landed, when the task is cancelled while the run's commits are on the base", async () => {
    const h = host({ script: ["commits"], upstream: true });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      const commit = git(h.seen[0]!.cwd, "rev-parse", "HEAD");
      git(h.seen[0]!.cwd, "push", "-q", h.remote, `${commit}:refs/heads/main`);
      await h.act("cancel");
      const after = await h.until((t) => t.status === "cancelled" && (t.holds ?? []).length === 0, "the cancel to close the review");
      expect(after.output ?? null).toBeNull();
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("keeps the review open, offering every way, when a work-landed end finds the run's commits not on the base", async () => {
    const h = host({ script: ["commits"], upstream: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const first = h.review(held)!;
      expect((await h.act("release", h.landedEvent(held))).output).toBe("released");
      // Read again: still waiting, and still offering both ways to land.
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== first.id, "the review asked again");
      expect(again.status).toBe("in_progress");
      expect(reviewDetail(await h.reviewData(again))?.lands).toEqual(["pull-request", "merge"]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("never settles a cancelled task's review as accepted when the work's landing is delivered after the cancel", async () => {
    const h = host({ script: ["commits"], upstream: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const landed = h.landedEvent(held);
      const commit = git(h.seen[0]!.cwd, "rev-parse", "HEAD");
      await h.act("cancel");
      // The commit reaches main after the cancel, and its news arrives: the cancel still stands.
      git(h.seen[0]!.cwd, "push", "-q", h.remote, `${commit}:refs/heads/main`);
      await h.act("release", landed);
      await h.until((t) => t.status === "cancelled" && (t.holds ?? []).length === 0, "the cancel to close the review");
      // Past a few looks: still cancelled, with nothing settled on it.
      await new Promise((resolve) => setTimeout(resolve, 1_000));
      const after = await h.until(() => true, "the task");
      expect(after.status).toBe("cancelled");
      expect(after.output ?? null).toBeNull();
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-3022. Nobody delivers the landing by hand, and the user follows nothing: the review's own schedule checks its base.
  it("schedules a check of the review's base every five minutes while it waits, and drops it once the review is answered", async () => {
    const h = host({ script: ["commits"], upstream: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const topic = h.landedEvent(held).key;
      expect([...h.index.entries.values()]).toMatchObject([{ key: topic, cron: "*/5 * * * *", userId: ALICE, orgId: ORG_ID }]);
      expect((await h.answer({ verdict: "accepted" })).status).toBe(202);
      await h.until((t) => t.status === "completed", "the review answered");
      expect(h.index.entries.size).toBe(0);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("closes the review, landed on its base, once its schedule's check finds the run's commit on the base", async () => {
    const h = host({ script: ["commits"], upstream: true });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      const commit = git(h.seen[0]!.cwd, "rev-parse", "HEAD");
      git(h.seen[0]!.cwd, "push", "-q", h.remote, `${commit}:refs/heads/main`);
      expect(await h.tick(1)).toMatchObject({ baseTips: 1, fired: [202] });
      const done = await h.until((t) => t.status === "completed", "the review to settle on the landed work", 20_000);
      expect(done.output).toMatchObject({ review: null, landed: { kind: "in-base", base: "main", commit } });
      expect(h.seen).toHaveLength(1);
      // Closed, its schedule is gone: nothing checks it again.
      expect(h.index.entries.size).toBe(0);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("still closes a landed review when the check of another open review beside it fails", async () => {
    const h = host({ script: ["commits"], upstream: true });
    try {
      await h.start();
      await h.until(h.waiting, "the review");
      await h.act("openElsewhere", { topic: "0-unreadable" });
      const commit = git(h.seen[0]!.cwd, "rev-parse", "HEAD");
      git(h.seen[0]!.cwd, "push", "-q", h.remote, `${commit}:refs/heads/main`);
      const ticked = await h.tick(1);
      expect(ticked.fired).toHaveLength(2);
      expect(ticked.baseTips).toBe(1);
      const done = await h.until((t) => t.status === "completed", "the review to settle past the unreadable one", 20_000);
      expect(done.output).toMatchObject({ review: null, landed: { kind: "in-base", base: "main", commit } });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("leaves the review, and its schedule, alone when the check finds the run's commit not on the base", async () => {
    const h = host({ script: ["commits"], upstream: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      // The base was read, and the review not ended: the same card still waits, checked again on the next fire.
      expect(await h.tick(1)).toMatchObject({ baseTips: 1, open: [h.landedEvent(held).key] });
      await new Promise((resolve) => setTimeout(resolve, 500));
      const after = await h.until(() => true, "the task");
      expect(after.status).toBe("in_progress");
      expect(h.review(after)?.id).toBe(h.review(held)!.id);
    } finally {
      await h.dispose();
    }
  }, 60_000);
});

// FIX-2781.
describe("a run on a branch with a pull request already open from it puts its work there, unasked", () => {
  const PR_URL = "https://github.com/acme/widgets/pull/42";
  const PATH = process.env.PATH;
  let ghLog: string;
  // When set, how many more times `pr list` finds #42 open; then it finds none (closed since).
  let listsLeft: string;
  let headMode: string;
  // When written, the remote whose copy of the branch is #42's head.
  let headFrom: string;
  // When written, what #42 reads as: "merged" or "closed".
  let pr42: string;
  // When written, the commit #42's head reads as.
  let pr42Head: string;
  // When written, when #42 merged, as GitHub names it; otherwise the time it is read.
  let pr42MergedAt: string;
  // When written, what GitHub's compare of two commits answers, for commits the checkout doesn't have.
  let compareStatus: string;
  const ghCalls = () => (existsSync(ghLog) ? readFileSync(ghLog, "utf8").trim().split("\n") : []);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  // `gh` is a stub on PATH: pull request #42 is open from whatever branch is asked about, and it is read back as open.
  beforeAll(() => {
    const bin = mkdtempSync(join(tmpdir(), "harness-manager-open-pr-gh-"));
    dirs.push(bin);
    ghLog = join(bin, "calls.log");
    listsLeft = join(bin, "lists-left");
    headMode = join(bin, "head-mode");
    headFrom = join(bin, "head-from");
    pr42 = join(bin, "pr-42");
    pr42Head = join(bin, "pr-42-head");
    compareStatus = join(bin, "compare-status");
    pr42MergedAt = join(bin, "pr-42-merged-at");
    writeFileSync(
      join(bin, "gh"),
      `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(ghLog)}, args.join(" ") + "\\n");
const mode = fs.existsSync(${JSON.stringify(headMode)}) ? fs.readFileSync(${JSON.stringify(headMode)}, "utf8") : "unknown";
if (mode === "error" && args[0] === "api" && /pulls\\/42$/.test(args[args.length - 1])) process.exit(1);
const listed = () => {
  if (!fs.existsSync(${JSON.stringify(listsLeft)})) return true;
  const left = Number(fs.readFileSync(${JSON.stringify(listsLeft)}, "utf8"));
  fs.writeFileSync(${JSON.stringify(listsLeft)}, String(left - 1));
  return left > 0;
};
// When headFrom names a remote, #42's head is that remote's copy of the branch asked about, as GitHub reports it.
const head = () => {
  if (!fs.existsSync(${JSON.stringify(headFrom)})) return {};
  const branch = args[args.indexOf("--head") + 1];
  try {
    const sha = require("node:child_process").execFileSync("git", ["--git-dir", fs.readFileSync(${JSON.stringify(headFrom)}, "utf8"), "rev-parse", "refs/heads/" + branch], { encoding: "utf8" }).trim();
    return { headRefOid: sha };
  } catch {
    return {};
  }
};
const out =
  args[0] === "pr" && args[1] === "list"
    ? JSON.stringify(listed() ? [{ number: 42, url: ${JSON.stringify(PR_URL)}, baseRefName: "main", isCrossRepository: false, ...head() }] : [])
    : args[0] === "pr" && args[1] === "create"
      ? "https://github.com/acme/widgets/pull/43\\n"
      : args[0] === "api" && /pulls\\?/.test(args[args.length - 1])
        ? JSON.stringify([{
            number: 42, html_url: ${JSON.stringify(PR_URL)}, title: "The run's pull request", state: "open", draft: false, merged: false,
            created_at: new Date().toISOString(),
            head: { ref: decodeURIComponent(/head=[^&:]*:?([^&]+)/.exec(args[args.length - 1])?.[1] ?? ""), sha: "0", repo: { full_name: "acme/widgets" } },
            base: { repo: { full_name: "acme/widgets" } },
          }])
      : args[0] === "api" && /pulls\\/42$/.test(args[args.length - 1])
        ? (() => {
            // What #42 reads as once a test merges or closes it.
            const now = fs.existsSync(${JSON.stringify(pr42)}) ? fs.readFileSync(${JSON.stringify(pr42)}, "utf8") : "open";
            const sha = fs.existsSync(${JSON.stringify(pr42Head)}) ? fs.readFileSync(${JSON.stringify(pr42Head)}, "utf8") : "0";
            return JSON.stringify({ number: 42, html_url: ${JSON.stringify(PR_URL)}, state: now === "open" ? "open" : "closed", merged: now === "merged", merged_at: now === "merged" ? (fs.existsSync(${JSON.stringify(pr42MergedAt)}) ? fs.readFileSync(${JSON.stringify(pr42MergedAt)}, "utf8") : new Date().toISOString()) : null, head: { ref: "x", sha } });
          })()
      : args[0] === "api" && /\\/compare\\//.test(args[args.length - 1])
        ? (() => {
            // GitHub's compare of base...head: "behind" when base holds head, as GitHub has every pushed commit.
            if (fs.existsSync(${JSON.stringify(compareStatus)})) return JSON.stringify({ status: fs.readFileSync(${JSON.stringify(compareStatus)}, "utf8") });
            const [base, head] = args[args.length - 1].split("/compare/")[1].split("...");
            const holds = (a, b) => { try { require("node:child_process").execFileSync("git", ["merge-base", "--is-ancestor", b, a], { stdio: "ignore" }); return true; } catch { return false; } };
            if (base === head) return JSON.stringify({ status: "identical" });
            return JSON.stringify({ status: holds(base, head) ? "behind" : holds(head, base) ? "ahead" : "diverged" });
          })()
        : "[]";
process.stdout.write(out);
`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    process.env.PATH = `${bin}${delimiter}${PATH ?? ""}`;
  });
  afterAll(() => {
    process.env.PATH = PATH;
  });
  afterEach(() => {
    rmSync(listsLeft, { force: true });
    rmSync(headMode, { force: true });
    rmSync(headFrom, { force: true });
    rmSync(pr42, { force: true });
    rmSync(pr42Head, { force: true });
    rmSync(compareStatus, { force: true });
    rmSync(pr42MergedAt, { force: true });
  });

  it.each(["open", "error"])("names the open pull request's state, and keeps its push, when GitHub's read is %s", async (mode) => {
    writeFileSync(headMode, mode);
    const h = host({ script: ["commits"], remote: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const detail = reviewDetail(await h.reviewData(held));
      // Whether a push adds anything is the tip's to say; an unread state never hides it.
      // No local merge beside the pull request the work is on: it would land the work beside it.
      expect(detail?.lands).toEqual(["pull-request"]);
      expect(detail?.pullRequest).toEqual({ number: 42, url: PR_URL, state: mode === "error" ? null : "open" });
      // This host doesn't wait on pull requests, so Done completes the task: the card offers no Close task now.
      expect(detail?.awaitsPullRequests).toBe(false);
    } finally {
      await h.dispose();
    }
  }, 60_000);
  /** Refuse the remote's first `times` pushes, as GitHub refuses one. */
  const refusePushes = (remote: string, times: number) => {
    const count = join(remote, "refused");
    writeFileSync(
      join(remote, "hooks", "pre-receive"),
      `#!/bin/sh\nn=$(cat '${count}' 2>/dev/null || echo 0)\nif [ "$n" -lt ${times} ]; then echo $((n+1)) > '${count}'; echo "error: GH006: Protected branch update failed." >&2; exit 1; fi\n`,
    );
    chmodSync(join(remote, "hooks", "pre-receive"), 0o755);
  };
  // #42 as the task's record keeps it once a person's accept on the task landed on it.
  const KEY = "github.com/acme/widgets/42";
  /** An earlier turn of this task, whose accept a person gave landed on #42. */
  const acceptedOnto42 = (h: ReturnType<typeof host>) => h.seedRunRecord({ landedPullRequests: [KEY] });

  // Jake's report: eng.coder pushed a fix for review feedback to the branch of the pull request it had opened, and
  // was then asked "Open a PR / Merge locally" about it. The work already had its pull request; a second one is never offered.
  it("pushes the run's commit to that pull request, asks no review offering Open a PR or Merge locally, and waits on it", async () => {
    const h = host({ script: ["commits"], remote: true, awaitPullRequests: true });
    const calls = ghCalls().length;
    try {
      await acceptedOnto42(h);
      await h.start();
      const settled = await h.until(
        (t) => h.waiting(t) || openHolds(t).some((hold) => hold.ask.kind === "external"),
        "the review or the wait on its pull request",
      );
      // No review was asked: the pull request is where the person reviews the work.
      expect(h.review(settled)).toBeUndefined();
      expect(openHolds(settled).filter((hold) => hold.ask.kind === "external").map((hold) => hold.ask.prompt).join(" ")).toContain("#42");

      // The commit is on the remote's copy of the branch, and no second pull request was opened.
      const cwd = h.seen[0]!.cwd;
      const branch = git(cwd, "rev-parse", "--abbrev-ref", "HEAD");
      expect(git(h.remote, "rev-parse", `refs/heads/${branch}`)).toBe(git(cwd, "rev-parse", "HEAD"));
      expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr create"))).toEqual([]);

      // The stream says where the work went, and the session's record holds the pull request the task waits on.
      expect((await h.statuses()).some((line) => line.startsWith(`Pushed ${branch} to pull request #42`) && line.includes(PR_URL))).toBe(true);
      expect(await h.pullRequests(settled.run!.sessionId!)).toEqual([`${OBSERVED_PULL_REQUESTS}/github.com/acme/widgets/42`]);
      expect(h.seen).toHaveLength(1);
      // This turn's open of the record kept what the earlier accept landed on.
      expect((await h.runRecord())?.landedPullRequests).toEqual([KEY]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // The person wasn't asked about this landing, so a failure of it is theirs to see, not the coding
  // session's to fix; and they are offered only that pull request, never a second one or a local merge.
  it("asks the person when that push is refused, offering that pull request alone, and records their accept", async () => {
    const h = host({ script: ["commits", "no-commit"], remote: true });
    try {
      await acceptedOnto42(h);
      refusePushes(h.remote, 2);
      await h.start();
      const asked = await h.until(h.waiting, "the review after the refused push");

      // Straight to the person: no step of the coding session was spent on it.
      expect(h.seen).toHaveLength(1);
      const hold = h.review(asked)!;
      expect(hold.ask.prompt).toContain("GH006");
      expect(hold.ask.prompt).toContain("pull request #42, already open");
      expect(hold.ask.prompt).not.toContain("choose the other way");
      expect(reviewDetail((await h.stop(hold))?.data)?.lands).toEqual(["pull-request"]);

      // The person accepts; that push is refused too, so it is handed to the coding session as any
      // accept's is, and when the session stops it lands on #42: the person's accept is the review.
      await h.answer({ verdict: "accepted", land: "pull-request" });
      const done = await h.until((t) => t.status === "completed", "the landing after the person's accept", 45_000);
      expect(h.seen).toHaveLength(2);
      expect(done.output).toMatchObject({ review: "accepted", landed: { kind: "pull-request", number: 42, existing: true } });
      expect(ghCalls().filter((call) => call.startsWith("pr create"))).toEqual([]);
    } finally {
      await h.dispose();
    }
  }, 90_000);

  // A pull request seen on the branch during the task, or one the coding session opened itself, can be someone
  // else's: a run's branch can be renamed to match any branch with one open, and the session's record stamps every
  // pull request on its branch. Only a person's accept makes it the task's; until then the host's credentials push
  // nothing to it. The person is asked, and their accept still puts the work on it, not on a second one.
  it("asks the person, and pushes nothing, about an open pull request no accept on this task landed on; their accept reuses it", async () => {
    const h = host({ script: ["commits"], remote: true, awaitPullRequests: true });
    const calls = ghCalls().length;
    try {
      await h.start();
      const asked = await h.until(h.waiting, "the review");

      const detail = reviewDetail((await h.stop(h.review(asked)!))?.data);
      expect(detail?.lands).toEqual(["pull-request"]);
      // FIX-2920: the review names that pull request as where a `pull-request` accept puts the work, so no card
      // invites the user to open a second one. Without it, the card's button read "Open pull request" beside a #42 link.
      expect(detail?.openPullRequest).toEqual({ number: 42, url: PR_URL });
      expect(detail?.pullRequests).toEqual([{ number: 42, url: PR_URL }]);
      expect(h.review(asked)!.ask.prompt).toContain(`Pull request #42 is already open from`);
      expect(h.review(asked)!.ask.prompt).toContain("no second pull request is opened");
      expect((await h.statuses()).some((line) => line.includes("#42") && line.includes("didn't open it"))).toBe(true);
      const cwd = h.seen[0]!.cwd;
      const branch = git(cwd, "rev-parse", "--abbrev-ref", "HEAD");
      expect(() => git(h.remote, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)).toThrow();
      expect((await h.runRecord())?.landedPullRequests).toEqual([]);

      // The person accepts: the work goes onto #42, no second pull request, and #42 is now the task's.
      await h.answer({ verdict: "accepted", land: "pull-request" });
      await h.until((t) => openHolds(t).some((hold) => hold.ask.kind === "external"), "the wait on #42");
      expect(git(h.remote, "rev-parse", `refs/heads/${branch}`)).toBe(git(cwd, "rev-parse", "HEAD"));
      expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr create"))).toEqual([]);
      expect((await h.runRecord())?.landedPullRequests).toEqual([KEY]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-3023: Done on a task whose work has a pull request keeps the task open until that pull request merges or
  // closes; "Close task now" is the user saying they don't want to wait. Without `close` the accept waits (control).
  for (const close of [false, true]) {
    it(close ? "completes at once on an accept that closes the task, the pull request left as it is" : "control: an accept that lands nothing waits on the task's pull request", async () => {
      const h = host({ script: ["commits"], remote: true, awaitPullRequests: true });
      try {
        await h.start();
        const asked = await h.until(h.waiting, "the review");
        // The review says Done waits on the task's pull requests, so the card offers Close task now only here.
        expect(reviewDetail((await h.stop(h.review(asked)!))?.data)?.awaitsPullRequests).toBe(true);
        // Closing without landing can't also land: refused when it is given, not dropped.
        if (close) expect((await h.answer({ verdict: "accepted", land: "pull-request", close: true })).status).toBe(400);
        await h.answer(close ? { verdict: "accepted", close: true } : { verdict: "accepted" });
        const settled = await h.until(
          (t) => t.status === "completed" || openHolds(t).some((hold) => hold.ask.kind === "external"),
          "the task completed, or waiting on its pull request",
        );
        if (close) {
          expect(settled.status).toBe("completed");
          expect(settled.output).toMatchObject({ review: "accepted", landed: null });
        } else {
          expect(settled.status).not.toBe("completed");
          expect(openHolds(settled).filter((hold) => hold.ask.kind === "external").map((hold) => hold.ask.prompt).join(" ")).toContain("#42");
        }
      } finally {
        await h.dispose();
      }
    }, 60_000);
  }

  // FIX-2973: the run's own branch is gone and its checkout is on another branch. #42 open from that branch is
  // pushed to only when it is this task's; otherwise it may be someone else's, and the accept is refused, saying why.
  it("puts a run's work moved to another branch onto the pull request open from it only when that pull request is this task's", async () => {
    const h = host({ script: ["commits-renames"], remote: true });
    try {
      await acceptedOnto42(h);
      await h.start();
      const done = await h.until((t) => t.status === "completed", "the landing onto #42");
      expect(done.output).toMatchObject({ landed: { kind: "pull-request", number: 42, branch: "teammates/tidy-task-list", existing: true } });
      const cwd = h.seen[0]!.cwd;
      expect(git(h.remote, "rev-parse", "refs/heads/teammates/tidy-task-list")).toBe(git(cwd, "rev-parse", "HEAD"));
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("refuses an accept that would push a run's moved work onto a pull request that isn't this task's, and pushes nothing", async () => {
    const h = host({ script: ["commits-renames"], remote: true });
    const calls = ghCalls().length;
    try {
      await h.start();
      const asked = await h.until(h.waiting, "the review");
      await h.answer({ verdict: "accepted", land: "pull-request" });
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== h.review(asked)!.id, "the review asked again");

      const detail = reviewDetail((await h.stop(h.review(again)!))?.data);
      expect(detail?.landFailed?.land).toBe("pull-request");
      expect(detail?.landAttempts?.at(-1)?.message).toMatch(/#42 is open and isn't one of this run's, so nothing was pushed/);
      expect(() => git(h.remote, "rev-parse", "--verify", "--quiet", "refs/heads/teammates/tidy-task-list")).toThrow();
      expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr create"))).toEqual([]);
      expect((await h.runRecord())?.landedPullRequests ?? []).toEqual([]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-2920 (review): the review named #42 and its accept read "Push to PR #42". Closed before the user accepted,
  // the accept would have opened #43 instead, which the button never said. It pushes only to #42, and asks again.
  it("a user's accept onto the pull request the review named opens none when it closed since, and asks again with every way", async () => {
    const h = host({ script: ["commits"], remote: true });
    const calls = ghCalls().length;
    try {
      await h.start();
      const asked = await h.until(h.waiting, "the review");
      expect(reviewDetail((await h.stop(h.review(asked)!))?.data)?.openPullRequest).toEqual({ number: 42, url: PR_URL });

      // Closed before the accept's landing looks.
      writeFileSync(listsLeft, "0");
      await h.answer({ verdict: "accepted", land: "pull-request" });
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== h.review(asked)!.id, "the review asked again");

      const detail = reviewDetail((await h.stop(h.review(again)!))?.data);
      expect(detail?.landFailed?.land).toBe("pull-request");
      expect(detail?.openPullRequest).toBeNull();
      expect(detail?.lands).toEqual(["pull-request", "merge"]);
      expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr create"))).toEqual([]);
      // Not handed to the coding session: there is nothing for it to fix.
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // The run pushed its branch to #42 itself. The card offered "Push to PR #42" and "Merge locally" about work
  // already on #42: a push that would do nothing, and nothing said the work was there.
  it("offers no push, and no local merge, when the pull request's head is already the run's tip; an accept settles it", async () => {
    const h = host({ script: ["commits-pushes"], remote: true });
    const calls = ghCalls().length;
    try {
      writeFileSync(headFrom, h.remote);
      await h.start();
      const asked = await h.until(h.waiting, "the review");
      const hold = h.review(asked)!;
      const detail = reviewDetail((await h.stop(hold))?.data);
      expect(detail?.lands).toEqual([]);
      expect(detail?.openPullRequest).toEqual({ number: 42, url: PR_URL });
      expect(detail?.openPullRequestTip).toBe("pushed");
      expect(hold.ask.prompt).toContain("already on pull request #42");
      expect(hold.ask.prompt).not.toContain("An accept that lands as a pull request");

      const cwd = h.seen[0]!.cwd;
      const branch = git(cwd, "rev-parse", "--abbrev-ref", "HEAD");
      const pushed = git(h.remote, "rev-parse", `refs/heads/${branch}`);
      await h.answer({ verdict: "accepted" });
      const done = await h.until((t) => t.status === "completed", "the task settled without landing");
      expect(done.output).toMatchObject({ review: "accepted" });
      expect(git(h.remote, "rev-parse", `refs/heads/${branch}`)).toBe(pushed);
      expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr create"))).toEqual([]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-3008. A follow-up's work was already on #42; #42 merged, and the task's review sat "waiting on you" for 16 hours.
  describe("a review of work already on its pull request ends with that pull request", () => {
    const PULL_REQUEST = { event: "pull-request", key: KEY };
    /** A review naming #42, with the run's work already on it. */
    const reviewOn42 = async (h: ReturnType<typeof host>) => {
      writeFileSync(headFrom, h.remote);
      await h.start();
      return h.until(h.waiting, "the review");
    };

    it("names #42 among what ends its stop, on the task's hold", async () => {
      const h = host({ script: ["commits-pushes"], remote: true });
      try {
        const hold = h.review(await reviewOn42(h))!;
        expect(hold.source.closedBy).toContainEqual({ by: "event", event: "pull-request", key: KEY });
      } finally {
        await h.dispose();
      }
    }, 60_000);

    it("completes the task with no accept, landing nothing more, when #42's merge reaches it", async () => {
      const h = host({ script: ["commits-pushes"], remote: true });
      const calls = ghCalls().length;
      try {
        await reviewOn42(h);
        writeFileSync(pr42Head, git(h.seen[0]!.cwd, "rev-parse", "HEAD"));
        writeFileSync(pr42, "merged");
        expect((await h.act("release", PULL_REQUEST)).output).toBe("released");
        const done = await h.until((t) => t.status === "completed", "the task settled on the merge");
        expect(done.output).toMatchObject({ review: null, landed: { kind: "pull-request", number: 42, state: "merged" } });
        expect(await h.statuses()).toContain("Pull request #42 was merged, so the review is closed: the work landed there.");
        // Nothing was pushed or opened for it: the merge is where the work landed.
        expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr create"))).toEqual([]);
        expect(h.seen).toHaveLength(1);
        // A second copy of the merge finds nothing to end.
        expect((await h.act("release", PULL_REQUEST)).output).toBe("none");
      } finally {
        await h.dispose();
      }
    }, 60_000);

    it("asks again without #42, offering every way to land, when #42 closed unmerged", async () => {
      const h = host({ script: ["commits-pushes"], remote: true });
      try {
        const first = h.review(await reviewOn42(h))!;
        writeFileSync(pr42, "closed");
        expect((await h.act("release", PULL_REQUEST)).output).toBe("released");
        const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== first.id, "the review asked again");
        const hold = h.review(again)!;
        const detail = reviewDetail((await h.stop(hold))?.data);
        expect(detail?.openPullRequest).toBeNull();
        expect(detail?.lands).toEqual(["pull-request", "merge"]);
        // Nothing names #42 any more, so its later news ends nothing.
        expect(hold.source.closedBy).not.toContainEqual({ by: "event", event: "pull-request", key: KEY });
      } finally {
        await h.dispose();
      }
    }, 60_000);

    it("asks again without #42 when #42 closed unmerged after the run's checkout was removed", async () => {
      const h = host({ script: ["commits-pushes"], remote: true });
      try {
        const first = h.review(await reviewOn42(h))!;
        rmSync(h.seen[0]!.cwd, { recursive: true, force: true });
        writeFileSync(pr42, "closed");
        expect((await h.act("release", PULL_REQUEST)).output).toBe("released");
        const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== first.id, "the review asked again");
        expect(h.review(again)!.source.closedBy).not.toContainEqual({ by: "event", event: "pull-request", key: KEY });
      } finally {
        await h.dispose();
      }
    }, 60_000);

    it("leaves the review alone on another pull request's close", async () => {
      const h = host({ script: ["commits-pushes"], remote: true });
      try {
        const held = h.review(await reviewOn42(h))!;
        expect((await h.act("release", { event: "pull-request", key: "github.com/acme/widgets/43" })).output).toBe("none");
        const still = await h.row();
        expect(h.review(still)!.id).toBe(held.id);
        expect(still.status).toBe("in_progress");
      } finally {
        await h.dispose();
      }
    }, 60_000);
  });

  // FIX-3022. The task's pull request merged on GitHub while its review waited, with nothing delivered to the stop.
  it("closes the review with no accept when the task's recorded pull request merges, with no answer", async () => {
    const h = host({ script: ["commits"], remote: true });
    const calls = ghCalls().length;
    try {
      // Recorded from the branch at the turn's end, but not found open when the review looks: the review names none.
      writeFileSync(listsLeft, "0");
      await h.start();
      const held = await h.until(h.waiting, "the review");
      // Not found open from the branch, so the review names it only as the task's recorded pull request.
      expect(h.review(held)!.source.closedBy).toContainEqual({ by: "event", event: "pull-request", key: KEY });
      expect(reviewDetail(await h.reviewData(held))?.pullRequests).toEqual([{ number: 42, url: PR_URL }]);
      // #42 merges with the run's commit at its head, and its close is delivered.
      writeFileSync(pr42Head, git(h.seen[0]!.cwd, "rev-parse", "HEAD"));
      writeFileSync(pr42, "merged");
      expect((await h.act("release", { event: "pull-request", key: KEY })).output).toBe("released");
      const done = await h.until((t) => t.status === "completed", "the review to settle on the merge", 20_000);
      // The task shows how its work landed: merged in #42, into the run's base.
      expect(done.output).toMatchObject({ review: null, landed: { kind: "pull-request", number: 42, url: PR_URL, base: "main", state: "merged" } });
      expect(h.review(done)).toBeUndefined();
      expect(await h.statuses()).toContain("Pull request #42 was merged, so the review is closed: the work landed there.");
      expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr create"))).toEqual([]);
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // The merged pull request's head is a commit pushed on GitHub (a suggestion, an edit in the browser) that the run's
  // checkout never fetched: GitHub says the head holds the run's commit, so the merge settles the review.
  it("settles the review when the task's pull request merged at a head the run's checkout never fetched", async () => {
    const h = host({ script: ["commits"], remote: true });
    try {
      writeFileSync(listsLeft, "0");
      await h.start();
      await h.until(h.waiting, "the review");
      writeFileSync(pr42Head, "e".repeat(40));
      writeFileSync(compareStatus, "behind");
      writeFileSync(pr42, "merged");
      expect((await h.act("release", { event: "pull-request", key: KEY })).output).toBe("released");
      const done = await h.until((t) => t.status === "completed", "the review to settle on the merge", 20_000);
      expect(done.output).toMatchObject({ review: null, landed: { kind: "pull-request", number: 42, state: "merged" } });
      expect(ghCalls().some((call) => call.includes(`compare/${"e".repeat(40)}...`))).toBe(true);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // Nothing is left to read the run's head from: the merge of the task's pull request settles it, as it did before
  // the run's head was checked.
  it("settles the review when the task's pull request merged after the run's checkout was removed", async () => {
    const h = host({ script: ["commits"], remote: true });
    try {
      writeFileSync(listsLeft, "0");
      await h.start();
      await h.until(h.waiting, "the review");
      writeFileSync(pr42Head, git(h.seen[0]!.cwd, "rev-parse", "HEAD~1"));
      rmSync(h.seen[0]!.cwd, { recursive: true, force: true });
      writeFileSync(pr42, "merged");
      expect((await h.act("release", { event: "pull-request", key: KEY })).output).toBe("released");
      const done = await h.until((t) => t.status === "completed", "the review to settle on the merge", 20_000);
      expect(done.output).toMatchObject({ review: null, landed: { kind: "pull-request", number: 42, state: "merged" } });
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // A recorded pull request closed unmerged is dropped from what ends the review: it doesn't spend the one
  // asking-again a stop ended for nothing gets, so the next such end still asks again rather than cancelling.
  it("asks again after the task's recorded pull request closed unmerged, and again after one more end that found nothing", async () => {
    const h = host({ script: ["commits"], remote: true });
    try {
      writeFileSync(listsLeft, "0");
      await h.start();
      const first = h.review(await h.until(h.waiting, "the review"))!;
      writeFileSync(pr42, "closed");
      expect((await h.act("release", { event: "pull-request", key: KEY })).output).toBe("released");
      const second = await h.until((t) => h.waiting(t) && h.review(t)!.id !== first.id, "the review asked without #42");
      expect(h.review(second)!.source.closedBy).not.toContainEqual({ by: "event", event: "pull-request", key: KEY });
      expect((await h.act("release", h.landedEvent(second))).output).toBe("released");
      const third = await h.until((t) => h.waiting(t) && h.review(t)!.id !== h.review(second)!.id, "the review asked once more");
      expect(third.status).toBe("in_progress");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // Merged before the card was asked (the run can merge its own pull request): never taken as the work landing.
  it("asks the review again, never closing it as landed, when the task's pull request had merged before it was asked", async () => {
    const h = host({ script: ["commits"], remote: true });
    try {
      writeFileSync(listsLeft, "0");
      writeFileSync(pr42, "merged");
      writeFileSync(pr42MergedAt, new Date(Date.now() - 60_000).toISOString());
      await h.start();
      const held = await h.until(h.waiting, "the review");
      writeFileSync(pr42Head, git(h.seen[0]!.cwd, "rev-parse", "HEAD"));
      const first = h.review(held)!;
      expect((await h.act("release", { event: "pull-request", key: KEY })).output).toBe("released");
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== first.id, "the review asked again");
      expect(again.status).toBe("in_progress");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("keeps the review open when the task's pull request merged without the run's latest commit", async () => {
    const h = host({ script: ["commits"], remote: true });
    try {
      writeFileSync(listsLeft, "0");
      await h.start();
      const first = h.review(await h.until(h.waiting, "the review"))!;
      // #42 merged at the commit before the run's: the run's commit is in no merge.
      writeFileSync(pr42Head, git(h.seen[0]!.cwd, "rev-parse", "HEAD~1"));
      writeFileSync(pr42, "merged");
      expect((await h.act("release", { event: "pull-request", key: KEY })).output).toBe("released");
      const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== first.id, "the review asked again");
      expect(again.status).toBe("in_progress");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("still offers the push onto the pull request when the run's tip has commits its head lacks", async () => {
    const h = host({ script: ["commits-pushes-commits"], remote: true });
    try {
      writeFileSync(headFrom, h.remote);
      await h.start();
      const asked = await h.until(h.waiting, "the review");
      const detail = reviewDetail((await h.stop(h.review(asked)!))?.data);
      expect(detail?.lands).toEqual(["pull-request"]);
      expect(detail?.openPullRequestTip).toBe("ahead");

      await h.answer({ verdict: "accepted", land: "pull-request" });
      await h.until((t) => t.status === "completed", "the push onto #42");
      const cwd = h.seen[0]!.cwd;
      const branch = git(cwd, "rev-parse", "--abbrev-ref", "HEAD");
      expect(git(h.remote, "rev-parse", `refs/heads/${branch}`)).toBe(git(cwd, "rev-parse", "HEAD"));
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("says the pull request has commits the run's branch lacks, and offers no blind push, when they diverged", async () => {
    const h = host({ script: ["commits-pushes-amends"], remote: true });
    try {
      writeFileSync(headFrom, h.remote);
      await h.start();
      const asked = await h.until(h.waiting, "the review");
      const hold = h.review(asked)!;
      const detail = reviewDetail((await h.stop(hold))?.data);
      expect(detail?.lands).toEqual([]);
      expect(detail?.openPullRequestTip).toBe("diverged");
      expect(hold.ask.prompt).toContain("has commits the run's branch doesn't");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("pushes nothing unasked onto the task's own pull request when it diverged: the person is asked, with no push", async () => {
    const h = host({ script: ["commits-pushes-amends"], remote: true });
    try {
      await acceptedOnto42(h);
      writeFileSync(headFrom, h.remote);
      await h.start();
      const asked = await h.until(h.waiting, "the review");
      const detail = reviewDetail((await h.stop(h.review(asked)!))?.data);
      expect(detail?.lands).toEqual([]);
      expect(detail?.openPullRequestTip).toBe("diverged");
      const cwd = h.seen[0]!.cwd;
      const branch = git(cwd, "rev-parse", "--abbrev-ref", "HEAD");
      expect(git(h.remote, "rev-parse", `refs/heads/${branch}`)).not.toBe(git(cwd, "rev-parse", "HEAD"));
      expect(await h.statuses()).not.toContainEqual(expect.stringContaining("Pushed"));
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("opens nothing when that pull request closed before the push, and asks the person with every way to land", async () => {
    const h = host({ script: ["commits"], remote: true });
    const calls = ghCalls().length;
    try {
      await acceptedOnto42(h);
      // Open when the review looks, closed when the landing does.
      writeFileSync(listsLeft, "1");
      await h.start();
      const asked = await h.until(h.waiting, "the review after the pull request closed");

      const hold = h.review(asked)!;
      expect(hold.ask.prompt).not.toContain("already open");
      expect(reviewDetail((await h.stop(hold))?.data)?.lands).toEqual(["pull-request", "merge"]);
      // Nothing pushed, and no pull request opened in its place without the person.
      const branch = git(h.seen[0]!.cwd, "rev-parse", "--abbrev-ref", "HEAD");
      expect(() => git(h.remote, "rev-parse", "--verify", "--quiet", `refs/heads/${branch}`)).toThrow();
      expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr create"))).toEqual([]);
      expect(h.seen).toHaveLength(1);
    } finally {
      await h.dispose();
    }
  }, 60_000);
});

// FIX-2782: the review card gave a person nothing to decide on. Its data carries what was asked, the run's own
// summary and the task's pull requests, so the card can show them without leaving it.
describe("a coding run's review carries what was asked, the run's summary and its pull requests", () => {
  const PR_URL = "https://github.com/acme/widgets/pull/41";
  const PATH = process.env.PATH;
  let settings: string;
  let calls: string;

  // `gh` is a stub on PATH: the branch has pull request #41, closed, so it is recorded but nothing is open to push to.
  beforeAll(() => {
    const bin = mkdtempSync(join(tmpdir(), "harness-manager-recorded-pr-gh-"));
    dirs.push(bin);
    settings = join(bin, "settings.json");
    calls = join(bin, "calls.log");
    writeFileSync(
      join(bin, "gh"),
      `#!/usr/bin/env node
const args = process.argv.slice(2);
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(calls)}, JSON.stringify(args) + "\\n");
const options = fs.existsSync(${JSON.stringify(settings)}) ? JSON.parse(fs.readFileSync(${JSON.stringify(settings)}, "utf8")) : {};
const listed = [{ number: 41, html_url: options.url ?? ${JSON.stringify(PR_URL)}, state: "closed", title: "Tidy the task list", created_at: new Date().toISOString(), head: { ref: "x" } }];
const path = args.find((a) => a.startsWith("repos/")) ?? "";
// Read on its own, #41's head is one commit behind the run's branch (gh runs in the run's checkout).
const head = () => require("node:child_process").execFileSync("git", ["rev-parse", "HEAD~1"], { encoding: "utf8" }).trim();
const branch = () => require("node:child_process").execFileSync("git", ["branch", "--show-current"], { encoding: "utf8" }).trim();
process.stdout.write(
  args[0] === "api" && args.some((arg) => /pulls\\?head=/.test(arg))
    ? JSON.stringify(listed)
    : args[0] === "api" && /pulls\\/41$/.test(path)
      ? JSON.stringify({ ...listed[0], html_url: args.includes("--hostname") ? listed[0].html_url : ${JSON.stringify(PR_URL)}, merged_at: null, head: { ref: options.branch ?? branch(), sha: head() } })
      : "[]",
);
`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    process.env.PATH = `${bin}${delimiter}${PATH ?? ""}`;
  });
  afterAll(() => {
    process.env.PATH = PATH;
  });

  afterEach(() => rmSync(settings, { force: true }));

  it.each(["https://evil.example/acme/widgets/pull/41", "https://github.com/other/repo/pull/41"])("does not trust a recorded URL to select an authenticated GitHub target: %s", async (url) => {
    writeFileSync(settings, JSON.stringify({ url }));
    const h = host({ script: ["commits"], remote: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const detail = reviewDetail(await h.reviewData(held));
      expect(detail?.pullRequest).toBeNull();
      expect(detail?.lands).toContain("pull-request");
      const asked = readFileSync(calls, "utf8").trim().split("\n").map((line) => JSON.parse(line) as string[]);
      expect(asked.some((args) => args.includes("evil.example") || args.some((arg) => arg.includes("repos/other/repo/")))).toBe(false);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("keeps opening a PR available when the recorded PR belongs to another branch", async () => {
    writeFileSync(settings, JSON.stringify({ branch: "an-earlier-task-branch" }));
    const h = host({ script: ["commits"], remote: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const detail = reviewDetail(await h.reviewData(held));
      expect(detail?.pullRequest).toBeNull();
      expect(detail?.lands).toContain("pull-request");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("puts the task's goal, the run's final message and the recorded pull request on the review's data and prompt", async () => {
    const h = host({ script: ["commits"], remote: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const detail = reviewDetail(await h.reviewData(held));
      expect(detail).toMatchObject({
        goal: "the feature",
        answer: "done",
        pullRequests: [{ number: 41, url: PR_URL }],
        files: [{ path: "change-1.txt", added: 1, removed: 0 }],
      });
      const prompt = h.review(held)!.ask.prompt;
      expect(prompt).toContain("Asked: the feature");
      expect(prompt).toContain("The run's summary: done");
      expect(prompt).toContain(`Pull request #41: ${PR_URL}`);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  it("says which pull request the work is already on, as GitHub has it now", async () => {
    // The card offered to open a pull request beside one the task already had: it needs that one's state.
    const h = host({ script: ["commits"], remote: true });
    try {
      await h.start();
      const held = await h.until(h.waiting, "the review");
      expect(reviewDetail(await h.reviewData(held))?.pullRequest).toEqual({ number: 41, url: PR_URL, state: "closed" });
      expect(reviewDetail(await h.reviewData(held))?.lands).not.toContain("pull-request");
    } finally {
      await h.dispose();
    }
  }, 60_000);
});

// Jake's report: a run switched to a branch it named, committed and pushed there, and opened #44 from it. The task's
// branch stayed at its base. The review linked #44 but still offered "Open pull request" and "Merge locally": a lookup
// of the task's branch found no pull request, and the recorded #44 was dropped for its head not being the task's branch.
describe("a run that opened its pull request from a branch it switched to is reviewed on that pull request", () => {
  const PR_URL = "https://github.com/acme/widgets/pull/44";
  const PATH = process.env.PATH;
  let ghLog: string;
  let remoteFile: string;
  // When written, what GitHub doesn't say: "unlisted" (`pr list` finds none) or "unrecorded" (the session records none).
  let hidden: string;
  // When written, #44 reads as merged.
  let merged44: string;
  const ghCalls = () => (existsSync(ghLog) ? readFileSync(ghLog, "utf8").trim().split("\n") : []);
  const git = (cwd: string, ...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" }).trim();

  // `gh` is a stub on PATH: #44 is open from the run's own-named branch only, its head the remote's copy of it.
  beforeAll(() => {
    const bin = mkdtempSync(join(tmpdir(), "harness-manager-own-branch-gh-"));
    dirs.push(bin);
    ghLog = join(bin, "calls.log");
    remoteFile = join(bin, "remote");
    hidden = join(bin, "hidden");
    merged44 = join(bin, "merged-44");
    writeFileSync(
      join(bin, "gh"),
      `#!/usr/bin/env node
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(ghLog)}, args.join(" ") + "\\n");
const own = ${JSON.stringify(OWN_BRANCH)};
const hidden = fs.existsSync(${JSON.stringify(hidden)}) ? fs.readFileSync(${JSON.stringify(hidden)}, "utf8") : "";
const sha = () => {
  try {
    return require("node:child_process").execFileSync("git", ["--git-dir", fs.readFileSync(${JSON.stringify(remoteFile)}, "utf8"), "rev-parse", "refs/heads/" + own], { encoding: "utf8" }).trim();
  } catch {
    return "0";
  }
};
const last = args[args.length - 1];
const head = decodeURIComponent(/head=[^&:]*:?([^&]+)/.exec(last)?.[1] ?? "");
const out =
  args[0] === "pr" && args[1] === "list"
    ? JSON.stringify(hidden !== "unlisted" && args[args.indexOf("--head") + 1] === own ? [{ number: 44, url: ${JSON.stringify(PR_URL)}, baseRefName: "main", isCrossRepository: false, headRefOid: sha() }] : [])
    : args[0] === "pr" && args[1] === "create"
      ? "https://github.com/acme/widgets/pull/45\\n"
      : args[0] === "api" && /pulls\\?/.test(last)
        ? JSON.stringify(hidden !== "unrecorded" && head === own ? [{
            number: 44, html_url: ${JSON.stringify(PR_URL)}, title: "Close the popup", state: "open", draft: false, merged: false,
            created_at: new Date().toISOString(),
            head: { ref: own, sha: sha(), repo: { full_name: "acme/widgets" } },
            base: { repo: { full_name: "acme/widgets" } },
          }] : [])
        : args[0] === "api" && /pulls\\/44$/.test(last)
          ? JSON.stringify(fs.existsSync(${JSON.stringify(merged44)})
              ? { number: 44, html_url: ${JSON.stringify(PR_URL)}, state: "closed", merged: true, merged_at: new Date().toISOString(), head: { ref: own, sha: sha() } }
              : { number: 44, html_url: ${JSON.stringify(PR_URL)}, state: "open", merged: false, merged_at: null, head: { ref: own, sha: sha() } })
          : "[]";
process.stdout.write(out);
`,
    );
    chmodSync(join(bin, "gh"), 0o755);
    process.env.PATH = `${bin}${delimiter}${PATH ?? ""}`;
  });
  afterAll(() => {
    process.env.PATH = PATH;
  });
  afterEach(() => {
    rmSync(hidden, { force: true });
    rmSync(merged44, { force: true });
  });

  // Each read finds it on its own: GitHub's list of pull requests open from the branch, and the session's record.
  it.each(["listed and recorded", "unlisted", "unrecorded"])("names that pull request as the work's, and offers neither a second one nor a local merge (%s)", async (mode) => {
    const h = host({ script: ["switches-commits-pushes"], remote: true });
    const calls = ghCalls().length;
    try {
      if (mode !== "listed and recorded") writeFileSync(hidden, mode);
      writeFileSync(remoteFile, h.remote);
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const cwd = h.seen[0]!.cwd;
      // The run's own branch: the task's branch still exists, at its base.
      expect(git(cwd, "branch", "--show-current")).toBe(OWN_BRANCH);
      const detail = reviewDetail(await h.reviewData(held));
      // The session's record holds #44, as the review's header links it.
      expect(detail?.pullRequests).toEqual([{ number: 44, url: PR_URL }]);
      expect(detail?.pullRequest).toMatchObject({ number: 44, url: PR_URL });
      expect(detail?.lands).not.toContain("pull-request");
      expect(detail?.lands).not.toContain("merge");
      if (mode !== "unlisted") expect(h.review(held)!.ask.prompt).toContain("The run's work is already on pull request #44");
      // The run opened #44 itself: nothing says this task didn't, beside the line saying the work is on it.
      expect((await h.statuses()).some((line) => line.includes("didn't open it"))).toBe(false);

      // The person accepts: nothing is pushed, no second pull request is opened.
      await h.answer({ verdict: "accepted" });
      await h.until((t) => t.status === "completed" || openHolds(t).some((hold) => hold.ask.kind === "external"), "the accept");
      expect(ghCalls().slice(calls).filter((call) => call.startsWith("pr create"))).toEqual([]);
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // FIX-3022: the switched branch's pull request merges while the review waits.
  it("closes the review with no accept when that pull request merges while it waits, found from the branch alone", async () => {
    const h = host({ script: ["switches-commits-pushes"], remote: true });
    try {
      writeFileSync(hidden, "unrecorded");
      writeFileSync(remoteFile, h.remote);
      await h.start();
      const held = await h.until(h.waiting, "the review");
      writeFileSync(merged44, "");
      const key = h.review(held)!.source.closedBy!.find((releaser) => releaser.event === "pull-request")!.key!;
      expect(key).toBe("github.com/acme/widgets/44");
      expect((await h.act("release", { event: "pull-request", key })).output).toBe("released");
      const done = await h.until((t) => t.status === "completed", "the review to settle on the merge", 20_000);
      expect(done.output).toMatchObject({ review: null, landed: { kind: "pull-request", number: 44, url: PR_URL, state: "merged" } });
      expect(await h.statuses()).toContain("Pull request #44 was merged, so the review is closed: the work landed there.");
    } finally {
      await h.dispose();
    }
  }, 60_000);

  // A commit made since its push is still no reason to offer a pull-request landing: that pushes the task's branch
  // and opens a second pull request beside #44. The person accepts, or asks for changes.
  it("offers no pull-request landing when the run committed again since it pushed to that pull request", async () => {
    const h = host({ script: ["switches-commits-pushes-commits"], remote: true });
    try {
      writeFileSync(remoteFile, h.remote);
      await h.start();
      const held = await h.until(h.waiting, "the review");
      const detail = reviewDetail(await h.reviewData(held));
      expect(detail?.openPullRequest).toEqual({ number: 44, url: PR_URL });
      expect(detail?.openPullRequestTip).toBe("ahead");
      expect(detail?.lands).toEqual([]);
      expect(h.review(held)!.ask.prompt).toContain("no second pull request is opened: ask for changes");
    } finally {
      await h.dispose();
    }
  }, 60_000);
});
