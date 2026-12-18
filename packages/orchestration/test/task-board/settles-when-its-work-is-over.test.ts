/**
 * The claim gate settles a dispatched task once, when its work is over
 * (FIX-2077, rule 6): its request and that request's background work have
 * ended, and no filed work still holds it. A task that waits keeps its claim
 * with no lease (D1), so it is never run twice.
 *
 * The gate runs as a real action root under `runAction`, so the engine's
 * drains and its request-end seam are the real ones. A second action stands
 * in for a later request for the same task (a notice of a piece's ending):
 * it admits itself with `taskRequestAdmission`.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID, defineFlow, handler, sequencer } from "@flow-state-dev/core";
import type { ActionCore, BlockContext } from "@flow-state-dev/core/types";
import {
  continueRequest,
  createCheckpointDurabilityProvider,
  createFlowRegistry,
  runAction
} from "@flow-state-dev/engine";
import {
  abortRequest,
  createInMemoryStores
} from "@flow-state-dev/engine/host";
import { z } from "zod";
import {
  askMidway,
  currentWorkerClaim,
  noteTaskAnswer,
  taskRequestAdmission,
  taskWorkerInputSchema,
} from "../../src/task-board";
import { createTaskGate } from "../../src/task-board/task-entry";
import { parkedOn } from "../../src/task-board/task-request";
import { runningTaskOf, takeRunningSteers, type ShownSteer } from "../../src/skills/steer-context";
import { createUserQuestionTool } from "../../src/skills/task-tools-mixin";
import { runForTest } from "@flow-state-dev/testing";
import {
  filedWorkKeepsOpen,
  openHolds,
  type Task,
  type TaskCollectionRef,
  type TaskWriteOutcome,
} from "../../src/tasks";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import type { TaskChangeEvent } from "../../src/tasks/collection/change-event";
import { createFakeResourceCollection } from "../helpers";
// Not exported from the engine's entry: the stop of a parked turn, as its routes run it.
import { createParkedStopDeps, stopSuspendedRequest } from "../../../engine/src/durability/stop-suspended";

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type Behaviour = (ctx: BlockContext, ledger: TaskCollectionRef) => Promise<unknown>;

async function harness(
  options: {
    /** Run while the check asks whether filed work holds the task: after its read of the row, before the settle. */
    whileHoldsAreChecked?: (ledger: TaskCollectionRef) => Promise<void>;
    steerTurn?: boolean;
    /** What the gate's `complete` does after the store answers, with that answer. */
    afterComplete?: (outcome: TaskWriteOutcome) => Promise<void>;
    /** What the background step of the task's own work throws, if anything (FIX-2088). */
    workWriteFails?: () => string | undefined;
    /** What the background step of a later request throws, if anything (FIX-2088). */
    laterWriteFails?: () => string | undefined;
    /** Give requests the host's waits and `resumeWait`, as a durable host's do: a later request reads its own request's status through them (FIX-2898), and askUser stops a turn only where `resumeWait` is (FIX-3300). */
    hostWaits?: boolean;
    /** Run with no durability provider, as a host with `durable: false` or in-memory stores does: `ctx.suspend` is there but refuses. */
    notDurable?: boolean;
  } = {}
) {
  const store = createFakeResourceCollection();
  let clock = 1_000;
  const log: string[] = [];
  const events: TaskChangeEvent[] = [];
  const ledger = () =>
    createResourceBackedTaskCollection({
      collectionId: "settle-ledger",
      collection: store,
      now: () => clock,
      onChange: (event) => {
        events.push(event);
        log.push(`row:${event.kind}`);
      },
    });

  const parent = await ledger();
  await parent.createTask({ id: "t1", goal: "do it", assignee: "coder", input: {}, maxAttempts: 2 });
  const claimed = (await parent.claim("drain", { leaseDurationMs: 10_000 }))!;

  let behaviour: Behaviour = async () => "the answer";
  const worker = sequencer({ name: "settle-worker", inputSchema: taskWorkerInputSchema, durable: true })
    // Background work the task's own work starts: it outlives the entry's return.
    .sideChain(
      handler({
        name: "work-write",
        inputSchema: z.any(),
        execute: async () => {
          await sleep(30);
          const failure = options.workWriteFails?.();
          if (failure !== undefined) throw new Error(failure);
          log.push("wrote:work");
        },
      })
    )
    .step(
    handler({
      name: "settle-work",
      inputSchema: z.any(),
      outputSchema: z.unknown(),
      execute: async (_input, ctx) => behaviour(ctx as never, await ledger()),
    })
  );

  // The task session's steer entry (FIX-2086 D2), named when the flow declares one.
  const endRules = {
    filedWorkKeepsOpen: async (_ctx: BlockContext, task: Task, ref: TaskCollectionRef) => {
      await options.whileHoldsAreChecked?.(await ledger());
      return filedWorkKeepsOpen(ref, task.id);
    },
    ...(options.steerTurn === true ? { steerTurn: { entry: "steerTurn" } } : {}),
  };
  // The waits the gate writes, as it asks for them (a declined one included).
  const waits: Array<string | null> = [];
  const gate = createTaskGate({
    name: "settle-board",
    boardId: "settle-board",
    onError: "skip",
    collection: async () => {
      const ref = await ledger();
      const after = options.afterComplete;
      if (after === undefined) return ref;
      return new Proxy(ref, {
        get: (target, key, receiver) => {
          if (key === "complete") {
            return async (...args: Parameters<TaskCollectionRef["complete"]>) => {
              const outcome = await target.complete(...args);
              await after(outcome);
              return outcome;
            };
          }
          if (key === "parkTurn") {
            return async (...args: Parameters<NonNullable<TaskCollectionRef["parkTurn"]>>) => {
              waits.push(args[1]);
              return target.parkTurn!(...args);
            };
          }
          return Reflect.get(target, key, receiver);
        },
      });
    },
    endRules,
  });
  const entry = gate({ block: worker, durable: true } as unknown as ActionCore, "implement");

  // A later request for the same task: its turn answers, and that answer
  // counts as the task's result only when the entry says so.
  let laterTurn: Behaviour = async () => "a later answer";
  const later = (answerCounts: boolean) =>
    sequencer({ name: `later-${answerCounts}`, inputSchema: z.object({}) })
      .tap(
        taskRequestAdmission({
          name: `later-${answerCounts}`,
          answerCounts,
          find: async () => {
            const ref = await ledger();
            const row = ref.get("t1");
            return row === undefined ? undefined : { ref, row };
          },
          endRules,
        })
      )
      // Background work the later request starts before its turn, so a turn that throws still leaves it running.
      .sideChain(
        handler({
          name: "later-write",
          inputSchema: z.any(),
          execute: async () => {
            await sleep(10);
            const failure = options.laterWriteFails?.();
            if (failure !== undefined) throw new Error(failure);
          },
        })
      )
      .step(
        handler({
          name: `later-turn-${answerCounts}`,
          inputSchema: z.any(),
          outputSchema: z.unknown(),
          execute: async (_input, ctx) => laterTurn(ctx as never, await ledger()),
        })
      )
      .tap(noteTaskAnswer);

  // The turn a steer no request took is owed (D2): admitted for the task, its
  // message the steers it takes, its answer the task's result.
  let steerTurn: (steers: ShownSteer[], ctx: BlockContext, ledger: TaskCollectionRef) => Promise<unknown> = async (steers) =>
    `answered: ${steers.map((s) => s.message).join(", ")}`;
  const steerTurns: string[][] = [];
  // Whether the steer turn takes its steers: an entry that doesn't is the no-progress case.
  let steerTurnTakes = true;
  const steerEntry = sequencer({ name: "steer-turn", inputSchema: z.object({}) })
    .tap(
      taskRequestAdmission({
        name: "steer-turn",
        answerCounts: true,
        find: async () => {
          const ref = await ledger();
          const row = ref.get("t1");
          return row === undefined ? undefined : { ref, row };
        },
        endRules,
      })
    )
    .step(
      handler({
        name: "steer-turn-run",
        inputSchema: z.any(),
        outputSchema: z.unknown(),
        execute: async (_input, ctx) => {
          const running = await runningTaskOf(async () => ledger(), ctx as never);
          const steers =
            running === undefined || !steerTurnTakes ? [] : await takeRunningSteers(running, `turn:${ctx.request.identity.id}`, ctx.request.identity.id);
          steerTurns.push(steers.map((s) => s.message));
          return steerTurn(steers, ctx as never, await ledger());
        },
      })
    )
    .tap(noteTaskAnswer);

  const flow = defineFlow({
    kind: "settle-gate",
    actions: {
      implement: entry,
      notice: { inputSchema: z.object({}), block: later(true) },
      check: { inputSchema: z.object({}), block: later(false) },
      steerTurn: steerEntry,
    },
    request: {
      // Background work the flow's own end hook starts: the settle waits for it too.
      hooks: { requestFinished: [sequencer({ name: "finished" }).sideChain(
        handler({
          name: "finished-write",
          inputSchema: z.any(),
          execute: async () => {
            await sleep(30);
            log.push("wrote:on-finished");
          },
        })
      )] },
    },
  } as never)({ id: "settle-gate" });

  const stores = createInMemoryStores();
  const provider = createCheckpointDurabilityProvider({
    checkpoints: stores.checkpoints,
    suspensions: stores.suspensions,
    leases: stores.leases,
  });
  const runtimeConfig = {
    ...(options.notDurable === true ? {} : { durabilityProvider: provider }),
    ...(options.hostWaits === true
      ? {
          requestHost: {
            wakes: { maxDebtAgeMs: 60_000 },
            waits: { provider, deadlines: { defaultMs: 60_000, minMs: 1_000, maxMs: 3_600_000 } },
            // Present because the host's waits stand beside it; no test here resumes a wait gate.
            waitResume: async () => {
              throw new Error("no wait gate resumes in this harness");
            },
          },
        }
      : {}),
  };
  /** Run the task's entry on `claim`: the harness's first claim, or a reclaim's. */
  const run = (claim: Task = claimed) =>
    runAction({
      orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "implement",
      input: {
        boardId: "settle-board",
        assignee: "coder",
        taskId: "t1",
        attempt: claim.attempts,
        createdAt: claim.createdAt,
        incarnationId: claim.incarnationId,
        payload: { taskId: "t1", goal: "do it", attempts: claim.attempts, input: {} },
      },
      userId: "u1",
      sessionId: "s_task",
      stores,
      runtimeConfig,
    });
  const runLater = (actionName: "notice" | "check" | "steerTurn") =>
    runAction({
      orgId: DEFAULT_ORG_ID,
      flow,
      actionName,
      input: {},
      userId: "u1",
      sessionId: "s_task",
      stores,
      runtimeConfig,
    });
  const resume = async (requestId: string, data: unknown, action: "submit" | "approve" | "reject" = "submit") => {
    const [suspension] = await provider.listSuspended({ status: "pending" });
    const status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "submitted";
    await provider.suspend({ ...suspension!, status, resolvedAt: Date.now(), resumeData: data } as never);
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({
      requestId,
      stores,
      flowRegistry: registry,
      resumeContext: { suspensionId: suspension!.suspensionId, action, data },
      runtimeConfig,
    });
    return finished;
  };

  /** Stop the task's parked request, as the abort route or `ctx.session.stopRequest` stops it. */
  const stop = async (requestId: string) => {
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const deps = createParkedStopDeps({
      provider,
      stores,
      continueRequest: (options) => continueRequest({ ...options, stores, flowRegistry: registry, runtimeConfig } as never) as never,
    });
    const result = await stopSuspendedRequest(deps, (await stores.request.get(requestId))!);
    // The stopped turn continues and ends through its own lifecycle.
    for (let i = 0; i < 200 && (await stores.request.get(requestId))?.status === "suspended"; i += 1) await sleep(10);
    for (let i = 0; i < 200 && (await stores.request.get(requestId))?.finalizedAtMs == null; i += 1) await sleep(10);
    return result;
  };

  /** Continue a request as a host's restart does for one it finds `interrupted`. */
  const continueInterrupted = async (requestId: string) => {
    const registry = createFlowRegistry();
    registry.register(flow as never);
    const { finished } = await continueRequest({ requestId, stores, flowRegistry: registry, runtimeConfig } as never);
    return finished;
  };

  return {
    log,
    stop,
    continueInterrupted,
    requests: stores.request,
    waits,
    /** A steer written onto the stored row alone, as a host's upgrade step writes one: the row's wait is left as it was. */
    rawSteer: async (message: string) => {
      const [instance] = (await store.list()).filter((ref) => (ref.state as { id?: unknown }).id === "t1");
      const row = instance!.state as unknown as Task;
      await instance!.patchState({ steers: [...(row.steers ?? []), { id: `raw:${message}`, message, from: "user", at: clock }] } as never);
    },
    events,
    run,
    runLater,
    resume,
    row: async (): Promise<Task | undefined> => (await ledger()).get("t1"),
    ledger,
    advance: (ms: number) => {
      clock += ms;
    },
    reclaim: async () => (await ledger()).claim("drain", { leaseDurationMs: 10_000 }),
    setBehaviour: (next: Behaviour) => {
      behaviour = next;
    },
    setLaterTurn: (next: Behaviour) => {
      laterTurn = next;
    },
    setSteerTurnTakes: (takes: boolean) => {
      steerTurnTakes = takes;
    },
    setSteerTurn: (next: typeof steerTurn) => {
      steerTurn = next;
    },
    steerTurns,
  };
}

describe("the claim gate settles a task when its work is over", () => {
  it("settles after the entry's side chain and the side chain onFinished starts, once", async () => {
    const h = await harness();
    const before = h.log.length;

    await h.run();

    expect(h.log.slice(before)).toEqual(["row:run_linked", "wrote:work", "wrote:on-finished", "row:completed"]);
    expect(await h.row()).toMatchObject({ status: "done", output: "the answer", attempts: 1 });
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(1);
  });

  it("a task whose filed work is open stays running with no lease, and the next request for it settles it", async () => {
    const h = await harness();
    h.setBehaviour(async (ctx, ledger) => {
      await ledger.createTask({ id: "piece", goal: "a piece", assignee: "helper", filedByTask: currentWorkerClaim(ctx)!.taskId });
      return "first answer";
    });

    await h.run();

    expect(await h.row()).toMatchObject({ status: "waiting", holds: [{ ask: { kind: "children" } }], output: "first answer", attempts: 1 });
    expect((await h.row())?.leaseUntil).toBeUndefined();
    // Past the lease the claim committed to: the row is not handed out again.
    h.advance(60_000);
    const rival = await h.reclaim();
    expect(rival?.id).toBe("piece");
    expect(await h.row()).toMatchObject({ status: "waiting", attempts: 1 });

    // The piece ends; the request its ending wakes is the last one for the task.
    await (await h.ledger()).complete("piece", "piece done");
    h.setLaterTurn(async () => "second answer");
    await h.runLater("notice");

    expect(await h.row()).toMatchObject({ status: "done", output: "second answer", attempts: 1 });
    expect(parkedOn((await h.row())!)).toBeUndefined();
  });

  it("a steer written onto a task waiting on its filed work gets its turn once that work ends", async () => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (ctx, ledger) => {
      await ledger.createTask({ id: "piece", goal: "a piece", assignee: "helper", filedByTask: currentWorkerClaim(ctx)!.taskId });
      return "first answer";
    });
    await h.run();
    expect(await h.row()).toMatchObject({ status: "waiting", holds: [{ ask: { kind: "children" } }] });

    await h.rawSteer("Use the v2 API.");
    expect((await h.reclaim())?.id).toBe("piece");
    await (await h.ledger()).complete("piece", "piece done");
    await h.runLater("notice");

    // The request the piece's end wakes takes no steer: it owes the turn.
    expect(await h.row()).toMatchObject({ status: "queued", turnOwed: true, attempts: 1 });
    await h.runLater("steerTurn");
    expect(h.steerTurns).toEqual([["Use the v2 API."]]);
    expect(await h.row()).toMatchObject({ status: "done", output: "answered: Use the v2 API." });
  });

  it("a request whose own filed work ended before it did settles at its end", async () => {
    const h = await harness();
    h.setBehaviour(async (ctx, ledger) => {
      await ledger.createTask({ id: "piece", goal: "a piece", filedByTask: currentWorkerClaim(ctx)!.taskId });
      await ledger.cancel("piece", "not needed");
      return "answer";
    });

    await h.run();

    expect(await h.row()).toMatchObject({ status: "done", output: "answer" });
  });

  it("a resume keeps the attempt's start on its run link", async () => {
    // The gate links the run again on a resume: the same attempt, started when it was.
    const h = await harness();
    h.setBehaviour(async (ctx) => ({ resumedWith: await ctx.suspend!({ reason: "user_input", message: "waiting" }) }));
    const first = await h.run();
    const startedAt = (await h.row())!.run!.startedAt;
    expect(startedAt).toEqual(expect.any(Number));
    h.advance(60_000);

    await h.resume(first.requestId!, { ok: true });

    expect((await h.row())!.run!.startedAt).toBe(startedAt);
  });

  it.each(["notice", "check"] as const)(
    "a %s request while the task's own request is stopped settles nothing: the task waits on that stop, and the resume settles it",
    async (later) => {
      const h = await harness();
      h.setBehaviour(async (ctx) => {
        const resolution = await ctx.suspend!({ reason: "user_input", message: "which one?" });
        return { resumedWith: resolution };
      });
      const first = await h.run();
      // The stop for a person is mirrored on the row as its suspension hold (FIX-2133).
      expect(await h.row()).toMatchObject({ status: "waiting", holds: [{ source: { kind: "suspension" } }] });

      // A piece of the task ends (or a check runs) while its own turn waits on the person.
      h.setLaterTurn(async () => "an answer while it waits");
      await h.runLater(later);

      // The later request keeps the mirror: the task's own run is still parked on it.
      expect(await h.row()).toMatchObject({ status: "waiting", attempts: 1, holds: [{ source: { kind: "suspension" } }] });
      expect((await h.row())?.leaseUntil).toBeUndefined();

      const resumed = await h.resume(first.requestId!, { ok: true });
      expect(resumed.error).toBeUndefined();
      expect(await h.row()).toMatchObject({ status: "done", attempts: 1, output: { resumedWith: { ok: true } } });
    }
  );

  it("a parked request stopped while it waits for a user cancels its task on that attempt (FIX-2129): never left waiting, never asked again", async () => {
    const h = await harness();
    h.setBehaviour(async (ctx) => ctx.suspend!({ reason: "user_input", message: "which one?" }));
    const first = await h.run();
    expect(await h.row()).toMatchObject({ status: "waiting", holds: [{ ask: { kind: "input", prompt: "which one?" } }] });

    expect(await h.stop(first.requestId!)).toBe("stopped");

    const row = await h.row();
    // A retry would ask the user the same thing again (rule 12): the stop cancels the task instead.
    expect(row).toMatchObject({ status: "cancelled", attempts: 1 });
    expect(parkedOn((row)!)).toBeUndefined();
  });

  it.each([
    ["user_input", true],
    ["user_approval", true],
    ["external_event", false],
  ] as const)("a %s stop keeps its claim with no lease, and the resume settles it on attempt 1", async (reason, forPerson) => {
    const h = await harness();
    h.setBehaviour(async (ctx) => {
      const resolution = await ctx.suspend!({ reason, message: "waiting" });
      return { resumedWith: resolution };
    });

    const first = await h.run();

    expect(await h.row()).toMatchObject({ status: "waiting", attempts: 1 });
    // Only a stop for a person is mirrored on the row (FIX-2133).
    expect((await h.row())?.holds?.map((hold) => hold.source.kind)).toEqual(forPerson ? ["suspension"] : ["board"]);
    expect((await h.row())?.leaseUntil).toBeUndefined();
    h.advance(60_000);
    expect(await h.reclaim()).toBeNull();

    const resumed = await h.resume(first.requestId!, { ok: true });

    expect(resumed.error).toBeUndefined();
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1 });
    expect(parkedOn((await h.row())!)).toBeUndefined();
    // The resume's admission closed the mirror.
    expect((await h.row())?.holds).toBeUndefined();
  });
});

describe("a task held on its questions midway (FIX-2133)", () => {
  it("a turn that asks ends unsettled, with no lease; the last answer owes one more turn on its attempt, which settles it", async () => {
    const h = await harness();
    const asked: unknown[] = [];
    h.setBehaviour(async (ctx, ledger) => {
      asked.push(await askMidway(ctx, ledger, [{ prompt: "Which date column?" }]));
      return "a partial answer";
    });
    await h.run();
    expect(asked).toEqual([{ ok: true, questions: [expect.any(String)] }]);
    const held = (await h.row())!;
    expect(held).toMatchObject({ status: "waiting", attempts: 1, turn: 1 });
    expect(held.leaseUntil).toBeUndefined();
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(0);
    // Past the lease: nothing takes it back while the question is open.
    h.advance(60_000);
    expect(await h.reclaim()).toBeNull();

    const hold = openHolds(held)[0]!.id;
    await (await h.ledger()).answer!("t1", { questionId: hold, message: "signup_date", from: "user", by: "u1" });
    h.setBehaviour(async () => "the whole answer");
    const turn = (await h.reclaim())!;
    expect(turn).toMatchObject({ attempts: 1, turn: 2 });
    await h.run(turn);
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1, output: "the whole answer" });
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(1);
  });

  it("a question answered before the asking request ends still owes the next turn: the asking request settles nothing", async () => {
    const h = await harness();
    h.setBehaviour(async (ctx, ledger) => {
      const asked = await askMidway(ctx, ledger, [{ prompt: "Which date column?" }]);
      if (asked.ok) await ledger.answer!("t1", { questionId: asked.questions[0]!, message: "signup_date", from: "user", by: "u1" });
      return "a partial answer";
    });
    await h.run();
    const row = (await h.row())!;
    expect(row).toMatchObject({ status: "queued", attempts: 1, turn: 1, turnOwed: true });
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(0);

    h.setBehaviour(async () => "the whole answer");
    const turn = (await h.reclaim())!;
    expect(turn).toMatchObject({ attempts: 1, turn: 2 });
    await h.run(turn);
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1, output: "the whole answer" });
  });

  it("a turn that asked and was answered before it stopped for the user opens no stop on the row: the owed turn stays claimable", async () => {
    const h = await harness();
    h.setBehaviour(async (ctx, ledger) => {
      const asked = await askMidway(ctx, ledger, [{ prompt: "Which date column?" }]);
      if (asked.ok) await ledger.answer!("t1", { questionId: asked.questions[0]!, message: "signup_date", from: "user", by: "u1" });
      // The same turn now stops for the user: one wait per turn, though its question is answered.
      return ctx.suspendForUser({ kind: "approval", prompt: "Ship it now?" });
    });
    const first = await h.run();
    const row = (await h.row())!;
    expect(openHolds(row)).toEqual([]);
    expect(row).toMatchObject({ status: "queued", attempts: 1, turn: 1, turnOwed: true });
    expect(parkedOn((row)!)).toBeUndefined();
    // The asking turn's own resume (its stop answered anyway, this harness having no cancel) takes neither the
    // owed turn nor a lease, and settles nothing.
    await h.resume(first.requestId!, { ok: true });
    expect(await h.row()).toMatchObject({ status: "queued", attempts: 1, turn: 1, turnOwed: true });
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(0);
    expect(await h.reclaim()).toMatchObject({ attempts: 1, turn: 2 });
  });

  it("a durable turn replayed after a stop asks once: the replay gets the first ask back, not the questions twice", async () => {
    const h = await harness();
    // The request store's memo, as a durable host's `runOnce` keeps it across a resume's replay.
    const memo = new Map<string, unknown>();
    const runOnce = async <T,>(key: string, fn: () => Promise<T>): Promise<T> => {
      if (!memo.has(key)) memo.set(key, await fn());
      return memo.get(key) as T;
    };
    const asked: unknown[] = [];
    h.setBehaviour(async (ctx, ledger) => {
      const durable = Object.assign(Object.create(ctx), { runOnce });
      // The first execution, then the replay of the code before its stop.
      asked.push(await askMidway(durable, ledger, [{ prompt: "Which date column?" }]));
      asked.push(await askMidway(durable, ledger, [{ prompt: "Which date column?" }]));
      return "a partial answer";
    });
    await h.run();
    expect(openHolds((await h.row())!)).toHaveLength(1);
    expect(asked[1]).toEqual(asked[0]);
  });

  it("one wait per turn: the stop arm refuses to mirror a stop for a person on a row its own questions hold", async () => {
    // The cancel of the refused stop needs the host's resume, which this harness
    // has none of: the goal proves it on a real host (FIX-2133, leg e).
    const h = await harness();
    h.setBehaviour(async (ctx, ledger) => {
      await askMidway(ctx, ledger, [{ prompt: "Which date column?" }]);
      return ctx.suspendForUser({ kind: "approval", prompt: "Ship it now?" });
    });
    await h.run();
    const row = (await h.row())!;
    // The row holds its question alone: no mirror, no wait recorded, not settled.
    expect(openHolds(row).map((hold) => hold.source.kind)).toEqual(["task"]);
    expect(row).toMatchObject({ status: "waiting", attempts: 1 });
    expect(parkedOn((row)!)).toBeUndefined();
  });
});

describe("a steer no request took gives the task one more turn before it settles (FIX-2086 D2)", () => {
  const steer = async (ledger: TaskCollectionRef, message: string) => ledger.steer!("t1", { message, from: "filer" });

  it("a steer after the last model call holds the task open with no lease, and its turn settles it once", async () => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (_ctx, ledger) => {
      // The last model call is over; the redirect lands before the request ends.
      await steer(ledger, "Use the North America numbers");
      return "first answer";
    });

    await h.run();

    expect(await h.row()).toMatchObject({ status: "queued", turnOwed: true, output: "first answer", attempts: 1 });
    expect((await h.row())?.leaseUntil).toBeUndefined();
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(0);

    // The owed turn (the wake's, or its fast-path start) runs with the steer as its message.
    await h.runLater("steerTurn");

    expect(h.steerTurns).toEqual([["Use the North America numbers"]]);
    expect(await h.row()).toMatchObject({ status: "done", output: "answered: Use the North America numbers", attempts: 1 });
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(1);
  });

  it("with no wake to start it, the claim takes the owed steer turn on its same attempt, and whichever claims first wins (FIX-2133 D3)", async () => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (_ctx, ledger) => {
      await steer(ledger, "Use the North America numbers");
      return "first answer";
    });
    await h.run();
    expect(await h.row()).toMatchObject({ status: "queued", turnOwed: true, attempts: 1, turn: 1 });

    // The board's claim is the backstop: the same attempt, uncharged, a new turn, the mark cleared.
    h.setBehaviour(async () => "second answer");
    const claimed = await h.reclaim();
    expect(claimed).toMatchObject({ id: "t1", attempts: 1, turn: 2 });
    expect(parkedOn((claimed)!)).toBeUndefined();
    // The steer turn's start, arriving after, finds the turn taken: admitted for nothing, it takes no steer.
    await h.runLater("steerTurn");
    expect(h.steerTurns).toEqual([[]]);
    expect(await h.row()).toMatchObject({ status: "running", attempts: 1, turn: 2 });

    await h.run(claimed!);
    expect(await h.row()).toMatchObject({ status: "done", output: "second answer", attempts: 1 });
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(1);
  });

  it("a steer the request took before its end settles at that end, with no extra turn", async () => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (ctx, ledger) => {
      await steer(ledger, "Skip the archive");
      const running = await runningTaskOf(async () => ledger, ctx);
      await takeRunningSteers(running!, `step:${ctx.request.identity.id}`, ctx.request.identity.id);
      return "took it";
    });

    await h.run();

    expect(await h.row()).toMatchObject({ status: "done", output: "took it", attempts: 1 });
  });

  it.each([
    ["reports no checkpoint", undefined, "checkpoint 1"],
    ["reports its own checkpoint", "checkpoint 2", "checkpoint 2"],
  ] as const)("after a checkpoint, a steer turn that %s settles on the latest checkpoint", async (_label, turnCheckpoint, output) => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (ctx, ledger) => {
      await ledger.reportProgress!("t1", { output: "checkpoint 1" }, { claim: currentWorkerClaim(ctx)! });
      await steer(ledger, "Add the totals");
      return "the answer";
    });
    h.setSteerTurn(async (_steers, ctx, ledger) => {
      if (turnCheckpoint !== undefined) {
        await ledger.reportProgress!("t1", { output: turnCheckpoint }, { claim: currentWorkerClaim(ctx)! });
      }
      return "the steer turn's answer";
    });

    await h.run();
    await h.runLater("steerTurn");

    expect(await h.row()).toMatchObject({ status: "done", output, attempts: 1 });
  });

  it("a second steer during the owed turn gets one more, and the task settles after it", async () => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (_ctx, ledger) => {
      await steer(ledger, "first");
      return "a";
    });
    h.setSteerTurn(async (steers, _ctx, ledger) => {
      if (steers[0]?.message === "first") await steer(ledger, "second");
      return `turn for ${steers.map((s) => s.message).join(",")}`;
    });

    await h.run();
    await h.runLater("steerTurn");
    expect(await h.row()).toMatchObject({ status: "queued", turnOwed: true });
    await h.runLater("steerTurn");

    expect(h.steerTurns).toEqual([["first"], ["second"]]);
    expect(await h.row()).toMatchObject({ status: "done", output: "turn for second", attempts: 1 });
  });

  it("a steer that lands after the check read the row, before the settle, still gets its turn", async () => {
    // The steer arrives while the gate asks whether filed work holds the
    // task: after its own read of the row, before the complete. The complete
    // itself declines.
    let steered = false;
    const h = await harness({
      steerTurn: true,
      whileHoldsAreChecked: async (ledger) => {
        if (!steered) {
          steered = true;
          await steer(ledger, "late redirect");
        }
      },
    });
    h.setBehaviour(async () => "first answer");

    await h.run();

    expect(await h.row()).toMatchObject({ status: "queued", turnOwed: true, attempts: 1 });
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(0);
    await h.runLater("steerTurn");

    expect(h.steerTurns).toEqual([["late redirect"]]);
    expect(await h.row()).toMatchObject({ status: "done", output: "answered: late redirect", attempts: 1 });
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(1);
  });

  it("a complete that declines for a steer owes no turn once another attempt has the row: the steer is that attempt's", async () => {
    // Between the decline and the check that runs again, the lease lapses, the
    // row is claimed again, and a steer lands for the new attempt.
    let raced = false;
    let h: Awaited<ReturnType<typeof harness>>;
    h = await harness({
      steerTurn: true,
      afterComplete: async (outcome) => {
        if (raced || outcome.outcome !== "declined" || outcome.reason !== "untaken-steers") return;
        raced = true;
        h.advance(10_000);
        expect((await h.reclaim())?.attempts).toBe(2);
        await steer(await h.ledger(), "for the second attempt");
      },
      whileHoldsAreChecked: async (ledger) => {
        // After the check's read, before the complete: the complete declines.
        if ((await ledger.get("t1"))?.steers === undefined) await steer(ledger, "late redirect");
      },
    });
    h.setBehaviour(async () => "first answer");

    await h.run();

    expect(raced).toBe(true);
    // The first attempt owes no turn: it never asks to wait on the steer.
    expect(h.waits).not.toContain("steer");
    expect(await h.row()).toMatchObject({ status: "running", attempts: 2 });
    expect(parkedOn((await h.row())!)).toBeUndefined();
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(0);
  });

  it("a steer turn that stops for a person settles the task when that stop's own resume ends, and closes its mirror", async () => {
    const h = await harness({ steerTurn: true });
    // The task's own turn asks which region; the user's answer owes it one more turn.
    h.setBehaviour(async (ctx, ledger) => askMidway(ctx, ledger, [{ prompt: "Which region?" }]));
    await h.run();
    const question = openHolds((await h.row())!)[0]!.id;
    await (await h.ledger()).answer!("t1", { questionId: question, message: "EU", from: "user", by: "u1" });
    // That owed turn asks the user to review its work before it finishes, as a thread does.
    h.setSteerTurn(async (_steers, ctx) => {
      const resolution = await ctx.suspend!({ reason: "user_input", message: "review the EU draft" });
      return { reviewed: resolution };
    });
    const turn = await h.runLater("steerTurn");
    expect(await h.row()).toMatchObject({ status: "waiting" });
    expect(openHolds((await h.row())!).map((open) => open.source)).toEqual([expect.objectContaining({ kind: "suspension", requestId: turn.requestId })]);

    const resumed = await h.resume(turn.requestId!, { verdict: "accepted" });

    expect(resumed.error).toBeUndefined();
    // Its own resume: the task was waiting on this request, so the request's end settles it.
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1 });
    expect(openHolds((await h.row())!)).toEqual([]);
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(1);
  });

  it("a steer turn that takes none of its steers settles the task instead of owing another turn", async () => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (_ctx, ledger) => {
      await steer(ledger, "never read");
      return "first answer";
    });
    // An entry that is admitted but never takes: each turn would owe the next.
    h.setSteerTurnTakes(false);

    await h.run();
    await h.runLater("steerTurn");

    expect(h.steerTurns).toEqual([[]]);
    const row = await h.row();
    expect(row).toMatchObject({ status: "done", attempts: 1 });
    expect(row?.steers).toEqual([expect.objectContaining({ message: "never read" })]);
    expect(row?.steers?.[0]?.takenBy).toBeUndefined();
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(1);
  });

  it("a flow that declares no steer entry settles as before", async () => {
    const h = await harness();
    h.setBehaviour(async (_ctx, ledger) => {
      await steer(ledger, "too late");
      return "first answer";
    });

    await h.run();

    expect(await h.row()).toMatchObject({ status: "done", output: "first answer" });
  });
});

/**
 * A task's background work that errors fails its attempt (FIX-2088), exactly
 * as if its request had thrown: it retries while attempts are left, otherwise
 * it fails, with the step named. The request itself stays completed (D2).
 */
describe("a task's background error fails its attempt", () => {
  it("a background step of the task's own work that throws fails the attempt, and the retry's result is the output", async () => {
    let fails: string | undefined = "capture timed out";
    const h = await harness({ workWriteFails: () => fails });

    const first = await h.run();

    expect(first.error).toBeUndefined();
    const retried = await h.row();
    expect(retried).toMatchObject({ status: "queued", attempts: 1 });
    expect(retried?.feedback).toContain('"work-write"');
    expect(retried?.feedback).toContain("capture timed out");
    // The attempt's answer is never recorded: the attempt failed.
    expect(retried?.output).toBeUndefined();

    fails = undefined;
    h.setBehaviour(async () => "the second answer");
    await h.run((await h.reclaim())!);

    expect(await h.row()).toMatchObject({ status: "done", attempts: 2, output: "the second answer" });
  });

  it("a background step that always throws fails the task after its last attempt, with the step named", async () => {
    const h = await harness({ workWriteFails: () => "capture timed out" });

    await h.run();
    await h.run((await h.reclaim())!);

    const row = await h.row();
    expect(row).toMatchObject({ status: "failed", attempts: 2 });
    expect(row?.error).toContain('"work-write"');
    expect(row?.error).toContain("capture timed out");
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(0);
  });

  /** The task's work files a piece and answers; the piece then ends, so the notice of its ending is the request that checks it. */
  async function waitingOnAPiece(h: Awaited<ReturnType<typeof harness>>) {
    h.setBehaviour(async (ctx, ledger) => {
      await ledger.createTask({ id: "piece", goal: "a piece", assignee: "helper", filedByTask: currentWorkerClaim(ctx)!.taskId });
      return "first answer";
    });
    await h.run();
    expect(await h.row()).toMatchObject({ status: "waiting", holds: [{ ask: { kind: "children" } }] });
    expect((await h.reclaim())?.id).toBe("piece");
    await (await h.ledger()).complete("piece", "piece done");
  }

  it("a background step of a later request admitted for the task that throws fails the attempt", async () => {
    const h = await harness({ laterWriteFails: () => "the notice's write failed" });
    await waitingOnAPiece(h);

    await h.runLater("notice");

    const row = await h.row();
    expect(row).toMatchObject({ status: "queued", attempts: 1 });
    expect(row?.feedback).toContain('"later-write"');
  });

  it("when the request also threw, the request's own error is the one recorded", async () => {
    // A later request: no gate rescue fails the attempt in-band, so the check
    // at its end is the one that records which error failed it.
    const h = await harness({ laterWriteFails: () => "the notice's write failed" });
    await waitingOnAPiece(h);

    h.setLaterTurn(async () => {
      throw new Error("the notice broke");
    });
    await h.runLater("notice");

    const row = await h.row();
    expect(row).toMatchObject({ status: "queued", attempts: 1 });
    expect(row?.feedback).toContain("the notice broke");
    expect(row?.feedback).not.toContain("the notice's write failed");
  });
});

/**
 * A task turn's model asks the user one way, `askUser` (FIX-2131, FIX-3300): its questions hold the
 * task; an approval stops the turn in place on this durable host, its No applying `onReject`; a
 * review always stops. A turn asks once: a second call in the same turn is refused. The tool runs
 * inside the gate's real request, so its claim is the gate's.
 */
describe("a task turn's model asks the user once per turn, with askUser (FIX-2131, FIX-3300)", () => {
  const askUser = (ledger: TaskCollectionRef) => createUserQuestionTool({ resolve: async () => ledger }).tool;
  const question = (prompt: string) => ({ questions: [{ kind: "question" as const, prompt }] });
  const review = { questions: [{ kind: "review" as const, prompt: "Does this draft read right?", data: { draft: "v1" } }] };

  it("questions hold the task: the turn ends unsettled, and the answers owe one more turn on the same attempt", async () => {
    const h = await harness({ hostWaits: true });
    const said: unknown[] = [];
    h.setBehaviour(async (ctx, ledger) => {
      said.push(await runForTest(askUser(ledger), { questions: [{ kind: "question", prompt: "Which region?" }, { kind: "question", prompt: "Which tier?" }] }, ctx));
      return "what I have so far";
    });
    await h.run();
    expect(said).toEqual([{ ok: true, taskId: "t1", held: true, questionIds: [expect.any(String), expect.any(String)] }]);
    const held = (await h.row())!;
    expect(held).toMatchObject({ status: "waiting", attempts: 1 });
    expect(held.leaseUntil).toBeUndefined();
    expect(openHolds(held).map((hold) => hold.ask)).toEqual([
      { kind: "question", prompt: "Which region?" },
      { kind: "question", prompt: "Which tier?" },
    ]);
    expect(h.events.filter((e) => e.kind === "completed")).toHaveLength(0);

    // One answer leaves the task waiting on the other; the second owes the turn.
    const [region, tier] = openHolds(held);
    await (await h.ledger()).answer!("t1", { questionId: region!.id, message: "EU", from: "user", by: "u1" });
    expect(await h.reclaim()).toBeNull();
    await (await h.ledger()).answer!("t1", { questionId: tier!.id, message: "Pro", from: "user", by: "u1" });
    h.setBehaviour(async () => "the EU answer");
    const turn = (await h.reclaim())!;
    expect(turn).toMatchObject({ attempts: 1 });
    await h.run(turn);
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1, output: "the EU answer" });
  });

  it("two calls in one step: the question, first, holds; the review is refused as a second wait, and the row has one source of holds", async () => {
    const h = await harness({ hostWaits: true });
    const said: unknown[] = [];
    h.setBehaviour(async (ctx, ledger) => {
      const tool = askUser(ledger);
      const settled = await Promise.allSettled([runForTest(tool, question("Which region?"), ctx), runForTest(tool, review, ctx)]);
      said.push(...settled.map((s) => (s.status === "fulfilled" ? s.value : String(s.reason))));
      return "partial";
    });
    await h.run();
    expect(said).toEqual([
      { ok: true, taskId: "t1", held: true, questionIds: [expect.any(String)] },
      { ok: false, error: expect.stringMatching(/^one_wait_per_turn: /) },
    ]);
    const row = (await h.row())!;
    expect(openHolds(row).map((hold) => hold.source.kind)).toEqual(["task"]);
  });

  it("two calls in one step: the review, first, stops the run; the question is refused, and no question is kept", async () => {
    const h = await harness({ hostWaits: true });
    const said: unknown[] = [];
    h.setBehaviour(async (ctx, ledger) => {
      const tool = askUser(ledger);
      const settled = await Promise.allSettled([runForTest(tool, review, ctx), runForTest(tool, question("Which region?"), ctx)]);
      said.push(settled[1]!.status === "fulfilled" ? settled[1]!.value : settled[1]!.reason);
      if (settled[0]!.status === "rejected") throw settled[0]!.reason;
      return settled[0]!.value;
    });
    const first = await h.run();
    expect(said).toEqual([{ ok: false, error: expect.stringMatching(/^one_wait_per_turn: /) }]);
    const row = (await h.row())!;
    expect(openHolds(row).map((hold) => [hold.source.kind, hold.ask.kind])).toEqual([["suspension", "review"]]);

    // The review's verdict resumes the block on its attempt, which settles with it.
    await h.resume(first.requestId!, "looks right");
    const done = (await h.row())!;
    expect(done).toMatchObject({ status: "done", attempts: 1 });
    expect(done.output).toEqual({ ok: true, kind: "review", answered: true, answer: "looks right" });
  });

  it("an approval stops the turn in place on a durable host, mirrored as the row's hold; a No cancels the task by default", async () => {
    const h = await harness({ hostWaits: true });
    h.setBehaviour(async (ctx, ledger) => runForTest(askUser(ledger), { questions: [{ kind: "approval", prompt: "Drop the old rows?" }] }, ctx));
    const first = await h.run();
    expect(openHolds((await h.row())!).map((hold) => [hold.source.kind, hold.ask.kind])).toEqual([["suspension", "approval"]]);
    await h.resume(first.requestId!, undefined, "reject");
    expect(await h.row()).toMatchObject({ status: "cancelled", attempts: 1, error: expect.stringContaining('No to "Drop the old rows?"') });
  });

  it("a No that cancels the task ends the turn: the turn asks nobody again, and no second stop opens", async () => {
    const h = await harness({ hostWaits: true });
    const said: unknown[] = [];
    h.setBehaviour(async (ctx, ledger) => {
      const tool = askUser(ledger);
      said.push(await runForTest(tool, { questions: [{ kind: "approval", prompt: "Drop the old rows?" }] }, ctx));
      said.push(await runForTest(tool, review, ctx));
      return "asked twice";
    });
    const first = await h.run();
    said.length = 0;
    await h.resume(first.requestId!, undefined, "reject");
    expect(said).toEqual([
      { ok: true, kind: "approval", approved: false, taskCancelled: true },
      { ok: false, error: expect.stringMatching(/^task_cancelled: /) },
    ]);
    const task = (await h.row())!;
    expect(task).toMatchObject({ status: "cancelled", attempts: 1 });
    expect(openHolds(task)).toEqual([]);
  });

  // FIX-3300 D2: a host that can't hold a stop holds the task on the approval instead. A real
  // non-durable host still installs `ctx.suspend` (it refuses when called), so this runs one.
  it("on a host with no durable execution, an approval is the task's own hold, its No set to cancel: the turn ends with the task held on it (the No's cancel is updateTask's, in questions-tools)", async () => {
    const h = await harness({ notDurable: true });
    const said: unknown[] = [];
    h.setBehaviour(async (ctx, ledger) => {
      said.push(await runForTest(askUser(ledger), { questions: [{ kind: "approval", prompt: "Drop the old rows?" }] }, ctx));
      return "waiting on the yes";
    });
    await h.run();
    expect(said).toEqual([{ ok: true, taskId: "t1", held: true, questionIds: [expect.any(String)] }]);
    const held = (await h.row())!;
    expect(held).toMatchObject({ status: "waiting", attempts: 1 });
    expect(openHolds(held).map((hold) => hold.ask)).toEqual([{ kind: "approval", prompt: "Drop the old rows?", onReject: "cancel" }]);
  });

  it("on a host with no durable execution, a review is refused by name and the task holds nothing", async () => {
    const h = await harness({ notDurable: true });
    const said: unknown[] = [];
    h.setBehaviour(async (ctx, ledger) => {
      said.push(await runForTest(askUser(ledger), review, ctx));
      return "no review";
    });
    await h.run();
    expect(said).toEqual([{ ok: false, error: expect.stringMatching(/^review_needs_a_stop:/) }]);
    expect(openHolds((await h.row())!)).toEqual([]);
  });

  it('an approval with onReject: "continue" goes on after a No: the turn reads the No and the task completes', async () => {
    const h = await harness({ hostWaits: true });
    h.setBehaviour(async (ctx, ledger) => runForTest(askUser(ledger), { questions: [{ kind: "approval", prompt: "Drop the old rows?", onReject: "continue" }] }, ctx));
    const first = await h.run();
    await h.resume(first.requestId!, undefined, "reject");
    const done = (await h.row())!;
    expect(done).toMatchObject({ status: "done", attempts: 1 });
    expect(done.output).toMatchObject({ ok: true, kind: "approval", approved: false });
  });
});

// FIX-2795.
describe("a stopped request settles its task when it ends, never at its lease's lapse", () => {
  /** Stop the running request from inside its own turn, as the abort route does: the durable intent, then the controller. */
  const stopSelf = async (ctx: BlockContext) => {
    await ctx.session.stopRequest(ctx.request.identity.id);
    await sleep(5);
    return "an answer the stop overtook";
  };

  it("a person's stop of the task's own request cancels the task, and its dependents with it", async () => {
    const h = await harness();
    await (await h.ledger()).createTask({ id: "t2", goal: "after it", assignee: "coder", input: {}, deps: ["t1"] });
    h.setBehaviour(stopSelf);
    const { requestId } = await h.run();
    expect((await h.requests.get(requestId!))?.status).toBe("aborted");
    const task = await h.row();
    // Not failed: another attempt would redo the work the person stopped. Its lease is gone with it.
    expect(task).toMatchObject({ status: "cancelled", attempts: 1 });
    expect(task?.leaseUntil).toBeUndefined();
    // The answer the stop overtook settles nothing.
    expect(task?.output).toBeUndefined();
    // The cancel is an ending like any other: its filer hears it, and a row that waits on it is cancelled too.
    expect(h.events.filter((e) => e.kind === "cancelled").map((e) => e.taskId)).toContain("t1");
    expect((await h.ledger()).get("t2")).toMatchObject({ status: "cancelled", labels: expect.arrayContaining(["skipped"]) });
  });

  it("a stop from inside the process fails the attempt: free for its next claim at once, holding no lease", async () => {
    const h = await harness();
    h.setBehaviour(async (ctx) => {
      abortRequest(ctx.request.identity.id);
      await sleep(5);
      return "an answer the stop overtook";
    });
    const { requestId } = await h.run();
    expect((await h.requests.get(requestId!))?.status).toBe("interrupted");
    const task = await h.row();
    expect(task).toMatchObject({ status: "queued", attempts: 1 });
    expect(task?.leaseUntil).toBeUndefined();
    // No clock moved: the next claim takes it now, not when a lease would have lapsed.
    expect(await h.reclaim()).toMatchObject({ status: "running", attempts: 2 });
  });

  it("an interrupted request's continuation finds its claim gone, and writes nothing on the next attempt's row", async () => {
    // Before, the row stayed running under the interrupted request's lease, and its continuation settled it on attempt 1.
    const h = await harness();
    let stopped = false;
    h.setBehaviour(async (ctx) => {
      if (!stopped) {
        stopped = true;
        abortRequest(ctx.request.identity.id);
        await sleep(5);
      }
      return "the continuation's answer";
    });
    const { requestId } = await h.run();
    const next = (await h.reclaim())!;
    expect(next).toMatchObject({ attempts: 2 });
    await h.continueInterrupted(requestId!);
    // The second attempt's row, as its claim left it.
    expect(await h.row()).toMatchObject({ status: "running", attempts: 2, leaseUntil: next.leaseUntil });
    expect((await h.row())?.output).toBeUndefined();
  });

  it("a person's stop of a later request for the task (its steer's turn) settles nothing: the task waits as before", async () => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (_ctx, ledger) => {
      await ledger.steer!("t1", { message: "Use the North America numbers", from: "filer" });
      return "first answer";
    });
    await h.run();
    expect(await h.row()).toMatchObject({ status: "queued", turnOwed: true, attempts: 1, turn: 1 });
    h.setSteerTurn(async (_steers, ctx) => stopSelf(ctx));
    const { requestId } = await h.runLater("steerTurn");
    expect((await h.requests.get(requestId!))?.status).toBe("aborted");
    // Not cancelled, not failed: the stop was of that turn, not of the task. Its answer is not taken.
    const task = await h.row();
    expect(task).toMatchObject({ status: "queued", turnOwed: true, attempts: 1, output: "first answer" });
    expect(task?.leaseUntil).toBeUndefined();
    // The turn the stopped request's admission took is owed again: with no wake to start it, the
    // board's claim takes it on the same attempt, as it takes any owed turn.
    expect(task?.turnOwed).toBe(true);
    const claimed = await h.reclaim();
    expect(claimed).toMatchObject({ id: "t1", attempts: 1, turn: 3 });
  });

  it("a person's stop of a steer's turn gives back the steers it took, and the turn that takes its place reads them", async () => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (_ctx, ledger) => {
      await ledger.steer!("t1", { message: "Use the North America numbers", from: "filer" });
      return "first answer";
    });
    await h.run();
    // The steer's turn reads the steer, then is stopped before it answers.
    h.setSteerTurn(async (_steers, ctx) => stopSelf(ctx));
    await h.runLater("steerTurn");
    expect(h.steerTurns).toEqual([["Use the North America numbers"]]);
    const task = (await h.row())!;
    expect(task.steers?.map((steer) => steer.takenBy)).toEqual([undefined]);
    // The owed turn again: it reads the steer the stopped turn never answered, and settles the task on it.
    h.setSteerTurn(async (steers) => `answered: ${steers.map((s) => s.message).join(", ")}`);
    await h.runLater("steerTurn");
    expect(h.steerTurns).toEqual([["Use the North America numbers"], ["Use the North America numbers"]]);
    expect(await h.row()).toMatchObject({ status: "done", output: "answered: Use the North America numbers", attempts: 1 });
  });

  it("a person's stop of a later request admitted from a filed wait gives back a steer it took, which the next turn reads", async () => {
    const h = await harness({ steerTurn: true });
    h.setBehaviour(async (ctx, ledger) => {
      await ledger.createTask({ id: "piece", goal: "a piece", assignee: "helper", filedByTask: currentWorkerClaim(ctx)!.taskId });
      return "first answer";
    });
    await h.run();
    expect(await h.row()).toMatchObject({ status: "waiting", holds: [{ ask: { kind: "children" } }] });
    expect((await h.row())?.turnOwed).toBeUndefined();
    // A notice turn, admitted from the filed wait (no turn owed): a steer lands while it runs, it
    // takes the steer, and a person stops it before it answers.
    h.setLaterTurn(async (ctx, ledger) => {
      await ledger.steer!("t1", { message: "Use the v2 API.", from: "filer" });
      const running = await runningTaskOf(async () => ledger, ctx);
      expect((await takeRunningSteers(running!, `turn:${ctx.request.identity.id}`, ctx.request.identity.id)).map((s) => s.message)).toEqual(["Use the v2 API."]);
      return stopSelf(ctx);
    });
    const { requestId } = await h.runLater("notice");
    expect((await h.requests.get(requestId!))?.status).toBe("aborted");
    // The steer is untaken again, and, as at any check, a steer left untaken owes its turn first.
    const task = (await h.row())!;
    expect(task).toMatchObject({ status: "queued", turnOwed: true, attempts: 1 });
    expect(task.steers?.map((steer) => [steer.message, steer.takenBy])).toEqual([["Use the v2 API.", undefined]]);
    // That turn reads it; the work it filed still holds the task, until the piece ends.
    await h.runLater("steerTurn");
    expect(h.steerTurns).toEqual([["Use the v2 API."]]);
    expect(await h.row()).toMatchObject({ status: "waiting", holds: [{ ask: { kind: "children" } }], output: "answered: Use the v2 API." });
    expect((await h.reclaim())?.id).toBe("piece");
    await (await h.ledger()).complete("piece", "piece done");
    h.setLaterTurn(async () => "a later answer");
    await h.runLater("notice");
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1 });
  });

  it("a person's stop of a later request after the task's filed work ended settles the task on its own answer, never back on that work", async () => {
    const h = await harness();
    h.setBehaviour(async (ctx, ledger) => {
      await ledger.createTask({ id: "piece", goal: "a piece", assignee: "helper", filedByTask: currentWorkerClaim(ctx)!.taskId });
      return "first answer";
    });
    await h.run();
    expect(await h.row()).toMatchObject({ status: "waiting", holds: [{ ask: { kind: "children" } }], output: "first answer" });
    expect((await h.reclaim())?.id).toBe("piece");
    // The notice turn the piece's ending wakes: the piece ends while it runs, and a person stops it.
    h.setLaterTurn(async (ctx, ledger) => {
      await ledger.complete("piece", "piece done");
      return stopSelf(ctx);
    });
    const { requestId } = await h.runLater("notice");
    expect((await h.requests.get(requestId!))?.status).toBe("aborted");
    // Nothing holds it now, so it is not parked on work that is over: it settles on the answer its
    // own request kept, not the stopped turn's.
    const task = (await h.row())!;
    expect(task).toMatchObject({ status: "done", output: "first answer", attempts: 1 });
    expect(parkedOn((task)!)).toBeUndefined();
  });

  it("a steer that lands while a stopped later request's check looks at held work owes a turn: the task doesn't complete over it", async () => {
    // Armed for the stopped notice's check only: after its read of the row, before its complete.
    let armed = false;
    const h = await harness({
      steerTurn: true,
      whileHoldsAreChecked: async (ledger) => {
        if (!armed) return;
        armed = false;
        await ledger.steer!("t1", { message: "Use the v2 API.", from: "filer" });
      },
    });
    h.setBehaviour(async (ctx, ledger) => {
      await ledger.createTask({ id: "piece", goal: "a piece", assignee: "helper", filedByTask: currentWorkerClaim(ctx)!.taskId });
      return "first answer";
    });
    await h.run();
    expect((await h.reclaim())?.id).toBe("piece");
    h.setLaterTurn(async (ctx, ledger) => {
      await ledger.complete("piece", "piece done");
      armed = true;
      return stopSelf(ctx);
    });
    await h.runLater("notice");
    // Nothing holds it but the late steer: it owes that steer its turn instead of completing.
    expect(await h.row()).toMatchObject({ status: "queued", turnOwed: true, attempts: 1 });
    await h.runLater("steerTurn");
    expect(h.steerTurns).toEqual([["Use the v2 API."]]);
    expect(await h.row()).toMatchObject({ status: "done", output: "answered: Use the v2 API." });
  });

  it("a person's stop of a later request that took the turn an answered question owed gives that turn back", async () => {
    const h = await harness();
    h.setBehaviour(async (ctx, ledger) => {
      await askMidway(ctx, ledger, [{ prompt: "Which date column?" }]);
      return "a partial answer";
    });
    await h.run();
    const held = (await h.row())!;
    await (await h.ledger()).answer!("t1", { questionId: openHolds(held)[0]!.id, message: "signup_date", from: "user", by: "u1" });
    // The answer owes one more turn, with no wait beside it.
    const owed = (await h.row())!;
    expect(owed).toMatchObject({ status: "queued", turnOwed: true, attempts: 1, turn: 1 });
    expect(parkedOn((owed)!)).toBeUndefined();
    // A later request admitted from that row takes the turn, and is stopped.
    h.setLaterTurn(async (ctx) => stopSelf(ctx));
    const { requestId } = await h.runLater("notice");
    expect((await h.requests.get(requestId!))?.status).toBe("aborted");
    // The row owes the turn again, with no lease: not left running until a lease lapses.
    const task = (await h.row())!;
    expect(task).toMatchObject({ status: "queued", turnOwed: true, attempts: 1 });
    expect(task.leaseUntil).toBeUndefined();
    expect(parkedOn((task)!)).toBeUndefined();
    // No clock moved: the board's claim takes that turn now, on the same attempt.
    expect(await h.reclaim()).toMatchObject({ id: "t1", attempts: 1, turn: (task.turn ?? 0) + 1 });
  });

  it("a person's stop of a later request while the task's own request is parked keeps none of its answer", async () => {
    const h = await harness();
    h.setBehaviour(async (ctx) => ctx.suspend!({ reason: "user_input", message: "which one?" }));
    await h.run();
    expect(await h.row()).toMatchObject({ status: "waiting" });
    const before = (await h.row())?.output;
    // A notice turn whose answer counts as the task's result, stopped after it answered.
    h.setLaterTurn(async (ctx) => stopSelf(ctx));
    const { requestId } = await h.runLater("notice");
    expect((await h.requests.get(requestId!))?.status).toBe("aborted");
    const task = await h.row();
    expect(task).toMatchObject({ status: "waiting", attempts: 1 });
    expect(task?.output).toEqual(before);
    expect(task?.leaseUntil).toBeUndefined();
  });

  // FIX-2897: a side chain that ignores the abort can hold the request's end past its lease, whose renewal the stop ended.
  describe("a stopped request whose lease lapsed before its end write takes the row back first", () => {
    it("the task's own request: the cancel lands on the same attempt", async () => {
      const h = await harness();
      h.setBehaviour(async (ctx) => {
        await ctx.session.stopRequest(ctx.request.identity.id);
        // Nothing reclaimed the row: only its lease ran out.
        h.advance(60_000);
        await sleep(5);
        return "an answer the stop overtook";
      });
      const { requestId } = await h.run();
      expect((await h.requests.get(requestId!))?.status).toBe("aborted");
      // Not left running for the next claim to take as an abandonment: cancelled, as the person asked.
      expect(await h.row()).toMatchObject({ status: "cancelled", attempts: 1 });
    });

    it("a later request that took an owed turn gives the turn back", async () => {
      const h = await harness();
      h.setBehaviour(async (ctx, ledger) => {
        await askMidway(ctx, ledger, [{ prompt: "Which date column?" }]);
        return "a partial answer";
      });
      await h.run();
      await (await h.ledger()).answer!("t1", { questionId: openHolds((await h.row())!)[0]!.id, message: "signup_date", from: "user", by: "u1" });
      const owed = (await h.row())!;
      h.setLaterTurn(async (ctx) => {
        await ctx.session.stopRequest(ctx.request.identity.id);
        h.advance(60_000);
        await sleep(5);
        return "an answer the stop overtook";
      });
      await h.runLater("notice");
      const task = (await h.row())!;
      // Owed again on the same attempt, with no lease: the board's claim takes it as a turn, not a new attempt.
      expect(task).toMatchObject({ status: "queued", turnOwed: true, attempts: 1 });
      expect(task.leaseUntil).toBeUndefined();
      expect(await h.reclaim()).toMatchObject({ id: "t1", attempts: 1, turn: (owed.turn ?? 0) + 2 });
    });

    // Parked on an external event: a stop for a person mirrors a hold on the row, and a held row renews no lease.
    it("a later request while the task's own request is parked parks the task on it again", async () => {
      const h = await harness();
      h.setBehaviour(async (ctx) => ctx.suspend!({ reason: "external_event", message: "waiting" }));
      await h.run();
      h.setLaterTurn(async (ctx) => {
        await ctx.session.stopRequest(ctx.request.identity.id);
        h.advance(60_000);
        await sleep(5);
        return "an answer the stop overtook";
      });
      await h.runLater("notice");
      const task = (await h.row())!;
      expect(task).toMatchObject({ status: "waiting", attempts: 1 });
      expect(task.leaseUntil).toBeUndefined();
      // Still parked: no claim takes it as abandoned.
      expect(await h.reclaim()).toBeNull();
    });
  });

  it("a stop that lands after a later attempt took the row writes nothing on it: the cancel is fenced", async () => {
    const h = await harness();
    let next: Task | undefined;
    h.setBehaviour(async (ctx) => {
      // The lease lapses and the next claim takes the row, while this stale request still runs.
      h.advance(60_000);
      next = (await h.reclaim())!;
      return stopSelf(ctx);
    });
    await h.run();
    expect(next).toMatchObject({ attempts: 2 });
    expect(await h.row()).toMatchObject({ status: "running", attempts: 2, leaseUntil: next!.leaseUntil });
  });
});

// FIX-2898.
describe("a later request parks the task on its own request only while that request is still parked", () => {
  /** The task's own request parks, then waits on `release` once resumed. */
  const parkedOwnRequest = async (reason: "external_event" | "user_input") => {
    const h = await harness({ hostWaits: true });
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.setBehaviour(async (ctx) => {
      const answer = await ctx.suspend!({ reason, message: "waiting" });
      await released;
      return { resumedWith: answer };
    });
    const { requestId } = await h.run();
    expect(await h.row()).toMatchObject({ status: "waiting" });
    let finished: Promise<unknown> | undefined;
    /** Resume the own request from inside a later turn, and return once it runs again. */
    const resumeOwn = async () => {
      finished = h.resume(requestId!, "go");
      for (let i = 0; i < 200 && (await h.requests.get(requestId!))?.status !== "in_progress"; i += 1) await sleep(10);
      expect((await h.requests.get(requestId!))?.status).toBe("in_progress");
    };
    return {
      h,
      resumeOwn,
      finishOwn: async () => {
        release();
        await finished;
      },
    };
  };

  it.each(["external_event", "user_input"] as const)(
    "a later request that ends while the resumed own request (%s) runs writes no wait over it, and the own request settles the task",
    async (reason) => {
      const { h, resumeOwn, finishOwn } = await parkedOwnRequest(reason);
      h.setLaterTurn(async () => {
        await resumeOwn();
        return "a later answer";
      });
      await h.runLater("notice");
      // Not parked on a stop nobody is waiting on any more.
      expect(parkedOn((await h.row())!)).toBeUndefined();
      await finishOwn();
      expect(await h.row()).toMatchObject({ status: "done", attempts: 1, output: { resumedWith: "go" } });
    }
  );

  it("a later request that ends while the own request is still parked parks the task on it again", async () => {
    const { h, resumeOwn, finishOwn } = await parkedOwnRequest("user_input");
    await h.runLater("notice");
    expect(await h.row()).toMatchObject({ status: "waiting", attempts: 1 });
    expect((await h.row())?.leaseUntil).toBeUndefined();
    await resumeOwn();
    await finishOwn();
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1, output: { resumedWith: "go" } });
  });

  it("a steer's turn stopped for a person is the request the task waits on: a notice re-parks on it, and its resume during a notice settles the task", async () => {
    const h = await harness({ hostWaits: true });
    h.setBehaviour(async (ctx, ledger) => {
      await askMidway(ctx, ledger, [{ prompt: "Which date column?" }]);
      return "a partial answer";
    });
    await h.run();
    await (await h.ledger()).answer!("t1", { questionId: openHolds((await h.row())!)[0]!.id, message: "signup_date", from: "user", by: "u1" });
    // The owed turn stops for a person's review; the row's run link still names the first request.
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    h.setSteerTurn(async (_steers, ctx) => {
      const answer = await ctx.suspend!({ reason: "user_input", message: "look?" });
      await released;
      return { reviewed: answer };
    });
    const steer = await h.runLater("steerTurn");
    expect(await h.row()).toMatchObject({ status: "waiting" });
    // A notice while the steer's turn is parked parks the task on it again.
    await h.runLater("notice");
    expect(await h.row()).toMatchObject({ status: "waiting" });
    // A notice during which the person answers: the steer's turn resumes on a row showing no wait.
    let finished: Promise<unknown> | undefined;
    h.setLaterTurn(async () => {
      finished = h.resume(steer.requestId!, "fine");
      for (let i = 0; i < 200 && (await h.requests.get(steer.requestId!))?.status !== "in_progress"; i += 1) await sleep(10);
      expect((await h.requests.get(steer.requestId!))?.status).toBe("in_progress");
      return "a later answer";
    });
    await h.runLater("notice");
    expect(parkedOn((await h.row())!)).toBeUndefined();
    release();
    await finished;
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1, output: { reviewed: "fine" } });
  });

  // A steer's turn stopped on a wait of its own (not a person's) leaves only the board's hold naming
  // it: a notice admitted meanwhile must hand that hold back, or the row runs with nobody on it and
  // the steer's resume is refused.
  it("a steer's turn stopped on its own wait is still waited on after a notice: the notice re-parks on it, and its resume settles the task", async () => {
    const h = await harness({ hostWaits: true });
    h.setBehaviour(async (ctx, ledger) => {
      await askMidway(ctx, ledger, [{ prompt: "Which date column?" }]);
      return "a partial answer";
    });
    await h.run();
    await (await h.ledger()).answer!("t1", { questionId: openHolds((await h.row())!)[0]!.id, message: "signup_date", from: "user", by: "u1" });
    h.setSteerTurn(async (_steers, ctx) => {
      const answer = await ctx.suspend!({ reason: "external_event", message: "waiting on a step" });
      return { stepped: answer };
    });
    const steer = await h.runLater("steerTurn");
    const stopped = (await h.row())!;
    expect(stopped.status).toBe("waiting");
    expect(openHolds(stopped).map((open) => open.source)).toEqual([{ kind: "board", requestId: steer.requestId }]);
    await h.runLater("notice");
    const after = (await h.row())!;
    expect(after.status).toBe("waiting");
    expect(after.leaseUntil).toBeUndefined();
    expect(openHolds(after).map((open) => open.source)).toEqual([{ kind: "board", requestId: steer.requestId }]);
    const resumed = await h.resume(steer.requestId!, "step done");
    expect(resumed.error).toBeUndefined();
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1, output: { stepped: "step done" } });
  });

  it("a stopped later request that ends while the resumed own request runs writes no wait over it either", async () => {
    const { h, resumeOwn, finishOwn } = await parkedOwnRequest("external_event");
    h.setLaterTurn(async (ctx) => {
      await resumeOwn();
      await ctx.session.stopRequest(ctx.request.identity.id);
      await sleep(5);
      return "an answer the stop overtook";
    });
    const { requestId } = await h.runLater("notice");
    expect((await h.requests.get(requestId!))?.status).toBe("aborted");
    expect(parkedOn((await h.row())!)).toBeUndefined();
    await finishOwn();
    expect(await h.row()).toMatchObject({ status: "done", attempts: 1, output: { resumedWith: "go" } });
  });
});
