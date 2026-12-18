/**
 * A sub-task names its parent one way, `parent`, and anyone reads a task's
 * tree with `listTasks({ under })`. One link means one answer to "what is
 * under this task?": a tree read that misses a child, or lists a stranger,
 * shows a person the wrong work under a task.
 */
import { describe, expect, it } from "vitest";
import { runForTest } from "@flow-state-dev/testing";
import { createTaskToolsMixin } from "../../src/skills/task-tools-mixin";
import { buildDelegationCtx, ownStateResolver, BOARD_FIELD } from "./delegation-ctx";
import { getOrCreateTaskCollection } from "../../src/tasks";
import type { GeneratorTool } from "@flow-state-dev/core";

const taskTools = createTaskToolsMixin(ownStateResolver);

function findTool(name: string): GeneratorTool {
  const presetDefs = (taskTools as unknown as { __presetDefs?: { tools?: { controlTools?: unknown } } }).__presetDefs;
  const list = presetDefs?.tools?.controlTools;
  const tools = (typeof list === "function" ? list({}) : (list ?? [])) as GeneratorTool[];
  const tool = tools.find((t) => t.config?.name === name);
  if (!tool) throw new Error(`tool not found: ${name}`);
  return tool;
}

const now = Date.now();
const task = (id: string, extra: Record<string, unknown> = {}) => ({ id, goal: id, status: "queued", attempts: 0, createdAt: now, updatedAt: now, ...extra });

/** A three-level tree under `root`, a sibling tree under `other`, and a loose task. */
const tree = {
  root: task("root", { status: "running", attempts: 1 }),
  a: task("a", { parent: "root" }),
  b: task("b", { parent: "root", status: "running", attempts: 1 }),
  b1: task("b1", { parent: "b" }),
  other: task("other"),
  o1: task("o1", { parent: "other" }),
  loose: task("loose"),
};

describe("listTasks({ under })", () => {
  it("answers the task's whole tree, every level, and nothing outside it", async () => {
    const { ctx } = buildDelegationCtx({ preTasks: structuredClone(tree), self: false });
    const result = (await runForTest(findTool("listTasks"), { under: "root" }, ctx)) as { ok: true; tasks: Array<{ id: string; parent?: string }> };
    expect(result.tasks.map((t) => t.id).sort()).toEqual(["a", "b", "b1"]);
    // Each row says which task it is under, so a reader can draw the tree from the list.
    expect(Object.fromEntries(result.tasks.map((t) => [t.id, t.parent]))).toEqual({ a: "root", b: "root", b1: "b" });
  });

  it("answers an empty tree for a task with nothing under it", async () => {
    const { ctx } = buildDelegationCtx({ preTasks: structuredClone(tree), self: false });
    const result = (await runForTest(findTool("listTasks"), { under: "loose" }, ctx)) as { ok: true; tasks: unknown[] };
    expect(result.tasks).toEqual([]);
  });
});

describe("createTask({ parent })", () => {
  it("files the task under a task on the same board", async () => {
    const { ctx } = buildDelegationCtx({ preTasks: structuredClone(tree), self: false });
    const result = (await runForTest(findTool("createTask"), { goal: "more", parent: "b" }, ctx)) as { ok: boolean; taskId: string };
    expect(result.ok).toBe(true);
    const board = (ctx as unknown as { parent: { state: Record<string, Record<string, { parent?: string }>> } }).parent.state[BOARD_FIELD]!;
    expect(board[result.taskId]?.parent).toBe("b");
  });

  it("refuses a parent that is not on the board, and files nothing", async () => {
    const { ctx } = buildDelegationCtx({ preTasks: structuredClone(tree), self: false });
    const result = (await runForTest(findTool("createTask"), { goal: "more", parent: "nowhere" }, ctx)) as { ok: boolean; error?: string };
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/nowhere/);
    const board = (ctx as unknown as { parent: { state: Record<string, Record<string, unknown>> } }).parent.state[BOARD_FIELD]!;
    expect(Object.keys(board).sort()).toEqual(Object.keys(tree).sort());
  });
});

describe("a parent ends after its children", () => {
  it("refuses to complete a task while a task under it is open, naming the child", async () => {
    const { ctx } = buildDelegationCtx({ preTasks: structuredClone(tree), self: false });
    const ref = await ownStateResolver(ctx as never);
    const outcome = await ref!.complete("b", "done early");
    expect(outcome).toMatchObject({ outcome: "declined", reason: "children-open" });
    expect(ref!.get("b")?.status).toBe("running");
  });

  it("completes it once every child has ended", async () => {
    const { ctx } = buildDelegationCtx({ preTasks: { ...structuredClone(tree), b1: task("b1", { parent: "b", status: "done", completedAt: now }) }, self: false });
    const ref = await ownStateResolver(ctx as never);
    const outcome = await ref!.complete("b", "all in");
    expect(outcome.outcome).toBe("recorded");
  });
});

describe("the collection's parent filter", () => {
  it("lists one level: the tasks directly under a task", async () => {
    const { ctx } = buildDelegationCtx({ preTasks: structuredClone(tree), self: false });
    const ref = await ownStateResolver(ctx as never);
    expect(ref!.list({ parent: "root" }).map((t) => t.id).sort()).toEqual(["a", "b"]);
    void getOrCreateTaskCollection;
  });
});
