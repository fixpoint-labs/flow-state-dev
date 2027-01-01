// FIX-2522; epic FIX-2516 ER-7.
/**
 * A task filed during a turn carries that turn's files in its brief.
 * `createTask` keeps a copy of every one of the turn's
 * files through the engine's keeper (`keepAttachmentsForUser`) and files the
 * copies on the row, so the row's files are not the turn's: deleting the
 * conversation can't take the brief's images. Every run of the task is handed
 * them (`packWorkerInput`), and they are fixed once it starts, as `context` is.
 *
 * The keeper here is a stub under the engine's symbol slot; the engine's own
 * copy is `engine/test/blobs/user-kept-attachments.test.ts`.
 */
import { describe, expect, it } from "vitest";
import { runForTest } from "@flow-state-dev/testing";
import type { GeneratorTool } from "@flow-state-dev/core";
import { toBlobRef } from "@flow-state-dev/core/attachments";
import { USER_ATTACHMENT_SEAM } from "@flow-state-dev/core/internal";
import type { FileContent } from "@flow-state-dev/core/items";
import type { BlockContext } from "@flow-state-dev/core/types";
import { getOrCreateTaskCollection, lockedFields, TASK_FIELD_RULES, type TaskCollectionRef } from "../../src/tasks";
import { taskToolsForTurn, type AssigneeRoster } from "../../src/skills/task-tools-mixin";
import { packWorkerInput } from "../../src/task-board/blocks/worker-step";
import { createFakeSequencerState } from "../helpers";

const shot: FileContent = { type: "file", mediaType: "image/png", filename: "bug.png", data: toBlobRef("b_turnshot0001") };

/**
 * A turn's context: its files, and a keeper that copies each under a new id
 * (or fails, or is absent). `replay` makes it one generator tool call, `callId`,
 * whose `runOnce` record is `memo`: share the memo to replay the call.
 */
function turnCtx(
  attachments: FileContent[],
  keeper: "copies" | "fails" | "none" = "copies",
  replay?: { memo: Map<string, unknown>; callId: string },
) {
  const kept: FileContent[][] = [];
  /** What the keeper was asked to drop again, call by call. */
  const discarded: FileContent[][] = [];
  const ctx = {
    ...(replay === undefined
      ? {}
      : {
          _blockIdentity: {
            blockName: "createTask",
            blockInstanceId: `req_1:root/step[0]/tool[createTask][0%3A${replay.callId}]:0`,
          },
          runOnce: async <T>(key: string, fn: () => Promise<T>): Promise<T> => {
            if (replay.memo.has(key)) return replay.memo.get(key) as T;
            const value = await fn();
            replay.memo.set(key, value);
            return value;
          },
        }),
    emit: { data: () => undefined },
    session: { identity: { type: "session", id: "s_1", userId: "alice" } },
    request: { identity: { type: "request", id: "r_1" }, attachments },
    ...(keeper === "none"
      ? {}
      : {
          [USER_ATTACHMENT_SEAM]: {
            keep: async (files: ReadonlyArray<FileContent>) => {
              if (keeper === "fails") throw new Error("The disk is full.");
              const copies = files.map((file, i) => ({ ...file, data: toBlobRef(`b_kept${kept.length}${i}0000`) }));
              kept.push(copies);
              return copies;
            },
            discard: async (files: ReadonlyArray<FileContent>) => {
              discarded.push([...files]);
            },
          },
        }),
  } as unknown as BlockContext;
  return { ctx, kept, discarded };
}

const board = (caps: { maxTotalTasks?: number; maxEnqueuedTasks?: number } = {}) =>
  getOrCreateTaskCollection({
    ctx: turnCtx([]).ctx,
    backing: "state",
    state: createFakeSequencerState<Record<string, unknown>>({ tasks: {} }),
    collectionId: "desk",
    ...caps,
  });

const roster: AssigneeRoster = { has: (name) => name === "writer", describe: () => "writer" };

function createTask(collection: TaskCollectionRef): GeneratorTool {
  const tools = taskToolsForTurn(async () => collection, roster, { dispatches: true })({});
  return tools.find((t) => (t as { name?: string }).name === "createTask")!;
}

type Result = { ok: boolean; taskId?: string; error?: string };

describe("a task filed during a turn", () => {
  it("carries copies of every one of the turn's files, not the turn's own references", async () => {
    const collection = await board();
    const other: FileContent = { type: "file", mediaType: "image/jpeg", data: toBlobRef("b_turnshot0002") };
    const { ctx, kept } = turnCtx([shot, other]);
    const result = (await runForTest(createTask(collection) as never, { goal: "Fix the bug in the screenshot", assignee: "writer" } as never, ctx)) as Result;
    expect(result.ok).toBe(true);
    const task = collection.get(result.taskId!)!;
    expect(task.attachments).toEqual(kept[0]);
    expect(task.attachments?.map((f) => f.data)).not.toContain(shot.data);
    expect(task.attachments?.[0]).toMatchObject({ mediaType: "image/png", filename: "bug.png" });
  });

  it("hands them to every run, as the board packs the worker's input", async () => {
    const collection = await board();
    const { ctx, kept } = turnCtx([shot]);
    const result = (await runForTest(createTask(collection) as never, { goal: "Fix it", assignee: "writer" } as never, ctx)) as Result;
    const task = collection.get(result.taskId!)!;
    expect((await packWorkerInput(task, collection)).attachments).toEqual(kept[0]);
  });

  it("keeps nothing, and files no field, for a turn with no files", async () => {
    const collection = await board();
    const { ctx, kept } = turnCtx([]);
    const result = (await runForTest(createTask(collection) as never, { goal: "Fix it", assignee: "writer" } as never, ctx)) as Result;
    expect(kept).toEqual([]);
    expect(collection.get(result.taskId!)!.attachments).toBeUndefined();
  });

  it("is refused by name, and nothing filed, when the files can't be kept", async () => {
    for (const keeper of ["fails", "none"] as const) {
      const collection = await board();
      const { ctx } = turnCtx([shot], keeper);
      const result = (await runForTest(createTask(collection) as never, { goal: "Fix it", assignee: "writer" } as never, ctx)) as Result;
      expect(result.ok).toBe(false);
      expect(result.error).toMatch(/^task_files_not_kept: .*Nothing was filed\.$/);
      expect(collection.list()).toHaveLength(0);
    }
  });

  // A kept copy is owned, so nothing sweeps it: a filing the board refuses
  // must drop the copies it kept, or each refusal leaves files nobody reads.
  it("drops the copies it kept when the board refuses the filing, and keeps a filed task's", async () => {
    const collection = await board({ maxTotalTasks: 1 });
    const first = turnCtx([shot]);
    const filed = (await runForTest(createTask(collection) as never, { goal: "Fix it", assignee: "writer" } as never, first.ctx)) as Result;
    expect(filed.ok).toBe(true);
    expect(first.discarded).toEqual([]);

    const second = turnCtx([shot]);
    const refused = (await runForTest(createTask(collection) as never, { goal: "And this", assignee: "writer" } as never, second.ctx)) as Result;
    expect(refused.ok).toBe(false);
    expect(collection.list()).toHaveLength(1);
    expect(second.discarded).toEqual(second.kept);
    expect(collection.get(filed.taskId!)!.attachments).toEqual(first.kept[0]);
  });

  // A replay of a refused call (a retried block, a resumed request) must not
  // file the copies the refusal dropped: it answers as the first call did.
  it("refuses a replay of a refused filing the same way, after a slot frees, and names no dropped copy", async () => {
    const collection = await board({ maxEnqueuedTasks: 1 });
    const first = (await runForTest(createTask(collection) as never, { goal: "Fill the slot", assignee: "writer" } as never, turnCtx([]).ctx)) as Result;
    expect(first.ok).toBe(true);
    const memo = new Map<string, unknown>();
    const call = turnCtx([shot], "copies", { memo, callId: "c1" });
    const refused = (await runForTest(createTask(collection) as never, { goal: "Fix it", assignee: "writer" } as never, call.ctx)) as Result;
    expect(refused.ok).toBe(false);
    expect(call.discarded).toEqual(call.kept);

    await collection.cancel(first.taskId!);
    const replay = turnCtx([shot], "copies", { memo, callId: "c1" });
    const again = (await runForTest(createTask(collection) as never, { goal: "Fix it", assignee: "writer" } as never, replay.ctx)) as Result;
    expect(again).toEqual(refused);
    const dropped = call.kept.flat().map((file) => file.data);
    for (const task of collection.list()) expect(task.attachments?.map((file) => file.data) ?? []).not.toEqual(expect.arrayContaining(dropped));
  });

  it("takes no files from the model's input", async () => {
    const collection = await board();
    const { ctx } = turnCtx([]);
    const result = (await runForTest(
      createTask(collection) as never,
      { goal: "Fix it", assignee: "writer", attachments: [shot] } as never,
      ctx,
    )) as Result;
    expect(result).toMatchObject({ ok: false, error: expect.stringContaining("createTask takes no attachments") });
    expect(collection.list()).toEqual([]);
  });
});

// FIX-2522 D1.
describe("the brief's files are fixed when the task starts", () => {
  it("take context's rule, and no edit sets them", () => {
    expect(TASK_FIELD_RULES.attachments).toBe(TASK_FIELD_RULES.context);
    const base = { id: "t", goal: "g", createdAt: 1, updatedAt: 1 } as const;
    expect(lockedFields({ ...base, status: "queued", attempts: 0 }, ["attachments"])).toEqual([]);
    expect(lockedFields({ ...base, status: "queued", attempts: 1 }, ["attachments"])).toEqual(["attachments"]);
  });
});
