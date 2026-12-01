/**
 * The claim gate over a ledger kept per session: a dispatch's row is read on
 * the board of the session the dispatch names, and nowhere else.
 *
 * Run as an action root over two in-memory boards of one session-scoped
 * ledger, each holding the same task id, claimed, so an envelope can name
 * either session. The happy path across two real flows, through
 * `ctx.resources.at`, is `dispatch-cross-flow.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { DEFAULT_ORG_ID, defineFlow, handler } from "@flow-state-dev/core";
import type { JsonObject } from "@flow-state-dev/core";
import type { ActionCore, BlockContext, ResourceCollectionRef } from "@flow-state-dev/core/types";
import { runAction } from "@flow-state-dev/engine";
import { createInMemoryStores } from "@flow-state-dev/engine/host";
import { createMockModelResolver } from "@flow-state-dev/testing";
import { z } from "zod";
import {
  defineTaskCollection,
  getOrCreateTaskCollection,
  type Task,
  type TaskCollectionRef,
  type TaskWorkerInput,
} from "../../src/tasks";
import { taskLedgers, taskWorkerInputSchema } from "../../src/task-board";
import { createTaskGate } from "../../src/task-board/task-entry";
import { createFakeResourceCollection } from "../helpers";
import { heard } from "../fixtures/heard";

const LEDGER = "gate-ledger";
const USER_ID = "alice";

async function harness() {
  const declared = defineTaskCollection({ id: LEDGER, scope: "session" });
  const boards = new Map<string, ResourceCollectionRef<JsonObject>>();
  for (const session of ["conv-a", "conv-b"]) {
    boards.set(
      session,
      Object.assign(createFakeResourceCollection<JsonObject>(`${LEDGER}/**`), { config: declared }) as ResourceCollectionRef<JsonObject>
    );
  }
  const ctx = {
    emit: { data: () => undefined },
    resources: {},
    session: { identity: { type: "session", id: "s_parent", userId: USER_ID } },
    request: { identity: { type: "request", id: "r_parent" } },
  } as unknown as BlockContext;
  /** Session `session`'s board, as `ctx.resources.at({ session })` would hand it. */
  const at = (session: string, runCtx: BlockContext = ctx): Promise<TaskCollectionRef> =>
    getOrCreateTaskCollection({ ctx: runCtx, backing: "resource", collectionId: LEDGER, collection: boards.get(session)!, session });

  for (const session of ["conv-a", "conv-b"]) {
    const ref = await at(session);
    await ref.createTask({ id: "t1", goal: `do it for ${session}`, assignee: "work", input: {} });
    await ref.claim("drain", { leaseDurationMs: 60_000 });
  }

  const ran: string[] = [];
  const worker = handler({
    name: "gate-worker",
    inputSchema: taskWorkerInputSchema,
    outputSchema: z.object({ on: z.string() }),
    execute: (input: TaskWorkerInput) => {
      ran.push(input.goal);
      return { on: input.goal };
    },
  });

  const flowFor = (gate: ReturnType<typeof taskLedgers>["gate"]) => {
    const entry = gate({ block: worker } as unknown as ActionCore, "work");
    return defineFlow({ internal: { actions: { ...heard } }, kind: "gate-flow", actions: { work: entry } } as never)({ id: "gate-flow" });
  };
  const runStores = createInMemoryStores();
  /** Dispatch `rowOf`'s claim identity, naming `named` as the board's session. */
  const run = async (flow: ReturnType<typeof flowFor>, rowOf: string, named: string | undefined, boardId = LEDGER) => {
    const row = (await at(rowOf)).get("t1") as Task;
    return runAction({
      orgId: DEFAULT_ORG_ID,
      flow,
      actionName: "work",
      input: {
        boardId,
        assignee: "work",
        taskId: "t1",
        attempt: row.attempts,
        createdAt: row.createdAt,
        incarnationId: row.incarnationId,
        ...(named !== undefined ? { session: named } : {}),
        payload: { taskId: "t1", goal: row.goal, attempts: row.attempts, input: {} },
      },
      userId: USER_ID,
      sessionId: `s_child_${Math.random()}`,
      stores: runStores,
      runtimeConfig: { modelResolver: createMockModelResolver({}) },
    });
  };
  const row = async (session: string) => (await at(session)).get("t1") as Task;
  return { at, ran, flowFor, run, row };
}

describe("a task entry served by a ledger kept per session (taskLedgers)", () => {
  const bySession = (h: Awaited<ReturnType<typeof harness>>, seen: Array<string | undefined> = []) =>
    h.flowFor(
      taskLedgers({
        name: "door",
        resolve: async (_id, ctx, session) => {
          seen.push(session);
          return session === undefined ? undefined : h.at(session, ctx);
        },
      }).gate
    );

  it("reads and settles the row on the board of the session the dispatch names, and only there", async () => {
    const h = await harness();
    const seen: Array<string | undefined> = [];
    const result = await h.run(bySession(h, seen), "conv-b", "conv-b");
    expect(result.error).toBeUndefined();
    expect(seen[0]).toBe("conv-b");
    expect(h.ran).toEqual(["do it for conv-b"]);
    expect((await h.row("conv-b")).status).toBe("completed");
    expect((await h.row("conv-a")).status).toBe("in_progress");
  });

  it("fails the claim check when the dispatch names another of the user's sessions", async () => {
    const h = await harness();
    // conv-a's claim, sent to conv-b's row of the same task id.
    await h.run(bySession(h), "conv-a", "conv-b");
    expect(h.ran).toEqual([]);
    for (const session of ["conv-a", "conv-b"]) {
      const row = await h.row(session);
      expect(row.status).toBe("in_progress");
      expect(row.run).toBeUndefined();
    }
  });

  it("refuses a resolver that answers with another session's board before reading a row", async () => {
    const h = await harness();
    const flow = h.flowFor(taskLedgers({ name: "door", resolve: async (_id, ctx) => h.at("conv-b", ctx) }).gate);
    const result = await h.run(flow, "conv-a", "conv-a");
    expect(JSON.stringify(result.error ?? result.output ?? "")).toMatch(/resolver answered with/);
    expect(h.ran).toEqual([]);
    expect((await h.row("conv-b")).run).toBeUndefined();
  });

  it("refuses a dispatch an older release sent, naming a partition, by name", async () => {
    const h = await harness();
    const filed = await h.row("conv-a");
    const result = await runAction({
      orgId: DEFAULT_ORG_ID,
      flow: bySession(h),
      actionName: "work",
      input: { boardId: LEDGER, assignee: "work", taskId: "t1", attempt: filed.attempts, createdAt: filed.createdAt, partition: "conv-a#0", payload: {} },
      userId: USER_ID,
      sessionId: "s_child_old",
      stores: createInMemoryStores(),
      runtimeConfig: { modelResolver: createMockModelResolver({}) },
    }).catch((error: Error) => ({ error }));
    expect(JSON.stringify((result as { error?: unknown }).error ?? "", Object.getOwnPropertyNames((result as { error?: object }).error ?? {}))).toMatch(
      /names a partition/
    );
    expect(h.ran).toEqual([]);
  });
});

describe("a board's own gate over a ledger kept per session", () => {
  const boardGate = (h: Awaited<ReturnType<typeof harness>>, perSession: boolean) =>
    h.flowFor(
      createTaskGate({
        name: "board",
        boardId: LEDGER,
        // Never the right answer in a child: it names the child's own board.
        collection: async () => {
          throw new Error("the gate resolved the board through the child's own context");
        },
        ...(perSession ? { collectionInSession: (ctx, session) => h.at(session, ctx) } : {}),
        onError: "skip",
      })
    );

  it("reads the row on the dispatch's session's board, never through the child's own context", async () => {
    const h = await harness();
    const result = await h.run(boardGate(h, true), "conv-a", "conv-a");
    expect(result.error).toBeUndefined();
    expect(h.ran).toEqual(["do it for conv-a"]);
    expect((await h.row("conv-a")).status).toBe("completed");
    expect((await h.row("conv-b")).status).toBe("in_progress");
  });

  it("is refused when a board kept per session gets a dispatch naming no session", async () => {
    const h = await harness();
    const result = await h.run(boardGate(h, true), "conv-a", undefined);
    expect(JSON.stringify(result.error ?? result.output ?? "")).toMatch(/names none/);
    expect(h.ran).toEqual([]);
  });

  it("is refused when the dispatch names a session for a board that keeps no board per session", async () => {
    const h = await harness();
    const result = await h.run(boardGate(h, false), "conv-a", "conv-a");
    expect(JSON.stringify(result.error ?? result.output ?? "")).toMatch(/keeps no board per session/);
    expect(h.ran).toEqual([]);
  });
});
