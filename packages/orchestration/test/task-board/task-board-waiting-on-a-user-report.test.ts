/**
 * A drain that stops on work waiting on a user reports "waiting-on-a-user".
 * A filed question and a midway ask reach that by different rungs; a failure
 * beside either still reports "blocked-by-failures".
 */
import { describe, expect, it } from "vitest";
import { handler } from "@flow-state-dev/core";
import { testBlock } from "@flow-state-dev/testing";
import { z } from "zod";
import type { Task, TaskCollectionRef, TaskInit, TaskWorker } from "../../src/tasks";
import { createStateBackedTaskCollection } from "../../src/tasks/collection/state-backed";
import { newBoardHold } from "../../src/tasks/collection/holds";
import { askMidway, taskBoard, taskWorkerInputSchema } from "../../src/task-board";
import { createBoardMetaCompleted } from "../../src/task-board/blocks/board-meta";
import { createFakeSequencerState } from "../helpers";

let seq = 0;

function freshCollection(): TaskCollectionRef {
  seq += 1;
  return createStateBackedTaskCollection({
    collectionId: `waiting-on-a-user-${seq}`,
    state: createFakeSequencerState<{ tasks: Record<string, unknown> }>({ tasks: {} }),
  });
}

/** Drain a one-worker board seeded with `initialTasks` and return the reason its completion item carries. */
async function drainReason(
  collection: TaskCollectionRef,
  initialTasks: TaskInit[],
  worker: TaskWorker
): Promise<{ terminationReason?: string; counts?: Record<string, number> }> {
  const board = taskBoard({
    name: `waiting-on-a-user-board-${seq}`,
    collection: () => collection,
    concurrency: 1,
    initialTasks,
    workers: worker,
  });
  const result = await testBlock(board.drain, { input: undefined });
  type MetaItem = { type?: string; dataType?: string; value?: { status?: string; terminationReason?: string; counts?: Record<string, number> } };
  const meta = (result.items as MetaItem[]).filter(
    (i) => i.type === "data" && i.dataType === "task-board-meta" && i.value?.status === "completed"
  );
  expect(meta).toHaveLength(1);
  return meta[0]!.value!;
}

/** A worker that settles every row it is handed, unless the row's goal says to ask or to fail. */
function workerFor(collection: TaskCollectionRef): TaskWorker {
  return handler({
    name: "waiting-on-a-user-worker",
    inputSchema: taskWorkerInputSchema,
    outputSchema: z.object({ done: z.boolean() }),
    execute: async (input, ctx) => {
      if (input.goal === "ask") {
        const asked = await askMidway(ctx, collection, [{ prompt: "Which date column?" }]);
        if (!asked.ok) throw new Error(`askMidway declined: ${asked.reason}`);
      }
      if (input.goal === "fail") throw new Error("this row fails");
      return { done: true };
    },
  }) as TaskWorker;
}

const QUESTION = { kind: "question" as const, prompt: "Which date column?" };

/** QUESTION as a stored open row hold, for rows written straight to the store. */
const STORED_QUESTION = {
  id: "q-1",
  actor: "user",
  openedAt: 1,
  source: { kind: "task", closedBy: [{ by: "answer" }] },
  ask: QUESTION,
};

describe("a drain stopped on a row waiting on a user", () => {
  it("reports waiting-on-a-user when the row was filed on a question", async () => {
    const collection = freshCollection();
    const meta = await drainReason(
      collection,
      [
        { id: "done", goal: "settle" },
        { id: "held", goal: "settle", questions: [QUESTION] },
      ],
      workerFor(collection)
    );
    expect(meta.terminationReason).toBe("waiting-on-a-user");
    expect(meta.counts).toMatchObject({ done: 1, waiting: 1 });
  });

  it("reports waiting-on-a-user when the row asked midway, though its lease is dropped", async () => {
    const collection = freshCollection();
    const meta = await drainReason(collection, [{ id: "midway", goal: "ask" }], workerFor(collection));
    expect(meta.terminationReason).toBe("waiting-on-a-user");
    expect(meta.counts).toMatchObject({ waiting: 1 });
  });

  it("counts a row that depends on the held one as waiting with it, since the answer releases both", async () => {
    const collection = freshCollection();
    const meta = await drainReason(
      collection,
      [
        { id: "held", goal: "settle", questions: [QUESTION] },
        { id: "after", goal: "settle", deps: ["held"] },
      ],
      workerFor(collection)
    );
    expect(meta.terminationReason).toBe("waiting-on-a-user");
  });

  it("still reports blocked-by-failures when a row failed beside the held one", async () => {
    const collection = freshCollection();
    const meta = await drainReason(
      collection,
      [
        { id: "held", goal: "settle", questions: [QUESTION] },
        { id: "broken", goal: "fail" },
      ],
      workerFor(collection)
    );
    expect(meta.counts).toMatchObject({ failed: 1 });
    expect(meta.terminationReason).toBe("blocked-by-failures");
  });
});

/**
 * The closure seed and the rung, on rows stored directly and read by the
 * completion block alone: an open hold says a user owes the row a turn;
 * nothing else does.
 */
describe("the completion reason over stored rows", () => {
  const NOW = 1_000_000;

  /** A collection at a fixed clock holding exactly `rows`, as stored. */
  async function storedCollection(rows: Record<string, unknown>[]): Promise<TaskCollectionRef> {
    seq += 1;
    const tasks = Object.fromEntries(
      rows.map((row) => [row.id as string, { goal: row.id, attempts: 1, deps: [], createdAt: 1, updatedAt: 1, ...row }])
    );
    return createStateBackedTaskCollection({
      collectionId: `waiting-on-a-user-stored-${seq}`,
      state: createFakeSequencerState<{ tasks: Record<string, unknown> }>({ tasks }),
      now: () => NOW,
    });
  }

  async function reasonOf(
    collection: TaskCollectionRef,
    runsElsewhere?: (task: Task) => boolean
  ): Promise<string | undefined> {
    const block = createBoardMetaCompleted({
      name: `waiting-on-a-user-meta-${seq}`,
      collection: async () => collection,
      collectionId: collection.collectionId,
      ...(runsElsewhere !== undefined ? { runsElsewhere } : {}),
    });
    const result = await testBlock(block, { input: [{ shouldContinue: false, reason: "blocked" }] });
    expect(result.error).toBeNull();
    type MetaItem = { type?: string; dataType?: string; value?: { terminationReason?: string } };
    return (result.items as MetaItem[]).find((i) => i.type === "data" && i.dataType === "task-board-meta")?.value
      ?.terminationReason;
  }

  it("reports waiting-on-a-user for a run stopped for a review, its lease dropped", async () => {
    // A review is a run's stop for a user, mirrored as a suspension hold;
    // the user's answer resumes it, so its lapsed lease is not abandonment.
    const collection = await storedCollection([
      {
        id: "reviewing",
        status: "waiting",
        leaseUntil: NOW - 1,
        holds: [
          {
            id: "susp-1",
            actor: "user",
            openedAt: 1,
            source: { kind: "suspension", requestId: "req-1", suspensionId: "susp-1" },
            ask: { kind: "review", prompt: "Review the draft?" },
          },
        ],
      },
    ]);
    expect(await reasonOf(collection)).toBe("waiting-on-a-user");
  });

  it("reports waiting-on-an-event for a row waiting only on an external wait (FIX-2578), never on a user", async () => {
    // A coding task waiting on its pull request: its lease is dropped and nobody is asked anything.
    const external = {
      id: "wait-1",
      actor: "system",
      openedAt: 1,
      source: { kind: "task", closedBy: [{ by: "event", event: "pull-request", key: "github.com/acme/app/7" }] },
      ask: { kind: "external", prompt: "Waiting on pull request #7." },
    };
    const collection = await storedCollection([{ id: "awaiting-merge", status: "waiting", holds: [external] }]);
    expect(await reasonOf(collection)).toBe("waiting-on-an-event");
    // A user's hold anywhere on the board still says the board waits on a user.
    const both = await storedCollection([
      { id: "awaiting-merge", status: "waiting", holds: [external] },
      { id: "held", status: "waiting", attempts: 0, holds: [STORED_QUESTION] },
    ]);
    expect(await reasonOf(both)).toBe("waiting-on-a-user");
  });

  it("reports dispatched for a dispatched row waiting on its children: a board's own hold is no event", async () => {
    // Its run waits between turns in its own session on work it filed; the children hold is the
    // board's bookkeeping, not something outside the board to wait for.
    const collection = await storedCollection([
      { id: "parent", status: "waiting", attempts: 1, assignee: "background", holds: [newBoardHold("children", 1)] },
    ]);
    const runsElsewhere = (task: Task): boolean => task.assignee === "background";
    expect(await reasonOf(collection, runsElsewhere)).toBe("dispatched");
  });

  it("reports blocked-by-failures for a running row with a lapsed lease and nothing open on it", async () => {
    // Abandoned: no hold, so nothing owes it a turn. The seed must not admit it.
    const collection = await storedCollection([{ id: "abandoned", status: "running", leaseUntil: NOW - 1 }]);
    expect(await reasonOf(collection)).toBe("blocked-by-failures");
  });

  it("reports blocked-by-failures for a row filed on a question whose dependency can never complete", async () => {
    // Answering releases the hold but not the dependency: an older build
    // could store a dep on a row that is not on the board.
    const collection = await storedCollection([
      {
        id: "held-on-missing",
        status: "waiting",
        attempts: 0,
        deps: ["missing"],
        holds: [STORED_QUESTION],
      },
    ]);
    expect(await reasonOf(collection)).toBe("blocked-by-failures");
  });

  it("reports blocked-by-failures for a row its filer holds, even with an open question on it", async () => {
    const collection = await storedCollection([
      {
        id: "held-status",
        status: "waiting",
        attempts: 0,
        holds: [STORED_QUESTION, newBoardHold("release", 1)],
      },
    ]);
    expect(await reasonOf(collection)).toBe("blocked-by-failures");
  });

  /** A row filed on one open question, as stored. */
  const questionRow = (id: string): Record<string, unknown> => ({
    id,
    status: "waiting",
    attempts: 0,
    holds: [STORED_QUESTION],
  });

  it("reports waiting-on-a-user, not blocked-by-failures, with a dispatched row beside the question row", async () => {
    // The question row is not dispatched, so `dispatched` cannot match here;
    // what this pins is that the dispatched row, going somewhere, does not
    // turn a board that waits on a user into a failure.
    const collection = await storedCollection([
      questionRow("asked"),
      { id: "background-work", status: "running", assignee: "background", leaseUntil: NOW + 60_000 },
    ]);
    const runsElsewhere = (task: Task): boolean => task.assignee === "background";
    expect(await reasonOf(collection, runsElsewhere)).toBe("waiting-on-a-user");
  });
});
