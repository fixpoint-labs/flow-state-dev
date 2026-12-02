/**
 * A run is done only when the project's checks pass (`commandCheck`), in
 * process: a real board, real fenced settlement, a real git checkout and real
 * check commands. Only the harness is a stub. The check, `node check.mjs`, is
 * red until a run writes "ok" into `state.txt`.
 */
import type { HarnessFeeds } from "@flow-state-dev/core/harness";
import { localRepoWorkspaceHost, type WorkspaceHost } from "@flow-state-dev/workspace";
import { afterAll, describe, expect, it } from "vitest";
import { heard } from "./heard";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { defineFlow, dispatcher, handler } from "@flow-state-dev/core";
import { harnessRunHandleSchema, harnessRunInputSchema } from "@flow-state-dev/core/harness";
import type { HarnessBlock } from "@flow-state-dev/core/harness";
import { createFlowState, filesystemStores, inMemoryStores, runAction } from "@flow-state-dev/engine";
import {
  defineTaskCollection,
  getOrCreateTaskCollection,
  resolveResourceCollection,
  type SuspensionHold,
  type Task,
} from "@flow-state-dev/orchestration/tasks";
import { cancelAndResume } from "@flow-state-dev/orchestration/internal";
import { taskBoard } from "@flow-state-dev/orchestration/task-board";
import { commandCheck, harnessDrainBudgetMs, harnessManager, harnessTaskInputSchema, resolveOwnership, runOwnerClaimOrder, runTopic, type CompletionRunContext, type ModeSpec } from "../src";
import { harnessTaskId } from "../src/workspace";
import { reviewDetail } from "../src/browser";
import { seedRepo } from "./fixtures";
import { cleanUpHosts } from "./claim-host";
import { releaseLock, tryAcquireLock } from "@flow-state-dev/workspace";

const BOARD_ID = "eng.feature.work";
const FLOW = "checks-host";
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
type Step = "commits" | "no-commit" | "commits-no-session" | "throws" | "breaks" | "fixes" | "stops-at-limit";

interface SeenStep {
  prompt: string;
  resume: string | null;
  request: string;
  cwd: string;
}

function stubHarness(script: Step[], seen: SeenStep[], afterStep?: (cwd: string) => void) {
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
        const session = resume ?? `sess_${n}`;
        if (step !== "commits-no-session") await feeds.onSession(session, ctx as never);
        if (step === "breaks" || step === "fixes" || step === "stops-at-limit") {
          writeFileSync(join(cwd, "state.txt"), step === "fixes" ? "ok\n" : "broken\n");
          execFileSync("git", ["add", "."], { cwd });
          execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", `Step ${n}`], { cwd });
        }
        if (step === "commits" || step === "commits-no-session") {
          writeFileSync(join(cwd, `change-${n}.txt`), `change ${n}\n`);
          execFileSync("git", ["add", "."], { cwd });
          execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", `Change ${n}`], { cwd });
        }
        afterStep?.(cwd);
        return {
          source: "stub/test",
          status: "completed" as const,
          sessionId: session,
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

function host(options: { script: Step[]; screenshots?: boolean; reviewChanges?: boolean; failSave?: boolean; failMergeOnce?: boolean; durable?: boolean; userDeadlineMs?: number; checks?: string[]; timeoutMs?: number; slowBase?: { delayMs: number; doneTimeoutMs: number }; afterStep?: (cwd: string) => void; onDone?: (run: CompletionRunContext) => void }) {
  const dir = mkdtempSync(join(tmpdir(), "harness-manager-review-"));
  dirs.push(dir);
  const sourceRepo = join(dir, "repo");
  mkdirSync(sourceRepo, { recursive: true });
  seedRepo(sourceRepo);
  // The project's check: red until a run writes "ok" into state.txt.
  writeFileSync(
    join(sourceRepo, "check.mjs"),
    `import { readFileSync } from "node:fs";\n` +
      `let s = ""; try { s = readFileSync("state.txt", "utf8"); } catch {}\n` +
      `if (s.trim() !== "ok") { console.error("CHECK-MARKER: state is " + JSON.stringify(s.trim())); process.exit(3); }\n` +
      `console.log("all good");\n`,
  );
  writeFileSync(join(sourceRepo, "hang.mjs"), "setInterval(() => {}, 1000);\n");
  // Leaves a mark beside the checkout, so a command that ran at all is seen
  // after the checkout is gone.
  writeFileSync(join(sourceRepo, "mark.mjs"), `import { writeFileSync } from "node:fs";\nwriteFileSync(process.cwd() + ".marked", "ran");\n`);
  // Green only while the run holds its checkout: the lock sits beside it.
  writeFileSync(
    join(sourceRepo, "lock.mjs"),
    `import { existsSync } from "node:fs";\n` +
      `if (!existsSync(process.cwd() + ".lock")) { console.error("the checkout is not held"); process.exit(4); }\n`,
  );
  // The project's screenshot command: one screen, drawn from state.txt.
  writeFileSync(
    join(sourceRepo, "shoot.mjs"),
    `import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";\n` +
      `writeFileSync(process.env.FSD_SCREENSHOTS_DIR + "/state.png", "PNG:" + (existsSync("state.txt") ? readFileSync("state.txt", "utf8").trim() : "none"));\n` +
      // Beside the directory it ran in, so a test can tell the capture ran.
      `appendFileSync(process.cwd() + ".shot", "ran\\n");\n`,
  );
  execFileSync("git", ["add", "."], { cwd: sourceRepo });
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", "commit", "-q", "-m", "checks"], { cwd: sourceRepo });
  const basePhase: ModeSpec = {
    name: PHASE,
    instructions: async (run) => `Work on ${run.issue}, attempt ${run.attempt}.${run.feedback === undefined ? "" : `\nWhy the last attempt stopped: ${run.feedback}`}`,
    doneWhen: {
      ...(options.slowBase !== undefined ? { timeoutMs: options.slowBase.doneTimeoutMs } : {}),
      check: async (run) => {
        options.onDone?.(run);
        if (options.slowBase !== undefined) await new Promise((resolve) => setTimeout(resolve, options.slowBase!.delayMs));
        return run.stopReport === "finished";
      },
    },
  };

  /** The checkout host, with a save that always fails (`failSave`) or a local merge that fails once (`failMergeOnce`). */
  const workspaceOf = (base: WorkspaceHost): WorkspaceHost => {
    let merges = 0;
    return {
      ...base,
      ...(options.failSave === true
        ? {
            // A place with kept files, so completing saves them, and the save fails.
            provision: async (attempt, request) => ({ ...(await base.provision(attempt, request)), filesDir: join(dir, "files") }),
            save: async () => {
              throw new Error("the disk is full");
            },
          }
        : {}),
      ...(options.failMergeOnce === true
        ? {
            landWays: async () => ["merge" as const],
            land: async (target, request) => {
              merges += 1;
              if (merges === 1) throw new Error("the merge conflicts");
              return base.land!(target, request);
            },
          }
        : {}),
    };
  };
  const ledger = defineTaskCollection({ id: BOARD_ID, scope: "org" as const, stateSchema: harnessTaskInputSchema });
  const seen: SeenStep[] = [];
  const manager = harnessManager({
    boardCollectionId: BOARD_ID,
    boardCollection: ledger,
    tenant: undefined,
    mode: commandCheck(basePhase, {
      commands: options.checks ?? ["node check.mjs"],
      timeoutMs: options.timeoutMs ?? 20_000,
      ...(options.screenshots === true ? { screenshots: { commands: [{ command: "node shoot.mjs", paths: ["state.txt"] }], timeoutMs: 20_000 } } : {}),
    }),
    workspace: workspaceOf(localRepoWorkspaceHost({ root: join(dir, "checkouts"), repo: sourceRepo, baseRef: "main", provisionTimeoutMs: 10_000 })),
    ...(options.failMergeOnce === true ? { landAttempts: 1 } : {}),
    runTimeoutMs: 20_000,
    ownership: { pollMs: 25 },
    harness: stubHarness(options.script, seen, (cwd) => options.afterStep?.(cwd)),
    ...(options.reviewChanges === true ? { reviewChanges: true } : {}),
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
  const flow = defineFlow({
    kind: FLOW,
    actions: { seed: { block: seed }, drain: { block: board.drain }, cancel: { block: cancel } },
    internal: { actions: { ...heard } },
    task: { actions: { work: { block: manager } } },
  } as never)({ id: FLOW } as never);
  const state = createFlowState({
    flows: [flow],
    stores: { test: { primary: inMemoryStores(), ...(options.screenshots === true ? { blobs: filesystemStores({ rootDir: join(dir, "store") }) } : {}) } },
    defaultProfile: "test",
    dispatchDrainTimeoutMs: 60_000,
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
  /** Overwrite the stored row, as a delete and a same-id refile would leave it. */
  const replaceRow = async (change: (task: Task) => Task): Promise<void> => {
    const stores = (await runtime()).stores;
    const current = (await stores.resourceState.get("org", ORG_ID, `${BOARD_ID}/${TASK_ID}`))!;
    await stores.resourceState.set("org", ORG_ID, `${BOARD_ID}/${TASK_ID}`, change(current.state as Task) as never, "any");
  };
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
  /** The run record of this task's run, as the manager wrote it. */
  const runRow = async () => {
    const rt = await runtime();
    return (await rt.stores.resourceState.get("user", `${ALICE}:~org:${ORG_ID}`, `runs/${runTopic(BOARD_ID, ISSUE, PHASE)}`))?.state as any;
  };
  /** The engine's record of a review hold's stop, with the `data` a screen reads. */
  const suspension = async (hold: SuspensionHold) =>
    (await (await runtime()).stores.suspensions.get(hold.source.requestId, hold.source.suspensionId)) as { data?: any } | null;
  /** A kept file's bytes, as text, read from the store's blobs. */
  const blob = async (ref: string) => {
    const read = await (await runtime()).stores.blobs.read(ref.replace(/^fsd-blob:/, ""));
    return read === undefined ? undefined : Buffer.from(read.bytes).toString();
  };
  return { act, row, replaceRow, blob, until, review, waiting, answer, start, retry, seen, runRow, suspension, checkouts: join(dir, "checkouts"), store: join(dir, "store"), dispose: () => state.dispose() };
}

/** Every file under `root` whose name ends with `suffix`. */
function filesUnder(root: string, suffix: string): string[] {
  if (!existsSync(root)) return [];
  return (readdirSync(root, { recursive: true }) as string[]).filter((path) => path.endsWith(suffix));
}

/** Every checkout lock left under `root`. */
function lockFilesUnder(root: string): string[] {
  return filesUnder(root, ".lock");
}

describe("a run is done only when its checks pass", () => {
  it("refuses a run whose code fails a check, records why, and hands the output to the next attempt", async () => {
    const h = host({ script: ["breaks", "fixes"], reviewChanges: true });
    try {
      await h.start();
      await h.retry();
      const held = await h.until(h.waiting, "the second try's review");
      expect(held.attempts).toBe(2);
      expect(h.seen).toHaveLength(2);
      // The next attempt's brief names the command and carries the end of its output.
      expect(h.seen[1]!.prompt).toContain("`node check.mjs` exited 3");
      expect(h.seen[1]!.prompt).toContain("CHECK-MARKER");
      // The review shows the checks that passed.
      const hold = h.review(held)!;
      expect(hold.ask.prompt).toContain("Checks 1/1 passed.");
      expect((await h.suspension(hold))?.data?.checks).toEqual([
        expect.objectContaining({ command: "node check.mjs", exitCode: 0, timedOut: false, skipped: false }),
      ]);
      // The browser reader hands the review card the same checks, so the card can't drift from the stop.
      expect(reviewDetail((await h.suspension(hold))?.data)?.checks).toEqual([
        expect.objectContaining({ command: "node check.mjs", exitCode: 0, timedOut: false, skipped: false }),
      ]);
      const record = await h.runRow();
      expect(record.checks).toEqual([expect.objectContaining({ exitCode: 0 })]);
    } finally {
      await h.dispose();
    }
  }, 90_000);

  it("puts the screenshots a done run's capture took on its review, kept in the user's files", async () => {
    const h = host({ script: ["breaks", "fixes"], reviewChanges: true, screenshots: true });
    try {
      await h.start();
      await h.retry();
      const held = await h.until(h.waiting, "the second try's review");
      const shots = reviewDetail((await h.suspension(h.review(held)!))?.data)?.screenshots;
      expect(shots?.problem).toBeNull();
      expect(shots?.screens.map((screen) => [screen.name, screen.change])).toEqual([["state", "changed"]]);
      expect(await h.blob(shots!.screens[0]!.before!)).toBe("PNG:none");
      expect(await h.blob(shots!.screens[0]!.after!)).toBe("PNG:ok");
    } finally {
      await h.dispose();
    }
  }, 90_000);

  // FIX-3074: a kept image lives only while a review that can show it waits.
  describe("a review's screenshots are deleted once no waiting review can show them", () => {
    /** The kept images' references of the review the task waits on now. */
    const keptRefs = async (h: ReturnType<typeof host>, task: Task): Promise<string[]> => {
      const shots = reviewDetail((await h.suspension(h.review(task)!))?.data)?.screenshots;
      return (shots?.screens ?? []).flatMap((screen) => [screen.before, screen.after]).filter((ref): ref is string => ref !== null);
    };
    /** Wait until every one of `refs` reads as gone from the store. */
    const gone = async (h: ReturnType<typeof host>, refs: readonly string[]) => {
      const deadline = Date.now() + 10_000;
      while ((await Promise.all(refs.map(h.blob))).some((bytes) => bytes !== undefined)) {
        if (Date.now() > deadline) throw new Error(`kept images still stored: ${refs.join(", ")}`);
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
    };

    it("keeps them while the review waits, and deletes them once it is accepted", async () => {
      const h = host({ script: ["fixes"], reviewChanges: true, screenshots: true });
      try {
        await h.start();
        const refs = await keptRefs(h, await h.until(h.waiting, "the review"));
        expect(refs).toHaveLength(2);
        // Still waiting a while later: nothing deleted them under the card.
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(await Promise.all(refs.map(h.blob))).toEqual(["PNG:none", "PNG:ok"]);
        expect((await h.answer({ verdict: "accepted" })).status).toBe(202);
        await h.until((t) => t.status === "completed", "the accepted task to complete");
        await gone(h, refs);
      } finally {
        await h.dispose();
      }
    }, 90_000);

    it("deletes a round's images on Request changes, and keeps the next round's while it waits", async () => {
      const h = host({ script: ["fixes", "commits"], reviewChanges: true, screenshots: true });
      try {
        await h.start();
        const first = await h.until(h.waiting, "the first review");
        const firstRefs = await keptRefs(h, first);
        const firstStop = h.review(first)!.source.suspensionId;
        expect((await h.answer({ verdict: "revise", words: "One more change." })).status).toBe(202);
        const second = await h.until((t) => h.waiting(t) && h.review(t)!.source.suspensionId !== firstStop, "the second round's review");
        await gone(h, firstRefs);
        const secondRefs = await keptRefs(h, second);
        expect(secondRefs).toHaveLength(2);
        expect(secondRefs.some((ref) => firstRefs.includes(ref))).toBe(false);
        expect(await Promise.all(secondRefs.map(h.blob))).toEqual(["PNG:none", "PNG:ok"]);
      } finally {
        await h.dispose();
      }
    }, 90_000);

    it("deletes them when the task is cancelled while its review waits", async () => {
      const h = host({ script: ["fixes"], reviewChanges: true, screenshots: true });
      try {
        await h.start();
        const refs = await keptRefs(h, await h.until(h.waiting, "the review"));
        await h.act("cancel");
        await h.until((t) => t.status === "cancelled", "the cancel");
        await gone(h, refs);
      } finally {
        await h.dispose();
      }
    }, 90_000);

    it("keeps them when the review is asked again after a failed landing", async () => {
      // The one way out of an answer that still waits: the same card, asked again with the error.
      const h = host({ script: ["fixes"], reviewChanges: true, screenshots: true, failMergeOnce: true });
      try {
        await h.start();
        const first = await h.until(h.waiting, "the review");
        const refs = await keptRefs(h, first);
        expect((await h.answer({ verdict: "accepted", land: "merge" })).status).toBe(202);
        const again = await h.until((t) => h.waiting(t) && h.review(t)!.id !== h.review(first)!.id, "the review asked again");
        expect(reviewDetail((await h.suspension(h.review(again)!))?.data)?.landFailed).toMatchObject({ land: "merge" });
        expect(await keptRefs(h, again)).toEqual(refs);
        await new Promise((resolve) => setTimeout(resolve, 300));
        expect(await Promise.all(refs.map(h.blob))).toEqual(["PNG:none", "PNG:ok"]);
        // ...and the answer that ends it deletes them.
        expect((await h.answer({ verdict: "accepted", land: "merge" })).status).toBe(202);
        await h.until((t) => t.status === "completed", "the merge after the retry");
        await gone(h, refs);
      } finally {
        await h.dispose();
      }
    }, 90_000);

    it("deletes them when the review's deadline passes", async () => {
      const h = host({ script: ["fixes"], reviewChanges: true, screenshots: true, userDeadlineMs: 3_000 });
      try {
        await h.start();
        const refs = await keptRefs(h, await h.until(h.waiting, "the review"));
        expect(refs).toHaveLength(2);
        const done = await h.until((t) => t.status === "completed", "the deadline", 30_000);
        expect(done.output).toMatchObject({ review: "deadline" });
        await gone(h, refs);
      } finally {
        await h.dispose();
      }
    }, 90_000);

    it("deletes them when a done run fails before its review could be asked", async () => {
      // The capture kept them, then the run's kept files could not be saved: the try fails,
      // before anything recorded the images for a review, and no review will ever show them.
      const h = host({ script: ["fixes"], reviewChanges: true, screenshots: true, failSave: true });
      try {
        await h.start();
        const failed = await h.until((t) => (t.feedback ?? "").includes("could not be saved"), "the try to fail on its save");
        expect(h.review(failed)).toBeUndefined();
        expect(filesUnder(h.checkouts, ".shot").length).toBeGreaterThan(0);
        const deadline = Date.now() + 10_000;
        while (filesUnder(h.store, ".bin").length > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
        expect(filesUnder(h.store, ".bin")).toEqual([]);
      } finally {
        await h.dispose();
      }
    }, 90_000);

    it("deletes them at once when no review is asked", async () => {
      const h = host({ script: ["fixes"], screenshots: true });
      try {
        await h.start();
        await h.until((t) => t.status === "completed", "the run to complete");
        // The capture ran at the head, so it kept images...
        expect(filesUnder(h.checkouts, ".shot")).toHaveLength(1);
        // ...and none of them is left once the step that would have shown them ended.
        const deadline = Date.now() + 10_000;
        while (filesUnder(h.store, ".bin").length > 0 && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 50));
        expect(filesUnder(h.store, ".bin")).toEqual([]);
      } finally {
        await h.dispose();
      }
    }, 90_000);
  });

  it("keeps a red attempt's checks on the run record", async () => {
    const h = host({ script: ["breaks", "breaks"] });
    try {
      await h.start();
      await h.until((t) => t.status === "pending" && t.attempts === 1, "the first try back on the board");
      const record = await h.runRow();
      expect(record.checks).toEqual([expect.objectContaining({ command: "node check.mjs", exitCode: 3 })]);
      expect(record.checks[0].tail).toContain("CHECK-MARKER");
    } finally {
      await h.dispose();
    }
  }, 90_000);

  it("runs no command for a run its own check refused", async () => {
    const h = host({ script: ["stops-at-limit", "stops-at-limit"] });
    try {
      await h.start();
      await h.until((t) => t.status === "pending" && t.attempts === 1, "the first try back on the board");
      expect((await h.runRow()).checks).toBeNull();
    } finally {
      await h.dispose();
    }
  }, 90_000);

  it("stops a check past its budget, and the run is not done", async () => {
    const h = host({ script: ["fixes", "fixes"], checks: ["node hang.mjs", "node check.mjs"], timeoutMs: 1_000 });
    try {
      await h.start();
      await h.until((t) => t.status === "pending" && t.attempts === 1, "the first try back on the board");
      const record = await h.runRow();
      expect(record.checks).toEqual([
        expect.objectContaining({ command: "node hang.mjs", timedOut: true }),
        expect.objectContaining({ command: "node check.mjs", skipped: true }),
      ]);
    } finally {
      await h.dispose();
    }
  }, 90_000);

  it("holds the checkout while the commands run, and lets it go after", async () => {
    // A replacement attempt takes the checkout's lock before it provisions,
    // so commands that write to the tree must run under that lock.
    const h = host({ script: ["fixes"], checks: ["node lock.mjs"] });
    try {
      await h.start();
      const done = await h.until((t) => t.status === "completed", "the run to complete");
      expect(done.attempts).toBe(1);
      expect((await h.runRow()).checks).toEqual([expect.objectContaining({ command: "node lock.mjs", exitCode: 0 })]);
      expect(lockFilesUnder(h.checkouts)).toEqual([]);
    } finally {
      await h.dispose();
    }
  }, 90_000);

  it("starts no command once the check's time is up", async () => {
    // The phase's own check answers after the whole bound has passed. The
    // manager has failed the attempt and is about to let the checkout go, so
    // a command started now would write under a replacement attempt.
    const h = host({ script: ["fixes", "fixes"], checks: ["node mark.mjs"], timeoutMs: 300, slowBase: { delayMs: 1_500, doneTimeoutMs: 300 } });
    try {
      await h.start();
      const after = await h.until((t) => t.status === "pending" && typeof t.feedback === "string", "the first attempt to fail on time");
      expect(after.feedback).toMatch(/did not answer within/);
      // Long enough for the late check to have started its command, had it.
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      expect(filesUnder(h.checkouts, ".marked")).toEqual([]);
    } finally {
      await h.dispose();
    }
  }, 90_000);

  it("runs no command for an attempt cancelled while it waited for the checkout", async () => {
    // Something else holds the checkout when the agent stops, and the task is
    // cancelled during the wait. The lock alone can't tell the attempt is
    // gone, so the commands would run in a checkout no longer its own.
    let intruder: ReturnType<typeof tryAcquireLock>;
    let cancelled = false;
    const h = host({
      script: ["fixes"],
      checks: ["node mark.mjs"],
      afterStep: (cwd) => {
        const grab = (): void => {
          intruder = tryAcquireLock(`${cwd}.lock`, { waitMs: 0, pollMs: 5, staleAfterMs: 600_000 }, { owner: "someone-else" });
          if (intruder === undefined) {
            setTimeout(grab, 2);
            return;
          }
          setTimeout(async () => {
            await h.act("cancel");
            cancelled = true;
            setTimeout(() => releaseLock(intruder!), 500);
          }, 300);
        };
        setTimeout(grab, 0);
      },
    });
    try {
      await h.start();
      await h.until(() => cancelled, "the task to be cancelled");
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      expect(filesUnder(h.checkouts, ".marked")).toEqual([]);
    } finally {
      await h.dispose();
    }
  }, 90_000);

  it("runs no command for an attempt whose task was filed again while it waited", async () => {
    // The task is deleted and filed again under the same id during the wait.
    // The replacement is in progress on attempt 1, turn 1 as well; only its
    // incarnation tells it from the task this attempt was working.
    let intruder: ReturnType<typeof tryAcquireLock>;
    let replaced = false;
    const h = host({
      script: ["fixes"],
      checks: ["node mark.mjs"],
      afterStep: (cwd) => {
        const grab = (): void => {
          intruder = tryAcquireLock(`${cwd}.lock`, { waitMs: 0, pollMs: 5, staleAfterMs: 600_000 }, { owner: "someone-else" });
          if (intruder === undefined) {
            setTimeout(grab, 2);
            return;
          }
          setTimeout(async () => {
            await h.replaceRow((task) => ({ ...task, incarnationId: "the-replacement" }));
            replaced = true;
            setTimeout(() => releaseLock(intruder!), 500);
          }, 300);
        };
        setTimeout(grab, 0);
      },
    });
    try {
      await h.start();
      await h.until(() => replaced, "the task to be filed again");
      expect((await h.row()).incarnationId).toBe("the-replacement");
      await new Promise((resolve) => setTimeout(resolve, 2_500));
      expect(filesUnder(h.checkouts, ".marked")).toEqual([]);
    } finally {
      await h.dispose();
    }
  }, 90_000);

  it("completes a run whose checks pass", async () => {
    const h = host({ script: ["fixes"] });
    try {
      await h.start();
      const done = await h.until((t) => t.status === "completed", "the run to complete");
      expect(done.attempts).toBe(1);
      expect((await h.runRow()).checks).toEqual([expect.objectContaining({ exitCode: 0 })]);
    } finally {
      await h.dispose();
    }
  }, 90_000);

  it("hands the check the commit the run's branch was cut at, from the run's record", async () => {
    // A phase asking "did this run change anything?" compares against it.
    const seenBases: Array<string | null | undefined> = [];
    const h = host({ script: ["fixes"], onDone: (run) => seenBases.push(run.baseCommit) });
    try {
      await h.start();
      await h.until((t) => t.status === "completed", "the run to complete");
      const recorded = (await h.runRow()).baseCommit as string;
      expect(recorded).toMatch(/^[0-9a-f]{40}$/);
      expect(seenBases).toEqual([recorded]);
    } finally {
      await h.dispose();
    }
  }, 90_000);
});

describe("the time a check gets", () => {
  it("covers the mode's own check and the commands, and the shutdown budget reserves it", () => {
    const mode = commandCheck({ name: "p", instructions: () => "", doneWhen: { check: () => true } }, { commands: [], timeoutMs: 600_000 });
    expect(mode.doneWhen.timeoutMs).toBe(60_000 + 600_000);
    const base = { runTimeoutMs: 60_000, ownershipWaitMs: 1_000 };
    expect(harnessDrainBudgetMs({ ...base, doneTimeoutMs: mode.doneWhen.timeoutMs }) - harnessDrainBudgetMs(base)).toBe(Math.ceil((600_000 * 4) / 3));
  });

  it("keeps the checkout's lock from going stale while a long check holds it", () => {
    // The check holds the lock fresh for up to its bound, so a stale window
    // sized on the run alone would let a waiter take it mid-check.
    const { maxLockHeldMs, ownership } = resolveOwnership({ runTimeoutMs: 60_000, provisionTimeoutMs: 10_000, doneTimeoutMs: 1_800_000 });
    expect(maxLockHeldMs).toBeGreaterThanOrEqual(1_800_000);
    expect(ownership.staleAfterMs).toBeGreaterThan(1_800_000);
    expect(() =>
      resolveOwnership({ runTimeoutMs: 60_000, provisionTimeoutMs: 10_000, doneTimeoutMs: 1_800_000, ownership: { staleAfterMs: 600_000, waitMs: 700_000 } }),
    ).toThrow(/staleAfterMs/);
  });

  it("refuses a budget that isn't a positive whole number at construction", () => {
    expect(() => commandCheck({ name: "p", instructions: () => "", doneWhen: { check: () => true } }, { commands: [], timeoutMs: -1 })).toThrow(/timeoutMs/);
  });
});

describe("the checks in the run's brief", () => {
  const mode = { name: "p", instructions: () => "Fix the build.", doneWhen: { check: () => true } } satisfies ModeSpec;
  const run = { ctx: { tag: "the run's ctx" }, task: { goal: "Fix the build." }, answers: [] } as never;

  it("names every command that will decide done, in the prompt the run starts from", async () => {
    const prompt = await commandCheck(mode, { commands: ["pnpm typecheck", "node check.mjs"], timeoutMs: 20_000, inBrief: true }).instructions(run);
    expect(prompt.startsWith("Fix the build.")).toBe(true);
    const section = prompt.slice(prompt.indexOf("# The checks"));
    expect(section).toContain("- `pnpm typecheck`\n- `node check.mjs`");
    expect(section).toMatch(/decide whether the task is done/);
    expect(section).toMatch(/name each by its command, with its result/);
  });

  it("reads the list from the same resolver the check runs, handed the run's context", async () => {
    const seen: unknown[] = [];
    const prompt = await commandCheck(mode, {
      commands: (context) => {
        seen.push((context as { ctx: unknown }).ctx);
        return ["pnpm lint"];
      },
      timeoutMs: 20_000,
      inBrief: true,
    }).instructions(run);
    expect(prompt).toContain("- `pnpm lint`");
    expect(seen).toEqual([{ tag: "the run's ctx" }]);
  });

  it("leaves the prompt as the mode built it when the option is off, or no command will run", async () => {
    expect(await commandCheck(mode, { commands: ["pnpm lint"], timeoutMs: 20_000 }).instructions(run)).toBe("Fix the build.");
    expect(await commandCheck(mode, { commands: [], timeoutMs: 20_000, inBrief: true }).instructions(run)).toBe("Fix the build.");
  });
});
