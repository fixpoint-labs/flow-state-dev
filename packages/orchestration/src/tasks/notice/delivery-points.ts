import { defineHook } from "@flow-state-dev/core";
import { executeChildBlock } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { blockPathBranch, extendBlockPath, ROOT_BLOCK_PATH } from "@flow-state-dev/contracts/block-instance-id";
import { z } from "zod";
import { ownHoldSchema } from "../schema/hold";
import type { Task } from "../schema/task";

/** A stored task carries live readers. Only its data belongs in a recorded block input. */
export function taskData(task: Task): Task {
  return JSON.parse(JSON.stringify(task)) as Task;
}

const task = z.custom<Task>((value) => typeof (value as Task | undefined)?.id === "string");

/** Open questions from the committed row, including on replay of the asking turn. */
export const midwayQuestionAsked = defineHook({
  name: "orchestration.midwayQuestionAsked",
  inputSchema: z.object({ boardId: z.string(), task, holds: z.array(ownHoldSchema) })
});

/** A notice the filer can no longer take. No settlement or subscription teardown runs here. */
export const taskUndeliverable = defineHook({
  name: "orchestration.taskUndeliverable",
  inputSchema: z.object({
    task,
    notice: z.object({
      boardId: z.string(),
      taskId: z.string(),
      attempt: z.number(),
      ending: z.literal("errored"),
      error: z.string().optional()
    }),
    session: z.string()
  })
});

// Each .block read makes a placement. The ledger declares exactly the instances it runs.
const question = midwayQuestionAsked.block;
const refusal = taskUndeliverable.block;
export const deliveryBlocks = [question, refusal] as const;

function path(ctx: BlockContext, ...key: string[]): string {
  return extendBlockPath(ctx._blockIdentity?.blockPath ?? ROOT_BLOCK_PATH, blockPathBranch(JSON.stringify(key)));
}

/** Run the question placement in the asking request, after the lease is released. */
export async function deliverQuestion(ctx: BlockContext, value: z.input<typeof midwayQuestionAsked.inputSchema>): Promise<void> {
  const { boardId, task, holds } = value;
  const at = path(ctx, question.name, boardId, task.id, ...holds.map((hold) => hold.id));
  await executeChildBlock(question, { ...value, task: taskData(task) }, ctx, at);
}

/** Run the refusal placement in the writing request or the age-out pass. */
export async function deliverRefusal(ctx: BlockContext, value: z.input<typeof taskUndeliverable.inputSchema>): Promise<void> {
  const { notice } = value;
  const at = path(ctx, refusal.name, notice.boardId, notice.taskId, String(notice.attempt), notice.ending);
  await executeChildBlock(refusal, { ...value, task: taskData(value.task) }, ctx, at);
}
