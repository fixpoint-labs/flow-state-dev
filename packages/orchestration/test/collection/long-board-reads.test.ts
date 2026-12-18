/**
 * A durable board reads what its open work costs, however many finished tasks it holds: a request
 * reads the tasks in play, history a page at a time, and a finished task by id. Counted as the rows
 * the resource collection hands the board, so a whole-board read anywhere on the path fails here.
 * The store-level proof, on memory, SQLite and Postgres, is the goal check
 * `goals/task-board/a-long-board-loads-its-open-tasks`.
 */
import { describe, expect, it } from "vitest";
import type { JsonObject, ResourceCollectionRef, ResourceRef } from "@flow-state-dev/core/types";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import { createFakeResourceCollection } from "../helpers";

const FINISHED = 500;
const OPEN = 5;

/** A store holding `FINISHED` done tasks and `OPEN` queued ones, as an earlier request left it. */
async function longBoard() {
  const backing = createFakeResourceCollection();
  const id = (n: number) => `t-${String(n).padStart(4, "0")}`;
  for (let n = 1; n <= FINISHED + OPEN; n += 1) {
    const done = n <= FINISHED;
    await backing.create(id(n), {
      id: id(n),
      goal: `task ${n}`,
      status: done ? "done" : "queued",
      attempts: done ? 1 : 0,
      createdAt: n,
      updatedAt: n,
      revision: 1,
      ...(done ? { completedAt: n, output: n } : {}),
    });
  }
  // A later request's handle on the store: the board reads it afresh, through these counts.
  const handle = Object.create(backing) as ResourceCollectionRef<JsonObject>;
  const read = { rows: 0, finished: 0, whole: 0 };
  const tally = (refs: readonly ResourceRef<JsonObject>[]) => {
    read.rows += refs.length;
    read.finished += refs.filter((ref) => ref.state.status === "done").length;
  };
  handle.findBy = async (index, value) => {
    const refs = await backing.findBy(index, value);
    tally(refs);
    return refs;
  };
  handle.findPage = async (index, value, page) => {
    const found = await backing.findPage(index, value, page);
    tally(found.entries);
    return found;
  };
  handle.getOptional = async (key) => {
    const ref = await backing.getOptional(key);
    if (ref !== undefined) tally([ref]);
    return ref;
  };
  handle.list = async (prefix) => {
    read.whole += 1;
    const refs = await backing.list(prefix);
    tally(refs);
    return refs;
  };
  const reset = () => Object.assign(read, { rows: 0, finished: 0, whole: 0 });
  return { handle, read, reset, id };
}

describe("a durable board with a long history", () => {
  it("opens and dispatches reading only its open tasks", async () => {
    const { handle, read, id } = await longBoard();
    const tasks = await createResourceBackedTaskCollection({ collectionId: "tasks", collection: handle, now: () => 10_000 });
    expect(read).toEqual({ rows: OPEN, finished: 0, whole: 0 });
    expect((await tasks.claim("w"))?.id).toBe(id(FINISHED + 1));
    expect(read.finished).toBe(0);
    expect(read.whole).toBe(0);
  });

  it("reads history a page at a time, newest first, with a cursor to the next", async () => {
    const { handle, read, reset, id } = await longBoard();
    const tasks = await createResourceBackedTaskCollection({ collectionId: "tasks", collection: handle, now: () => 10_000 });
    reset();
    const first = await tasks.listPage!(undefined, { limit: 20 });
    expect(first.tasks.map((task) => task.id)).toEqual(Array.from({ length: 20 }, (_v, i) => id(FINISHED - i)));
    expect(first.next).toBeDefined();
    expect(read).toEqual({ rows: 20, finished: 20, whole: 0 });
    const second = await tasks.listPage!(undefined, { limit: 20, cursor: first.next });
    expect(second.tasks[0]?.id).toBe(id(FINISHED - 20));
    // A page is bounded: past the cap is refused, never read.
    await expect(tasks.listPage!(undefined, { limit: 201 })).rejects.toThrow();
  });

  it("reads a finished task by id as one read", async () => {
    const { handle, read, reset, id } = await longBoard();
    const tasks = await createResourceBackedTaskCollection({ collectionId: "tasks", collection: handle, now: () => 10_000 });
    reset();
    expect(tasks.get(id(7))).toBeUndefined();
    expect((await tasks.getCommitted!(id(7)))?.status).toBe("done");
    expect(read).toEqual({ rows: 1, finished: 1, whole: 0 });
    // Read once, the board answers it.
    expect(tasks.get(id(7))?.status).toBe("done");
  });
});
