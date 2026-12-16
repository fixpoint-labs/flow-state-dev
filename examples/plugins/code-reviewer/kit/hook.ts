/**
 * Review trigger hook fills:
 *
 * 1. `harnesses.slots.hooks.reviewRequested` (primary): fires the instant a
 *    coding run finishes with commits and enters user review (the Review dialog
 *    state, BEFORE the user marks it done or merges it — and again on every
 *    revision round).
 * 2. `workforce.slots.hooks.taskSettled` (fallback): catches coding tasks whose
 *    worker has `review: false` (no review dialog) so they still get reviewed
 *    once completed, while deduplicating against any review already started at
 *    the review hold.
 *
 * Both skip review tasks themselves, filter to changed code files only, and
 * dispatch `intakeReview` internally to Review Manager's derived session so
 * Review Manager delegates to Code Reviewer without cluttering its UI chat.
 */
import { handler } from "@flow-state-dev/core";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { reviewRequestedHook, type ReviewRequestedValue } from "@flow-state-dev/harness-manager/kit";
import { taskSettledHook, type TaskSettledValue } from "@flow-state-dev/orchestration/internal";
import { deriveWorkerSessionId } from "@flow-state-dev/workforce";
import { CONVERSATION_LEDGER_ID } from "@flow-state-dev/workforce/internal";
import { inspectTaskCodeDiff } from "./diff";
import {
  filterCodeFiles,
  reviewKeyFor,
  type ResolvedCodeReviewerConfig,
} from "./schema";
import { codeReviewsResources, getReviewRecord } from "./store";

/** Worker and flow IDs owned by this plugin. */
export const REVIEW_MANAGER_WORKER = "review-manager";
export const REVIEW_MANAGER_FLOW = "review-manager";
export const CODE_REVIEWER_WORKER = "code-reviewer";
export const CODE_REVIEWER_FLOW = "code-reviewer";
export const INTAKE_REVIEW_ACTION = "intakeReview";

/** Internal payload dispatched to Review Manager when a coding task is ready for code review. */
export interface IntakeReviewPayload {
  readonly reviewId: string;
  readonly sourceTaskId: string;
  readonly sourceAttempt: number;
  readonly sourceRound: number;
  readonly sourceTaskTitle: string;
  readonly sourceTaskGoal: string;
  readonly sourceBoardSession: string;
  readonly sourceTaskSession: string | null;
  readonly codedHarness: string | null;
  readonly branch: string | null;
  readonly baseCommit: string | null;
  readonly workspacePath: string | null;
  readonly changedFiles: readonly string[];
  readonly taskAnswer: string | null;
}

/** Extract structured fields from a completed coding task's `ManagerOutput`, if present. */
function codingOutputOf(output: unknown): {
  path: string | null;
  baseCommit: string | null;
  branch: string | null;
  commits: number;
  answer: string | null;
} | null {
  if (typeof output !== "object" || output === null) return null;
  const record = output as Record<string, unknown>;
  const path = typeof record.path === "string" && record.path.trim() !== "" ? record.path.trim() : null;
  const baseCommit =
    typeof record.baseCommit === "string" && record.baseCommit.trim() !== "" ? record.baseCommit.trim() : null;
  const branch = typeof record.branch === "string" && record.branch.trim() !== "" ? record.branch.trim() : null;
  const commits = typeof record.commits === "number" && Number.isFinite(record.commits) ? record.commits : 0;
  const answer = typeof record.answer === "string" && record.answer.trim() !== "" ? record.answer.trim() : null;
  if (path === null) return null;
  return { path, baseCommit, branch, commits, answer };
}

/** Identify which harness coded the task from spend, task input, or null if unknown. */
function codedHarnessOf(task: TaskSettledValue["task"]): string | null {
  const fromSpend = (task.spend as { harness?: unknown } | null | undefined)?.harness;
  if (typeof fromSpend === "string" && fromSpend.trim() !== "") return fromSpend.trim();
  const fromInput = (task.input as { harness?: unknown } | null | undefined)?.harness;
  if (typeof fromInput === "string" && fromInput.trim() !== "") return fromInput.trim();
  return null;
}

/** Whether a task input belongs to our own code-review workflow and must never trigger another review. */
function isReviewInput(input: unknown): boolean {
  if (typeof input !== "object" || input === null) return false;
  const record = input as Record<string, unknown>;
  return record.__codeReview === true || record.kind === "review" || record.kind === "aspect";
}

/** Whether a settled task is itself part of the code-review workflow and must never trigger another review. */
function isReviewTask(task: TaskSettledValue["task"]): boolean {
  if (task.assignee === REVIEW_MANAGER_WORKER || task.assignee === CODE_REVIEWER_WORKER) return true;
  return isReviewInput(task.input);
}

/** Dispatch one deduplicated review intake request to Review Manager's derived session. */
async function dispatchReviewIntake(ctx: BlockContext, payload: IntakeReviewPayload, from: string): Promise<void> {
  const identity = ctx.session.identity as { userId?: string; orgId?: string };
  if (identity.userId === undefined || identity.orgId === undefined) return;

  const reviewManagerSessionId = await deriveWorkerSessionId({
    userId: identity.userId,
    orgId: identity.orgId,
    flow: REVIEW_MANAGER_FLOW,
    criteria: { worker: REVIEW_MANAGER_WORKER },
  });

  const outcome = await dispatchThroughSeam(ctx, {
    type: "internal",
    action: INTAKE_REVIEW_ACTION,
    flowKind: REVIEW_MANAGER_FLOW,
    session: {
      id: reviewManagerSessionId,
      state: { workerId: REVIEW_MANAGER_WORKER },
    },
    payload,
    from,
  });

  if (!outcome.ok && outcome.refused !== "flow-not-found") {
    console.warn("[code-reviewer] could not dispatch review intake to Review Manager", {
      reviewId: payload.reviewId,
      sourceTaskId: payload.sourceTaskId,
      refused: outcome.refused,
    });
  }
}

/**
 * Build the `harnesses.slots.hooks.reviewRequested` hook block.
 * Fires as soon as a coding run finishes with commits and enters user review
 * (before the user merges or marks it done — and again on each revision round).
 */
export function createReviewRequestedHook(config: ResolvedCodeReviewerConfig) {
  return handler({
    name: "code-reviewer-on-review-requested",
    inputSchema: reviewRequestedHook.inputSchema,
    resources: codeReviewsResources,
    execute: async (event: ReviewRequestedValue, ctx) => {
      if (!config.autoReview) return {};
      if (isReviewInput(event.taskInput)) return {};

      let codeFiles = filterCodeFiles(event.changedFiles, config.codeFileExtensions);
      if (codeFiles.length === 0 && event.changedFiles.length === 0 && event.workspacePath !== null) {
        const inspected = await inspectTaskCodeDiff({
          workspacePath: event.workspacePath,
          baseCommit: event.baseCommit,
          codeFileExtensions: config.codeFileExtensions,
        });
        codeFiles = [...inspected.codeFiles];
      }
      if (codeFiles.length === 0) return {};

      const reviewId = reviewKeyFor(event.taskId, event.attempt, event.round);
      const existing = await getReviewRecord(ctx, reviewId);
      if (existing !== null) return {};

      await dispatchReviewIntake(
        ctx,
        {
          reviewId,
          sourceTaskId: event.taskId,
          sourceAttempt: event.attempt,
          sourceRound: event.round,
          sourceTaskTitle: event.taskTitle.trim() || event.taskGoal.slice(0, 80),
          sourceTaskGoal: event.taskGoal,
          sourceBoardSession: event.boardSession,
          sourceTaskSession: event.taskSession,
          codedHarness: event.codedHarness,
          branch: event.branch,
          baseCommit: event.baseCommit,
          workspacePath: event.workspacePath,
          changedFiles: codeFiles,
          taskAnswer: null,
        },
        "code-reviewer-review-requested",
      );
      return {};
    },
  });
}

/**
 * Build the `workforce.slots.hooks.taskSettled` fallback hook block for coding
 * tasks that ran without a review dialog (`review: false`). Skips if a review
 * was already started when the task entered review.
 */
export function createTaskSettledReviewHook(config: ResolvedCodeReviewerConfig) {
  return handler({
    name: "code-reviewer-on-task-settled",
    inputSchema: taskSettledHook.inputSchema,
    resources: codeReviewsResources,
    execute: async ({ notice, task, board }: TaskSettledValue, ctx) => {
      if (!config.autoReview) return {};
      if (notice.ending !== "completed") return {};
      if (board.boardId !== CONVERSATION_LEDGER_ID) return {};
      if (isReviewTask(task)) return {};

      const output = codingOutputOf(task.output ?? notice.output);
      if (output === null || output.commits <= 0) return {};

      const reviewId = reviewKeyFor(task.id, notice.attempt, 0);
      const existing = await getReviewRecord(ctx, reviewId);
      if (existing !== null) return {};

      const inspected = await inspectTaskCodeDiff({
        workspacePath: output.path,
        baseCommit: output.baseCommit,
        codeFileExtensions: config.codeFileExtensions,
      });
      if (inspected.codeFiles.length === 0) return {};

      await dispatchReviewIntake(
        ctx,
        {
          reviewId,
          sourceTaskId: task.id,
          sourceAttempt: notice.attempt,
          sourceRound: 0,
          sourceTaskTitle: task.title?.trim() || task.goal.slice(0, 80),
          sourceTaskGoal: task.goal,
          sourceBoardSession: board.session,
          sourceTaskSession: task.run?.sessionId ?? null,
          codedHarness: codedHarnessOf(task),
          branch: output.branch,
          baseCommit: output.baseCommit,
          workspacePath: output.path,
          changedFiles: inspected.codeFiles,
          taskAnswer: output.answer !== null ? output.answer.slice(0, 2_000) : null,
        },
        "code-reviewer-task-settled",
      );
      return {};
    },
  });
}
