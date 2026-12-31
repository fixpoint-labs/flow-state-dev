/**
 * A cancel of a row stored under a status the board no longer knows, through `updateTask`.
 *
 * Every status, claim, settings and hold write refuses such a row by its old word
 * (`unknown-status`), a cancel included, so a person had no way to clear it but editing the store
 * by hand. A person's or an app's cancel, through the board's public action, discards it instead:
 * the row goes with the holds and wait slot kept on it, and its old status is never read as a new
 * one. A model's own cancel keeps the refusal: a model doesn't remove rows. And the discard is a
 * delete, so it reaches only a caller who reaches the row, as a retry does.
 */
import { describe, expect, it } from "vitest";
import { runForTest } from "@flow-state-dev/testing";
import type { JsonObject } from "@flow-state-dev/core";
import type { GeneratorTool } from "@flow-state-dev/core";
import type { ResourceCollectionRef, ResourceRef } from "@flow-state-dev/core/types";
import { createTaskToolsMixin, taskToolActions } from "../../src/skills/task-tools-mixin";
import { taskToolSuffix } from "../../src/skills/task-tool-suffix";
import type { TaskCollectionRef } from "../../src/tasks";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import { isTaskStatus } from "../../src/tasks/schema/task-status";
import { createFakeResourceCollection } from "../helpers";
import { buildDelegationCtx } from "./delegation-ctx";

/**
 * A store that refuses to write back a row under a status the task schema doesn't know, as a real
 * store's schema check does on every write. Reading it is fine; writing it back is not.
 */
function refusingOldStatusWrites(store: ResourceCollectionRef<JsonObject>): ResourceCollectionRef<JsonObject> {
  const guard = (ref: ResourceRef<JsonObject>): ResourceRef<JsonObject> =>
    new Proxy(ref, {
      get(target, key, receiver) {
        if (key !== "updateState") return Reflect.get(target, key, receiver);
        return async (updater: (state: JsonObject) => unknown) =>
          target.updateState(async (state) => {
            const next = (await updater(state)) as JsonObject;
            if (!isTaskStatus(String(next.status))) throw new Error(`validation_error: status "${String(next.status)}"`);
            return next;
          });
      },
    });
  const wrap = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(wrap);
    if (value !== null && typeof value === "object" && "updateState" in value) return guard(value as ResourceRef<JsonObject>);
    if (value !== null && typeof value === "object" && "entries" in value) {
      const page = value as { entries: unknown[] };
      return { ...page, entries: page.entries.map(wrap) };
    }
    return value;
  };
  return new Proxy(store, {
    get(target, key, receiver) {
      const member = Reflect.get(target, key, receiver);
      if (typeof member !== "function") return member;
      return async (...args: unknown[]) => wrap(await (member as (...a: unknown[]) => unknown).apply(target, args));
    },
  });
}

/** A board holding one row from before the rename, with a pull-request wait on it, and one current row. */
async function boardWithAnOldTask(owner: Record<string, unknown> = {}, seeded: JsonObject[] = []): Promise<TaskCollectionRef> {
  const store = createFakeResourceCollection();
  for (const task of seeded) await store.create(String(task.id), task);
  await store.create("old", {
    id: "old",
    goal: "old",
    status: "in_progress",
    attempts: 1,
    createdAt: 1_000,
    updatedAt: 1_000,
    revision: 1,
    ...owner,
    holds: [
      {
        id: "pr",
        actor: "system",
        openedAt: 1,
        source: { kind: "task", closedBy: [{ by: "event", event: "pull-request", key: "github.com/o/r#7" }] },
        ask: { kind: "question", prompt: "Waiting on its pull request" },
      },
    ],
  } as JsonObject);
  const board = await createResourceBackedTaskCollection({ collectionId: "tasks", collection: refusingOldStatusWrites(store) });
  await board.createTask({ id: "live", goal: "live" });
  return board;
}

function modelsTool(board: TaskCollectionRef): GeneratorTool {
  const mixin = createTaskToolsMixin(async () => board) as unknown as {
    __presetDefs?: { tools?: { controlTools?: unknown } };
  };
  const list = mixin.__presetDefs?.tools?.controlTools;
  const tools = (typeof list === "function" ? list({}) : (list ?? [])) as GeneratorTool[];
  return tools.find((tool) => tool.config?.name === "updateTask")!;
}

const publicUpdate = (board: TaskCollectionRef) =>
  taskToolActions("tasks", async () => board)[`updateTask_${taskToolSuffix("tasks")}`]!.block as never;

/** A request context whose verified caller is `identity` (the test context's is user `u1`). */
function callerCtx(identity: { userId: string; orgId?: string }) {
  const { ctx } = buildDelegationCtx({ self: false });
  (ctx as unknown as { request: { identity: Record<string, unknown> } }).request.identity = { id: "r1", ...identity };
  return ctx;
}

describe("updateTask's cancel of a row under an old status", () => {
  it("through the board's public action, discards the row and leaves the others", async () => {
    const board = await boardWithAnOldTask();
    const { ctx } = buildDelegationCtx({ self: false });

    const result = await runForTest(publicUpdate(board), { id: "old", status: "cancelled" }, ctx);

    expect(result).toEqual({ ok: true, discarded: true });
    expect(board.get("old")).toBeUndefined();
    expect(board.list().map((task) => task.id)).toEqual(["live"]);
    expect(board.get("live")?.status).toBe("queued");
  });

  it("through a model's tool, is still refused by the old word, and the row stays as stored", async () => {
    const board = await boardWithAnOldTask();
    const { ctx } = buildDelegationCtx({ self: false });

    const result = await runForTest(modelsTool(board), { id: "old", status: "cancelled" }, ctx);

    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("(unknown-status)") });
    expect(board.get("old")?.status).toBe("in_progress");
  });

  it("through the public action, still cancels a row under a current status", async () => {
    const board = await boardWithAnOldTask();
    const { ctx } = buildDelegationCtx({ self: false });

    await runForTest(publicUpdate(board), { id: "live", status: "cancelled" }, ctx);

    expect(board.get("live")?.status).toBe("cancelled");
  });

  // No cascade: the old row never ended. The open tasks left waiting on it are named instead, for the person to cancel.
  it("names the open tasks that depend on the discarded row, and leaves them as they are", async () => {
    const after = { id: "after", goal: "after", status: "queued", deps: ["old"], attempts: 0, createdAt: 2_000, updatedAt: 2_000, revision: 1 };
    const board = await boardWithAnOldTask({}, [after]);
    const { ctx } = buildDelegationCtx({ self: false });

    const result = await runForTest(publicUpdate(board), { id: "old", status: "cancelled" }, ctx);

    expect(result).toEqual({ ok: true, discarded: true, stranded: ["after"] });
    expect(board.get("after")?.status).toBe("queued");
  });

  // A delete reaches only the row's own caller: another user in its org, or another org, is
  // answered as if there were no such task, and the row stays.
  describe("on a row filed by alice in org acme", () => {
    const alices = { createdBy: "alice", filedUnder: { orgId: "acme" } };

    it("is discarded for alice", async () => {
      const board = await boardWithAnOldTask(alices);
      const result = await runForTest(publicUpdate(board), { id: "old", status: "cancelled" }, callerCtx({ userId: "alice", orgId: "acme" }));
      expect(result).toEqual({ ok: true, discarded: true });
      expect(board.get("old")).toBeUndefined();
    });

    it.each([
      ["bob, in the same org", { userId: "bob", orgId: "acme" }],
      ["mallory, in another org", { userId: "alice", orgId: "globex" }],
    ])("is not found for %s, and stays", async (_who, identity) => {
      const board = await boardWithAnOldTask(alices);
      const result = await runForTest(publicUpdate(board), { id: "old", status: "cancelled" }, callerCtx(identity));
      expect(result).toMatchObject({ ok: false, error: expect.stringContaining("task_not_found") });
      expect(board.get("old")?.status).toBe("in_progress");
    });
  });
});
