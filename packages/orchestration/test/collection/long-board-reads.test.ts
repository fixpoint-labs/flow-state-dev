/**
 * A durable board reads what its open work costs, however many finished tasks it holds: a request
 * reads the tasks in play, history a page at a time, and a finished task by id. Counted as the rows
 * the resource collection hands the board, so a whole-board read anywhere on the path fails here.
 * The store-level proof, on memory, SQLite and Postgres, is the goal check
 * `goals/task-board/a-long-board-loads-its-open-tasks`.
 */
import { describe, expect, it } from "vitest";
import type { JsonObject, ResourceCollectionRef, ResourceRef } from "@flow-state-dev/core/types";
import type { GeneratorTool } from "@flow-state-dev/core";
import { runForTest } from "@flow-state-dev/testing";
import { buildTaskTools, taskListEntriesFor } from "../../src/skills/task-tools-mixin";
import { ticketForClaim } from "../../src/tasks";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import { createFakeResourceCollection } from "../helpers";
import { buildDelegationCtx } from "../skills/delegation-ctx";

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

  /** A root whose finished child, and that child's finished child, are older than 60 newer finished tasks. */
  async function oldTree() {
    const backing = createFakeResourceCollection();
    const base = { attempts: 1, revision: 1 };
    await backing.create("a-root", { ...base, id: "a-root", goal: "root", status: "running", createdAt: 1, updatedAt: 1 });
    await backing.create("a-child", { ...base, id: "a-child", goal: "child", parent: "a-root", status: "done", output: 1, createdAt: 2, updatedAt: 2, completedAt: 2 });
    await backing.create("a-grandchild", { ...base, id: "a-grandchild", goal: "grandchild", parent: "a-child", status: "done", output: 1, createdAt: 3, updatedAt: 3, completedAt: 3 });
    // More finished work since than one history page holds, every key newer than the tree's.
    for (let n = 1; n <= 60; n += 1) {
      const id = `t-${String(n).padStart(4, "0")}`;
      await backing.create(id, { ...base, id, goal: id, status: "done", output: n, createdAt: 10 + n, updatedAt: 10 + n, completedAt: 10 + n });
    }
    const handle = Object.create(backing) as ResourceCollectionRef<JsonObject>;
    return createResourceBackedTaskCollection({ collectionId: "tasks", collection: handle, now: () => 10_000 });
  }
  const tree = [["a-child", "done"], ["a-grandchild", "done"]];

  it("lists a task's whole tree through the tool, finished tasks older than the history page included, and no cursor", async () => {
    const tasks = await oldTree();
    const listTasks = buildTaskTools(async () => tasks).find((t) => (t as { config?: { name?: string } }).config?.name === "listTasks") as GeneratorTool;
    const { ctx } = buildDelegationCtx({ self: false });
    const result = (await runForTest(listTasks, { under: "a-root" }, ctx)) as { ok: true; tasks: Array<{ id: string; status: string }>; next?: string };
    // The tree is the root's only work: a read that drops it tells a reader nothing was done under it.
    expect(result.tasks.map((t) => [t.id, t.status]).sort()).toEqual(tree);
    // The tree comes whole. A cursor here would lead to the board's history, which is not under the root.
    expect(result.next).toBeUndefined();
  });

  it("lists the same tree through the task-list view", async () => {
    const tasks = await oldTree();
    const listed = await taskListEntriesFor("tasks", tasks, { under: "a-root" }, undefined);
    expect(listed.map((t) => [t.id, t.status]).sort()).toEqual(tree);
  });
});

describe("a durable board's later requests", () => {
  it("add a dependency on a finished task the request hasn't read", async () => {
    const backing = createFakeResourceCollection();
    const first = await createResourceBackedTaskCollection({ collectionId: "tasks", collection: backing, now: () => 1 });
    await first.createTask({ id: "earlier", goal: "earlier" });
    const claimed = (await first.claim("w"))!;
    await first.complete(claimed.id, "done", { claim: ticketForClaim("tasks", claimed) });
    await first.createTask({ id: "later", goal: "later", held: true });
    // A later request: the board reads the tasks in play, so `earlier` is not among them.
    const tasks = await createResourceBackedTaskCollection({ collectionId: "tasks", collection: Object.create(backing) as ResourceCollectionRef<JsonObject>, now: () => 2 });
    expect(tasks.get("earlier")).toBeUndefined();
    expect((await tasks.patchSettings!("later", { deps: ["earlier"] })).outcome).toBe("recorded");
    expect(tasks.get("later")?.deps).toEqual(["earlier"]);
  });
});

describe("getTask on a durable board", () => {
  it("shows a finished task's latest follow-up, read by index rather than the board", async () => {
    const backing = createFakeResourceCollection();
    const base = { attempts: 1, revision: 1 };
    await backing.create("a-root", { ...base, id: "a-root", goal: "root", status: "done", output: "first", createdAt: 1, updatedAt: 1, completedAt: 1 });
    await backing.create("a-again", { ...base, id: "a-again", goal: "again", followUpOf: "a-root", status: "done", output: "second", createdAt: 2, updatedAt: 2, completedAt: 2 });
    const tasks = await createResourceBackedTaskCollection({ collectionId: "tasks", collection: Object.create(backing) as ResourceCollectionRef<JsonObject>, now: () => 10 });
    const getTask = buildTaskTools(async () => tasks).find((t) => (t as { config?: { name?: string } }).config?.name === "getTask") as GeneratorTool;
    const { ctx } = buildDelegationCtx({ self: false });
    const result = (await runForTest(getTask, { id: "a-root" }, ctx)) as { ok: true; task: { current?: { id: string; output?: unknown } } };
    // A reader of the first task is told its result moved on: without the follow-up, it reads the stale one.
    expect(result.task.current?.id).toBe("a-again");
  });
});
