/**
 * A cancel of a row stored under a status the board no longer knows, through `updateTask`.
 *
 * Every write refuses such a row by its old word (`unknown-status`), a cancel included, so a
 * person had no way to clear it but editing the store by hand. A person's or an app's cancel,
 * through the board's public action, discards it instead: the row goes with the holds and wait
 * slot kept on it, and its old status is never read as a new one. A model's own cancel keeps the
 * refusal: a model doesn't remove rows.
 */
import { describe, expect, it } from "vitest";
import { runForTest } from "@flow-state-dev/testing";
import type { JsonObject } from "@flow-state-dev/core";
import type { GeneratorTool } from "@flow-state-dev/core";
import { createTaskToolsMixin, taskToolActions } from "../../src/skills/task-tools-mixin";
import { taskToolSuffix } from "../../src/skills/task-tool-suffix";
import type { TaskCollectionRef } from "../../src/tasks";
import { createResourceBackedTaskCollection } from "../../src/tasks/collection/resource-backed";
import { createFakeResourceCollection } from "../helpers";
import { buildDelegationCtx } from "./delegation-ctx";

/** A board holding one row from before the rename, with a pull-request wait on it, and one current row. */
async function boardWithAnOldTask(): Promise<TaskCollectionRef> {
  const store = createFakeResourceCollection();
  await store.create("old", {
    id: "old",
    goal: "old",
    status: "in_progress",
    attempts: 1,
    createdAt: 1_000,
    updatedAt: 1_000,
    revision: 1,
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
  const board = await createResourceBackedTaskCollection({ collectionId: "tasks", collection: store });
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

describe("updateTask's cancel of a row under an old status", () => {
  it("through the board's public action, discards the row and leaves the others", async () => {
    const board = await boardWithAnOldTask();
    const { ctx } = buildDelegationCtx({ self: false });

    const result = await runForTest(publicUpdate(board), { id: "old", status: "cancelled" }, ctx);

    expect(result).toEqual({ ok: true });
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
});
