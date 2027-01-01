/**
 * A state-backed board on sequencer state that holds one task under a removed status.
 *
 * The sequencer checkpoints its state at each step boundary, and only after the state passes the
 * sequencer's state schema. With `tasks: z.record(z.string(), taskSchema)` one old task fails
 * that parse, so the checkpoint is skipped and the board is not restored on resume. Declared as
 * `z.unknown()` values, as the task board's own schema does, the checkpoint is written and the old
 * task stays as stored.
 *
 * The old task is written into the sequencer's state by the first step, as an earlier release
 * left it in a checkpoint.
 */
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { handler, sequencer } from "@flow-state-dev/core";
import { testBlock } from "@flow-state-dev/testing";
import { taskBoardStateSchema } from "../../src/task-board/schemas";
import { getOrCreateTaskCollection, taskSchema } from "../../src/tasks";

const stored = { attempts: 0, createdAt: 1_000, updatedAt: 1_000, revision: 1 };
const currentTask = { ...stored, id: "current", goal: "current", status: "queued" };
/** A status from before the rename: what an earlier release left on disk. */
const oldTask = { ...stored, id: "old", goal: "old", status: "in_progress" };

/** Runs the board and returns its output and the checkpoint writes the sequencer skipped. */
async function runBoard(stateSchema: z.ZodTypeAny) {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const seed = handler({
    name: "seed",
    inputSchema: z.any(),
    outputSchema: z.any(),
    sequencerStateSchema: stateSchema,
    execute: async (_input, ctx) => {
      await ctx.sequencer!.setState({ tasks: { current: currentTask, old: oldTask } });
      return undefined;
    }
  });
  const read = handler({
    name: "read",
    inputSchema: z.any(),
    outputSchema: z.any(),
    sequencerStateSchema: stateSchema,
    execute: async (_input, ctx) => {
      const tasks = await getOrCreateTaskCollection({ ctx, backing: "state", collectionId: "plan", state: ctx.sequencer! });
      return { current: tasks.get("current")?.status, old: tasks.get("old")?.status };
    }
  });
  const board = sequencer({ name: "old-task-board", inputSchema: z.any(), outputSchema: z.any(), stateSchema }).step(seed).step(read);
  const result = await testBlock(board, { input: undefined });
  expect(result.error).toBeNull();
  const skipped = warn.mock.calls.filter(([message]) => String(message).includes("checkpoint write skipped")).length;
  warn.mockRestore();
  return { output: result.output, skipped };
}

describe("a state-backed board on sequencer state holding a task under a removed status", () => {
  // Pins today's behaviour so the hazard is visible: the board still reads both tasks, but the
  // checkpoint write is skipped. If the sequencer stops skipping it, this flips.
  it("stops checkpointing when the map declares its values as taskSchema", async () => {
    const run = await runBoard(z.object({ tasks: z.record(z.string(), taskSchema).default({}) }));
    expect(run.output).toEqual({ current: "queued", old: "in_progress" });
    expect(run.skipped).toBeGreaterThan(0);
  });

  it("keeps checkpointing when the map declares its values as z.unknown(), as the task board does", async () => {
    const run = await runBoard(taskBoardStateSchema);
    expect(run.output).toEqual({ current: "queued", old: "in_progress" });
    expect(run.skipped).toBe(0);
  });
});
