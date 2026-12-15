/**
 * A task-board assignee that names another flow must hand the row to that
 * flow's worker, not look the entry up on the sender.
 *
 * The drain's dispatch is the path a real board takes. Omitting `flowKind`
 * from the seam spec makes the host resolve `task:"work"` on the sender —
 * `flow "task-sender" declares no task entry "work"` — and no child is
 * created. The originating row then errors on the wrong destination.
 *
 * The recipient cannot declare *only* the remotely addressed task entry:
 * `defineFlow` still requires a reachable board that dispatches to it (the
 * orphan-task-entry / claim-gate guard). The legitimate setup is the same
 * logical board on both flows — same `boardId`, same user-scoped ledger —
 * so the recipient can gate the entry the way a same-flow board already
 * does, while the sender's assignee names `flowKind: "task-recipient"`.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID } from "@flow-state-dev/core";
import { defineFlow, dispatcher, handler } from "@flow-state-dev/core";
import { SESSION_HOOK_FILLS } from "@flow-state-dev/core/internal";
import type { CapabilityRef } from "@flow-state-dev/core";
import type { FlowInstance } from "@flow-state-dev/core/types";
import { createFlowState, inMemoryStores, runAction } from "@flow-state-dev/engine";
import type { FlowStateRuntime } from "@flow-state-dev/engine/host";
import type { StoreRegistry } from "@flow-state-dev/engine";
import { createMockModelResolver } from "@flow-state-dev/testing";
import { z } from "zod";
import {
  defineTaskCollection,
  getOrCreateTaskCollection,
  resolveResourceCollection,
  type Task,
  type ClaimOrder,
  type TaskWorkerInput,
} from "../../src/tasks";
import { MIN_LEASE_DURATION_MS } from "../../src/tasks/collection/internal";
import { openOwnHolds } from "../../src/tasks/collection/holds";
import { askMidway, taskBoard, taskToolActions, taskWorkerInputSchema } from "../../src/task-board";
import { currentLeaseRenewal } from "../../src/tasks/lease-renewal-scope";
import { midwayQuestionAskedHook } from "../../src/tasks/notice/points";
import { heard } from "../fixtures/heard";

const USER_ID = "u_cross_dispatch";
const SENDER = "task-sender";
const RECIPIENT = "task-recipient";
const BOARD_ID = "work-board";
const LEDGER_ID = "cross-flow-work";

function workWorker(ran: string[]) {
  return handler({
    name: "recipient-work",
    inputSchema: taskWorkerInputSchema,
    outputSchema: z.object({ handled: z.string() }),
    execute: (input: TaskWorkerInput) => {
      ran.push(input.taskId);
      return { handled: input.taskId };
    },
  });
}

function sharedLedger() {
  return defineTaskCollection({ id: LEDGER_ID, scope: "user" });
}

/**
 * The recipient's own board/gate story — same boardId and ledger as the
 * sender, so the claim gate that `defineFlow` wraps around `work` can
 * verify the row the sender claimed. No initial tasks: this board exists
 * to bind the gate, not to drain.
 */
function recipientFlow(ran: string[]) {
  const worker = workWorker(ran);
  const board = taskBoard({
    name: `${RECIPIENT}-board`,
    boardId: BOARD_ID,
    mode: "delegation",
    collection: sharedLedger(),
    workers: {
      work: dispatcher<TaskWorkerInput>({
        name: `${RECIPIENT}-dispatch`,
        action: "work",
        session: "per-task",
      }),
    },
  });

  return defineFlow({ internal: { actions: { ...heard } },
    kind: RECIPIENT,
    actions: { drain: { block: board.drain } },
    task: { actions: { work: { block: worker } } },
  })({ id: RECIPIENT });
}

function senderFlow() {
  const board = taskBoard({
    name: `${SENDER}-board`,
    boardId: BOARD_ID,
    mode: "delegation",
    collection: sharedLedger(),
    workers: {
      work: dispatcher<TaskWorkerInput>({
        name: `${SENDER}-dispatch`,
        flowKind: RECIPIENT,
        action: "work",
        session: "per-task",
      }),
    },
    initialTasks: [
      {
        id: "t1",
        goal: "do the background thing",
        assignee: "work",
        input: { note: "background" },
      },
    ],
  });

  return defineFlow({ internal: { actions: { ...heard } },
    kind: SENDER,
    actions: { start: { block: board.drain } },
  })({ id: SENDER });
}

async function durableRow(stores: StoreRegistry, taskId: string): Promise<Task | undefined> {
  const row = await stores.resourceState.get("user", `${USER_ID}:~org:${DEFAULT_ORG_ID}`, `${LEDGER_ID}/${taskId}`);
  return row?.state as Task | undefined;
}

async function until(predicate: () => boolean | Promise<boolean>, label: string): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timed out waiting for ${label}`);
}

describe("a cross-flow task-board dispatch", () => {
  it("still refuses a recipient that only declares the remotely addressed task entry", () => {
    expect(() =>
      defineFlow({ internal: { actions: { ...heard } },
        kind: RECIPIENT,
        actions: {},
        task: { actions: { work: { block: workWorker([]) } } },
      })
    ).toThrow(/declares task entry "work", but no task board reachable from the flow dispatches to it/);
  });

  it("reaches the recipient worker and settles the originating row", async () => {
    const ran: string[] = [];
    const sender = senderFlow();
    const recipient = recipientFlow(ran);
    const state = createFlowState({
      flows: [sender, recipient],
      stores: { default: { primary: inMemoryStores() } },
      modelResolver: createMockModelResolver({}),
    });

    try {
      const runtime: FlowStateRuntime = await state.getRuntime();
      const parent = await runAction({
    orgId: DEFAULT_ORG_ID,
        flow: sender,
        actionName: "start",
        input: {},
        userId: USER_ID,
        sessionId: "s_sender",
        stores: runtime.stores,
        runtimeConfig: { ...runtime.runtimeConfig },
      });

      expect(parent.error).toBeUndefined();

      const afterParent = await durableRow(runtime.stores, "t1");
      // A refused dispatch restores the claim and recordError fails the row.
      // The wrong-destination miss looks like: flow "task-sender" declares
      // no task entry "work". In-process dispatch may finish the child
      // before this assertion, so "already completed" is success; errored
      // is the hole this test exists to close.
      if (afterParent?.status === "errored") {
        throw new Error(
          `dispatch failed the originating row before a child ran: ${afterParent.error ?? "(no error)"}`
        );
      }

      await until(async () => {
        const row = await durableRow(runtime.stores, "t1");
        return row?.status === "completed";
      }, "the recipient worker to settle the originating row");

      expect(ran).toEqual(["t1"]);
      const afterChild = await durableRow(runtime.stores, "t1");
      expect(afterChild?.status).toBe("completed");

      const children = await runtime.stores.session.list({
        userId: USER_ID,
        parentage: { parentOf: "s_sender" },
      });
      expect(children).toHaveLength(1);
      expect(children[0]?.flowKind).toBe(RECIPIENT);
    } finally {
      await state.dispose();
    }
  });
});

// ─── A ledger kept per conversation, handed to another flow ─────────────────
//
// A board in each conversation of a coordinator flow, handing its rows to an
// agent flow's task entry. The ledger is session-scoped: each conversation
// has its own board, and the task session on the other flow reaches it by the
// session the dispatch names, never through its own. Without that, one
// conversation's drain takes another's task (U1), and a claim filter alone
// still lists and waits on it (E1).

const COORD = "conversation-coordinator";
const AGENT = "conversation-agent";
const PARTITION_BOARD = "conversation-board";
const PARTITION_LEDGER = "conversation-tasks";
const ALICE = "alice";
const BOB = "bob";

/** Each telling of a midway question to its filer (FIX-2241): the row, its filer, the questions. */
const told: Array<{ taskId: string; filer: string | undefined; questions: string[]; prompts: string[] }> = [];

// The board's default delivery; the ledger carries the midway point (FIX-3143).
const perSessionLedger = defineTaskCollection({ id: PARTITION_LEDGER, scope: "session", carries: [midwayQuestionAskedHook] });

/** A kit's fill of the midway point, on every flow's session config, as Workforce's installation hands it. */
const tellFiller = handler({
  name: "tell-filer",
  inputSchema: midwayQuestionAskedHook.inputSchema,
  execute: ({ task, holds }) => {
    told.push({ taskId: task.id, filer: task.filer?.sessionId, questions: holds.map((h) => h.id), prompts: holds.map((h) => h.ask.prompt) });
    return {};
  },
});
const kitSession = { [SESSION_HOOK_FILLS]: [{ hook: midwayQuestionAskedHook, block: tellFiller }] };

/** Each run of the agent-flow entry, with where and as whom it ran. */
const agentRuns: Array<{ taskId: string; attempt: number; userId: string; sessionId: string; task?: unknown }> = [];
/** Per-task script for the agent's worker: what each attempt does. */
const scripts = new Map<string, (attempt: number) => "complete" | "die" | "park" | "park-twice" | "slow">();
/** Releases the runs a script left for dead, so the test's teardown finds no request still open. */
let releaseDead: () => void = () => undefined;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Claims under a short lease, so renewal and a lapse are observable on the wall clock. */
const shortLease: ClaimOrder = {
  async claim(collection, workerId) {
    return collection.claim(workerId, { leaseDurationMs: MIN_LEASE_DURATION_MS });
  },
};

/**
 * The coordinator flow. `sameFlow` hands rows to its own `work` entry instead
 * of the agent flow's: the child is then on the board's own flow, where its
 * context still names its own session, not the filer's. `isolated` keeps
 * the flow's own user state to itself (`isolateUserState`), as a flow with a
 * private memory does.
 */
function conversationCoordinator(sameFlow = false, isolated = false) {
  const board = taskBoard({
    name: "conv_board",
    boardId: PARTITION_BOARD,
    mode: "delegation",
    collection: perSessionLedger,
    claimOrder: shortLease,
    // Bounded, so a drain that never reaches its exit shows as a number rather
    // than a hang (POC E1): by default a board polls 10,000 times.
    maxIterations: 40,
    idlePollMs: 10,
    workers: {
      work: dispatcher<TaskWorkerInput>({
        name: "conv-dispatch",
        ...(sameFlow ? {} : { flowKind: AGENT }),
        action: "work",
        session: "per-task",
      }),
    },
  });

  const file = handler({
    name: "conv-file",
    inputSchema: z.object({ id: z.string() }),
    outputSchema: z.null(),
    uses: [board.capability],
    execute: async (input, ctx) => {
      await (ctx.cap as any).conv_board.createTask({ id: input.id, goal: input.id, assignee: "work" });
      return null;
    },
  });

  const read = handler({
    name: "conv-read",
    inputSchema: z.object({}),
    outputSchema: z.object({ ids: z.array(z.string()) }),
    uses: [board.capability],
    execute: async (_input, ctx) => {
      const rows = (await (ctx.cap as any).conv_board.listTasks({})) as Array<{ id: string }>;
      return { ids: rows.map((row) => row.id).sort() };
    },
  });

  return defineFlow({ internal: { actions: { ...heard } },
    kind: COORD,
    session: kitSession,
    ...(isolated ? { isolateUserState: true } : {}),
    actions: {
      file,
      drain: { block: board.drain },
      read,
      // The board's task tools as public actions: `listTasks_conversation-tasks`, …
      ...taskToolActions(board),
    },
    ...(sameFlow ? { task: { actions: { work: { block: agentWorker(board.capability, "conv_board") } } } } : {}),
  })({ id: COORD });
}

/**
 * The task entry's worker: records each run, then does what its script says.
 * It reaches its task's board through the board's own capability, at the
 * session `.task` names: the conversation that filed it, never its own.
 */
function agentWorker(capability: CapabilityRef, capName: string) {
  return handler({
    name: "agent-work",
    inputSchema: taskWorkerInputSchema,
    outputSchema: z.object({ handled: z.string() }),
    uses: [capability],
    execute: async (input: TaskWorkerInput, ctx) => {
      const cap = (ctx.cap as any)[capName];
      agentRuns.push({
        taskId: input.taskId,
        attempt: input.attempts,
        userId: ctx.session.identity.userId as string,
        sessionId: ctx.session.identity.id,
        task: cap.task(),
      });
      const boardOfTask = async () => cap.at({ session: cap.task().session }).tasks();
      const step = scripts.get(input.taskId)?.(input.attempts) ?? "complete";
      if (step === "die") {
        // The run dies as far as the board can tell: its renewal stops and it
        // never ends, so the lease lapses with the row in progress. (A
        // suspension is no longer a way to die: a suspended task keeps its
        // claim with no lease, FIX-2077 D1.)
        currentLeaseRenewal()?.stop();
        await new Promise<void>((resolve) => {
          const before = releaseDead;
          releaseDead = () => {
            before();
            resolve();
          };
        });
      }
      if (step === "slow") await sleep(MIN_LEASE_DURATION_MS * 2);
      if (step === "park") {
        // The worker holds its row on a question on the board of the session
        // that filed it, which is never this (child) session's own.
        const tasks = await boardOfTask();
        const asked = await askMidway(ctx, tasks, [{ prompt: "needs a person" }]);
        if (!asked.ok) throw new Error(`the question was refused: ${asked.reason}`);
      }
      if (step === "park-twice") {
        // A replayed turn: the same question again, after the first took the lease.
        const tasks = await boardOfTask();
        const first = await askMidway(ctx, tasks, [{ prompt: "which region?" }]);
        if (!first.ok) throw new Error(`the question was refused: ${first.reason}`);
        const again = await askMidway(ctx, tasks, [{ prompt: "which region?" }]);
        if (again.ok) throw new Error("a second ask from the same turn was recorded");
      }
      return { handled: input.taskId };
    },
  });
}

function conversationAgent() {
  // The agent flow gates its entry with the same board over the same ledger.
  // It never drains, and never names the filer's session: the dispatch does.
  const board = taskBoard({
    name: "agent_board",
    boardId: PARTITION_BOARD,
    mode: "delegation",
    collection: perSessionLedger,
    workers: {
      work: dispatcher<TaskWorkerInput>({ name: "agent-dispatch", action: "work", session: "per-task" }),
    },
  });

  const worker = agentWorker(board.capability, "agent_board");

  return defineFlow({ internal: { actions: { ...heard } },
    kind: AGENT,
    session: kitSession,
    actions: { drain: { block: board.drain } },
    task: { actions: { work: { block: worker } } },
  })({ id: AGENT });
}

async function bootPerSession(sameFlow = false, isolated = false) {
  agentRuns.length = 0;
  told.length = 0;
  scripts.clear();
  const coordinator = conversationCoordinator(sameFlow, isolated);
  const agent = conversationAgent();
  const state = createFlowState({
    flows: [coordinator, agent],
    stores: { default: { primary: inMemoryStores() } },
    modelResolver: createMockModelResolver({}),
  });
  const runtime: FlowStateRuntime = await state.getRuntime();
  const stores = runtime.stores;

  const act = (
    userId: string,
    sessionId: string,
    actionName: string,
    input: unknown = {},
    flow: FlowInstance = coordinator
  ) =>
    runAction({
      orgId: DEFAULT_ORG_ID,
      flow,
      actionName,
      input,
      userId,
      sessionId,
      stores,
      runtimeConfig: { ...runtime.runtimeConfig },
    });

  /** The row as stored: `<ledger>/<task id>`, in the filing session's own cell. The user only names whose test line it is. */
  const row = async (_userId: string, sessionId: string, taskId: string) =>
    (await stores.resourceState.get("session", sessionId, `${PARTITION_LEDGER}/${taskId}`))?.state as Task | undefined;

  const ids = async (userId: string, sessionId: string): Promise<string[]> => {
    const result = await act(userId, sessionId, "read");
    expect(result.error).toBeUndefined();
    return (result.output as { ids: string[] }).ids;
  };

  /** Run a drain and return its last loop record: did it reach its exit? */
  const drained = async (userId: string, sessionId: string) => {
    const result = await act(userId, sessionId, "drain");
    expect(result.error).toBeUndefined();
    return (result.output as Array<{ shouldContinue: boolean; reason: string }>).at(-1);
  };

  return { state, stores, coordinator, agent, act, row, ids, drained };
}

describe("a ledger kept per conversation, handed to a task session", () => {
  it("U1 · one conversation's drain claims, lists and waits on only its own task", async () => {
    const h = await bootPerSession();
    try {
      expect((await h.act(ALICE, "conv_a", "file", { id: "a1" })).error).toBeUndefined();
      expect((await h.act(ALICE, "conv_b", "file", { id: "b1" })).error).toBeUndefined();

      // E1's wake: the drain reaches its exit rather than polling on a row it
      // can never claim.
      expect((await h.drained(ALICE, "conv_a"))?.shouldContinue).toBe(false);
      await until(async () => (await h.row(ALICE, "conv_a", "a1"))?.status === "completed", "a1");

      // U1: conv_b's task was not taken. It waits, pending, for its own conversation.
      expect((await h.row(ALICE, "conv_b", "b1"))?.status).toBe("pending");
      expect(agentRuns.map((run) => run.taskId)).toEqual(["a1"]);
      // E1's read: each conversation lists its own row only.
      expect(await h.ids(ALICE, "conv_a")).toEqual(["a1"]);
      expect(await h.ids(ALICE, "conv_b")).toEqual(["b1"]);
      // And so do the board's task tools, sent as actions.
      const listed = await h.act(ALICE, "conv_a", "listTasks_conversation-tasks");
      expect(listed.error).toBeUndefined();
      expect(JSON.stringify(listed.output)).toContain('"a1"');
      expect(JSON.stringify(listed.output)).not.toContain('"b1"');
      // A cancel naming conv_b's task from conv_a reaches nothing.
      await h.act(ALICE, "conv_a", "updateTask_conversation-tasks", { id: "b1", status: "cancelled" });
      expect((await h.row(ALICE, "conv_b", "b1"))?.status).toBe("pending");

      // The task session ran on the agent flow, as alice, a child of conv_a,
      // and its board's capability named the task and the session holding it.
      const a1 = agentRuns[0]!;
      expect(a1.userId).toBe(ALICE);
      expect(a1.task).toEqual({ id: "a1", session: "conv_a" });
      expect(await h.stores.session.get(a1.sessionId)).toMatchObject({
        userId: ALICE,
        flowKind: AGENT,
        parentSessionId: "conv_a",
      });

      // conv_b's own drain runs conv_b's task, in a child of conv_b.
      expect((await h.drained(ALICE, "conv_b"))?.shouldContinue).toBe(false);
      await until(async () => (await h.row(ALICE, "conv_b", "b1"))?.status === "completed", "b1");
      const b1 = agentRuns.find((run) => run.taskId === "b1")!;
      expect((await h.stores.session.get(b1.sessionId))?.parentSessionId).toBe("conv_b");
    } finally {
      await h.state.dispose();
    }
  });

  it("hands its rows across a flow when the sending flow keeps its own user state to itself", async () => {
    // A flow with a private memory isolates its user state. Its board is the
    // conversation's own, so the task session on the other flow still finds
    // the row there, whatever the flow keeps to itself.
    const h = await bootPerSession(false, true);
    try {
      expect((await h.act(ALICE, "conv_a", "file", { id: "a1" })).error).toBeUndefined();
      expect((await h.drained(ALICE, "conv_a"))?.shouldContinue).toBe(false);
      await until(async () => (await h.row(ALICE, "conv_a", "a1"))?.status === "completed", "a1");
      expect(agentRuns.map((run) => run.taskId)).toEqual(["a1"]);
      expect(await h.ids(ALICE, "conv_a")).toEqual(["a1"]);
    } finally {
      await h.state.dispose();
    }
  });

  it("U1 on one flow · a same-flow dispatch reads its row on the filer's board, not its own", async () => {
    const h = await bootPerSession(true);
    try {
      await h.act(ALICE, "conv_a", "file", { id: "a1" });
      await h.act(ALICE, "conv_b", "file", { id: "b1" });
      expect((await h.drained(ALICE, "conv_a"))?.shouldContinue).toBe(false);
      await until(async () => (await h.row(ALICE, "conv_a", "a1"))?.status === "completed", "a1");
      expect((await h.row(ALICE, "conv_b", "b1"))?.status).toBe("pending");
      expect(agentRuns.map((run) => run.taskId)).toEqual(["a1"]);
      expect((await h.stores.session.get(agentRuns[0]!.sessionId))).toMatchObject({
        flowKind: COORD,
        parentSessionId: "conv_a",
      });
      expect(await h.ids(ALICE, "conv_a")).toEqual(["a1"]);
    } finally {
      await h.state.dispose();
    }
  });

  it("keeps two conversations' rows of one task id apart", async () => {
    const h = await bootPerSession();
    try {
      await h.act(ALICE, "conv_a", "file", { id: "same" });
      await h.act(ALICE, "conv_b", "file", { id: "same" });
      await h.drained(ALICE, "conv_a");
      await until(async () => (await h.row(ALICE, "conv_a", "same"))?.status === "completed", "conv_a's row");
      expect((await h.row(ALICE, "conv_b", "same"))?.status).toBe("pending");
    } finally {
      await h.state.dispose();
    }
  });

  it("X1 · BR-13 · bob's conversation on the same declaration reads and drains only bob's rows", async () => {
    const h = await bootPerSession();
    try {
      await h.act(ALICE, "conv_a", "file", { id: "a1" });
      await h.act(BOB, "conv_bob", "file", { id: "x1" });

      expect(await h.ids(BOB, "conv_bob")).toEqual(["x1"]);
      await h.drained(BOB, "conv_bob");
      await until(async () => (await h.row(BOB, "conv_bob", "x1"))?.status === "completed", "x1");
      expect((await h.row(ALICE, "conv_a", "a1"))?.status).toBe("pending");
      expect(agentRuns.map((run) => run.userId)).toEqual([BOB]);
    } finally {
      await h.state.dispose();
    }
  });

  it("V2 · the agent-flow task entry is not a public action", async () => {
    const h = await bootPerSession();
    try {
      await expect(h.act(ALICE, "conv_x", "work", {}, h.agent)).rejects.toThrow(
        /does not define action "work"/
      );
      expect(agentRuns).toEqual([]);
    } finally {
      await h.state.dispose();
    }
  });

  it("V2 · a cross-flow task session renews its row's lease on the filer's board", async () => {
    const h = await bootPerSession();
    try {
      scripts.set("slow", () => "slow");
      await h.act(ALICE, "conv_a", "file", { id: "slow" });
      await h.drained(ALICE, "conv_a");
      await until(async () => (await h.row(ALICE, "conv_a", "slow"))?.run !== undefined, "the run link");
      const first = (await h.row(ALICE, "conv_a", "slow"))!.leaseUntil!;
      // Past the first lease: only the task session's renewal keeps it ahead.
      await sleep(MIN_LEASE_DURATION_MS * 1.2);
      const renewed = await h.row(ALICE, "conv_a", "slow");
      expect(renewed?.status).toBe("in_progress");
      expect(renewed!.leaseUntil!).toBeGreaterThan(first);
      await until(async () => (await h.row(ALICE, "conv_a", "slow"))?.status === "completed", "slow");
      expect(agentRuns.map((run) => run.taskId)).toEqual(["slow"]);
    } finally {
      await h.state.dispose();
    }
  }, 20_000);

  it("V2 · a cross-flow task session holds its row on a question on the filer's board", async () => {
    const h = await bootPerSession();
    try {
      scripts.set("ask", () => "park");
      await h.act(ALICE, "conv_a", "file", { id: "ask" });
      await h.drained(ALICE, "conv_a");
      const held = async () => {
        const row = await h.row(ALICE, "conv_a", "ask");
        return row !== undefined && row.status === "in_progress" && openOwnHolds(row).length === 1;
      };
      await until(held, "the question");
      // The request's end leaves a held row held: nothing settles it.
      await sleep(100);
      expect(await held()).toBe(true);
    } finally {
      await h.state.dispose();
    }
  });

  it("FIX-2241 · a midway question is told to the ledger's declared filer hook, from the committed row", async () => {
    const h = await bootPerSession();
    try {
      scripts.set("ask", () => "park");
      await h.act(ALICE, "conv_a", "file", { id: "ask" });
      await h.drained(ALICE, "conv_a");
      await until(() => told.length > 0, "the telling");
      const row = await h.row(ALICE, "conv_a", "ask");
      const holds = openOwnHolds(row!);
      expect(told).toEqual([{ taskId: "ask", filer: "conv_a", questions: holds.map((hold) => hold.id), prompts: ["needs a person"] }]);
    } finally {
      await h.state.dispose();
    }
  });

  it("FIX-2241 · a replayed ask that is declined tells the same question again, by the same hold id", async () => {
    const h = await bootPerSession();
    try {
      scripts.set("replay", () => "park-twice");
      await h.act(ALICE, "conv_a", "file", { id: "replay" });
      await h.drained(ALICE, "conv_a");
      await until(() => told.length >= 2, "both tellings");
      const row = await h.row(ALICE, "conv_a", "replay");
      const [hold] = openOwnHolds(row!);
      // One question on the row; both tellings name it, so a per-hold id dedupes them.
      expect(openOwnHolds(row!)).toHaveLength(1);
      expect(told.map((t) => t.questions)).toEqual([[hold!.id], [hold!.id]]);
    } finally {
      await h.state.dispose();
    }
  });

  it("V2 · BR-15 · a dead cross-flow run's row is taken back by its own board, not another conversation's", async () => {
    const h = await bootPerSession();
    try {
      scripts.set("t", (attempt) => (attempt === 1 ? "die" : "complete"));
      await h.act(ALICE, "conv_a", "file", { id: "t" });
      await h.act(ALICE, "conv_a", "drain");
      await until(() => agentRuns.length === 1, "the first attempt");
      // Let the dead attempt's lease lapse.
      await sleep(MIN_LEASE_DURATION_MS * 1.5);

      // Another conversation's drain never reaches the row.
      await h.drained(ALICE, "conv_b");
      expect(agentRuns).toHaveLength(1);
      expect((await h.row(ALICE, "conv_a", "t"))?.status).toBe("in_progress");

      // Its own board takes it back and runs it once more.
      await h.act(ALICE, "conv_a", "drain");
      await until(async () => (await h.row(ALICE, "conv_a", "t"))?.status === "completed", "the reclaim");
      expect(agentRuns.map((run) => run.attempt)).toEqual([1, 2]);
      const settled = (await h.row(ALICE, "conv_a", "t"))!;
      expect(settled.attempts).toBe(2);
      expect(settled.abandonments).toBe(1);
    } finally {
      releaseDead();
      await h.state.dispose();
    }
  }, 20_000);
});
