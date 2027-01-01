// FIX-3461 D3.
/**
 * What a task's latest finished run came back with: its words, the checks and
 * the screenshots, kept per task until the next finished run replaces them.
 *
 * Its own collection, not the run record: a follow-up shares its first task's
 * record, and every attempt's open clears that record's latest values, so
 * neither could say what one task's result is. The screenshots are the
 * running user's files, so they go when the task ends, however it ends: the
 * manager drops them as it settles, and the harness kit's `taskSettled` fill
 * covers one you make (a stop). An ending that is told to nobody, a teammate's
 * cancel of its own task, is caught by the board's next finished run
 * ({@link dropEndedTasksScreenshots}). The words and the checks stay.
 */
import { defineResourceCollection } from "@flow-state-dev/core";
import { deepEqual, errorText } from "@flow-state-dev/core/helpers";
import { isTerminalStatus, type Task } from "@flow-state-dev/orchestration/tasks";
import { z } from "zod";
import { commandCheckResultSchema } from "./command-check";
import { collectionRef, type CollectionHoldingContext } from "./run-record";
import { discardScreenshots, screenshotCaptureSchema } from "./screenshots";
import { runTaskBoardSegment, taskIssueSegment } from "./workspace";

/** Accessor key and storage prefix of the tasks' results. */
export const TASK_RESULTS = "task-results" as const;

const taskResultSchema = z.object({
  taskId: z.string(),
  /** The incarnation of the task that kept it: a task filed again under a deleted one's id reads none of it. */
  incarnationId: z.string().nullable().default(null),
  /** The attempt whose run finished. */
  attempt: z.number(),
  /** The run's final message, whole, as the task's output carries it. */
  answer: z.string().nullable().default(null),
  /** The branch its commits are on; `null` when it has none. */
  branch: z.string().nullable().default(null),
  /** The checks the run's done check ran; `null` when none ran. */
  checks: z.array(commandCheckResultSchema).nullable().default(null),
  /** The run's screenshots, by reference; `null` when none were taken, and once the task ended. */
  screenshots: screenshotCaptureSchema.nullable().default(null),
});

/** One task's result, as stored. */
export type TaskResult = z.infer<typeof taskResultSchema>;

/** The tasks' results: `task-results/<board>/<task>`, at user scope beside the run records. */
export const taskResultCollection = defineResourceCollection({
  pattern: `${TASK_RESULTS}/**`,
  scope: "user",
  prefetchMode: "lazy",
  stateSchema: taskResultSchema,
});

/** Where a task's result is kept: by its board (`runTaskBoardSegment`) and its own id, never its chain's root. */
export interface TaskResultAt {
  readonly board: string;
  readonly taskId: string;
  readonly incarnationId?: string | null;
}

/** The place of task `taskId` on ledger `ledgerId`, on session `session`'s board. */
export const taskResultAt = (ledgerId: string, session: string | undefined, task: { readonly id: string; readonly incarnationId?: string }): TaskResultAt => ({
  board: runTaskBoardSegment(ledgerId, session),
  taskId: task.id,
  incarnationId: task.incarnationId ?? null,
});

const topicOf = (at: TaskResultAt) => `${at.board}/${taskIssueSegment(at.taskId)}`;

/** The task's result, or `undefined` when no run of it finished yet. */
export async function readTaskResult(ctx: CollectionHoldingContext, at: TaskResultAt): Promise<TaskResult | undefined> {
  return resultOf((await collectionRef(ctx, TASK_RESULTS).getOptional(topicOf(at)))?.state, at);
}

/** A stored result, unless it is of another task filed under the same id. */
const resultOf = (state: unknown, at: TaskResultAt): TaskResult | undefined => {
  const kept = state as TaskResult | undefined;
  return kept === undefined || (at.incarnationId != null && kept.incarnationId !== at.incarnationId) ? undefined : kept;
};

/** Keep a finished run's result as the task's, then delete the screenshots it replaces. The caller has checked the attempt is the live one. */
export async function keepTaskResult(ctx: CollectionHoldingContext, at: TaskResultAt, result: Pick<TaskResult, "attempt" | "answer" | "branch" | "checks" | "screenshots">): Promise<void> {
  const results = collectionRef(ctx, TASK_RESULTS);
  const replaced = (await results.getOptional(topicOf(at)))?.state as TaskResult | undefined;
  await results.upsert(topicOf(at), { taskId: at.taskId, incarnationId: at.incarnationId ?? null, ...result });
  await discardScreenshots(ctx, replaced?.screenshots);
}

/**
 * Delete the screenshots a task kept, its words and checks left as they are.
 * `attempt` is the one that ended: a later one's are left. The images go before
 * the record says so, so a delete cut short is made again by the next caller.
 */
export async function dropTaskScreenshots(ctx: CollectionHoldingContext, at: TaskResultAt, attempt: number): Promise<void> {
  const ref = await collectionRef(ctx, TASK_RESULTS).getOptional(topicOf(at));
  const kept = resultOf(ref?.state, at);
  if (ref === undefined || kept?.screenshots == null || kept.attempt > attempt) return;
  await discardScreenshots(ctx, kept.screenshots);
  // A newer run may have kept its own meanwhile: only the ones just deleted are taken off the record.
  await ref.updateState((now) => (deepEqual(now.screenshots, kept.screenshots) ? { ...now, screenshots: null } : now));
}

/**
 * Delete the screenshots of `board`'s tasks that are over, or gone, and kept theirs because nobody was
 * told they ended. `taskNow` reads a task as its board has it. A failure only warns: cleaning up never
 * fails the run that does it.
 */
export async function dropEndedTasksScreenshots(ctx: CollectionHoldingContext, board: string, taskNow: (id: string) => Promise<Task | undefined>): Promise<void> {
  try {
    for (const ref of await collectionRef(ctx, TASK_RESULTS).list(`${board}/`)) {
      const kept = ref.state as TaskResult;
      if (kept.screenshots === null) continue;
      const task = await taskNow(kept.taskId);
      const over = task === undefined || isTerminalStatus(task.status) || (kept.incarnationId !== null && task.incarnationId !== kept.incarnationId);
      if (over) await dropTaskScreenshots(ctx, { board, taskId: kept.taskId, incarnationId: kept.incarnationId }, kept.attempt);
    }
  } catch (error) {
    console.warn(`[harness-manager] the screenshots of ended tasks weren't deleted: ${errorText(error)}`);
  }
}
