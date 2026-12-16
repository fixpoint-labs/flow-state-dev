/**
 * User-scoped resource collection (`codeReviews/*`) where every code review
 * lives in its own independent resource instance.
 *
 * Shared across the `taskSettled` hook, Review Manager, Code Reviewer, and the
 * `code-reviewer` flow so worker turns and sidebar/sheet views read and mutate
 * the exact same SQLite-backed collection with live view updates.
 */
import { defineResourceCollection } from "@flow-state-dev/core";
import type { BlockContext, ResourceCollectionRef } from "@flow-state-dev/core/types";
import {
  reviewRecordSchema,
  sortReviewsNewestFirst,
  type AspectReport,
  type ReviewFinding,
  type ReviewRecord,
  type ReviewerMode,
  type ReviewStatus,
  type ReviewVerdict,
} from "./schema";

/** Resource accessor key shared across all plugin blocks and flows. */
export const CODE_REVIEWS_COLLECTION = "codeReviews";

/**
 * Per-review user-scoped collection (`flowIsolation: false`) so Review Manager,
 * Code Reviewer, the `taskSettled` hook, and the `code-reviewer` UI flow all
 * access the same user's reviews without cross-user leakage.
 */
export const codeReviewsCollection = defineResourceCollection({
  pattern: `${CODE_REVIEWS_COLLECTION}/*`,
  scope: "user",
  flowIsolation: false,
  stateSchema: reviewRecordSchema,
});

/** Resource map declared on every block/capability/flow that touches reviews. */
export const codeReviewsResources = {
  [CODE_REVIEWS_COLLECTION]: codeReviewsCollection,
} as const;

type ReviewsCollectionRef = ResourceCollectionRef<ReviewRecord, "user">;

function collectionOf(ctx: BlockContext): ReviewsCollectionRef {
  const ref = (ctx.resources as Record<string, unknown> | undefined)?.[CODE_REVIEWS_COLLECTION] as
    | ReviewsCollectionRef
    | undefined;
  if (ref === undefined) {
    throw new Error(`code-reviewer: resource collection "${CODE_REVIEWS_COLLECTION}" is not declared on this flow.`);
  }
  return ref;
}

/** Read one review resource by ID, or `null` if it does not exist. */
export async function getReviewRecord(ctx: BlockContext, reviewId: string): Promise<ReviewRecord | null> {
  const ref = await collectionOf(ctx).getOptional(reviewId);
  if (ref === undefined) return null;
  const parsed = reviewRecordSchema.safeParse(ref.state);
  return parsed.success ? parsed.data : null;
}

/** List every review resource in this user's collection, sorted newest first. */
export async function listReviewRecords(ctx: BlockContext): Promise<ReviewRecord[]> {
  const refs = await collectionOf(ctx).list();
  const records: ReviewRecord[] = [];
  for (const ref of refs) {
    const parsed = reviewRecordSchema.safeParse(ref.state);
    if (parsed.success) records.push(parsed.data);
  }
  return sortReviewsNewestFirst(records);
}

/** Input for creating a new pending review resource when a coding task completes. */
export interface CreateReviewInput {
  readonly id: string;
  readonly sourceTaskId: string;
  readonly sourceAttempt: number;
  readonly sourceRound?: number;
  readonly sourceTaskTitle: string;
  readonly sourceTaskGoal: string;
  readonly sourceBoardSession: string;
  readonly sourceTaskSession: string | null;
  readonly codedHarness: string | null;
  readonly branch: string | null;
  readonly baseCommit: string | null;
  readonly workspacePath: string | null;
  readonly changedFiles: readonly string[];
}

/**
 * Create a review resource for `input.id` if it does not already exist.
 * Returns `{ created: true, review }` on first creation and
 * `{ created: false, review }` on an idempotent replay.
 */
export async function createReviewIfAbsent(
  ctx: BlockContext,
  input: CreateReviewInput,
): Promise<{ created: boolean; review: ReviewRecord }> {
  const col = collectionOf(ctx);
  const existing = await col.getOptional(input.id);
  if (existing !== undefined) {
    const parsed = reviewRecordSchema.safeParse(existing.state);
    if (parsed.success) return { created: false, review: parsed.data };
  }
  const now = new Date().toISOString();
  const initial: ReviewRecord = {
    id: input.id,
    status: "pending",
    verdict: null,
    sourceTaskId: input.sourceTaskId,
    sourceAttempt: input.sourceAttempt,
    sourceRound: input.sourceRound ?? 0,
    sourceTaskTitle: input.sourceTaskTitle,
    sourceTaskGoal: input.sourceTaskGoal,
    sourceBoardSession: input.sourceBoardSession,
    sourceTaskSession: input.sourceTaskSession,
    codedHarness: input.codedHarness,
    reviewerMode: null,
    reviewerHarness: null,
    reviewerModel: null,
    branch: input.branch,
    baseCommit: input.baseCommit,
    workspacePath: input.workspacePath,
    changedFiles: [...input.changedFiles],
    summary: "",
    aspectReports: [],
    findings: [],
    deliveredToTask: false,
    deliveryMessageId: null,
    deliveryError: null,
    reviewTaskId: null,
    createdAt: now,
    updatedAt: now,
    completedAt: null,
  };
  const ref = await col.getOrCreate(input.id, initial);
  const parsed = reviewRecordSchema.safeParse(ref.state);
  return { created: true, review: parsed.success ? parsed.data : initial };
}

/** Atomically patch fields on an existing review resource. Returns `null` if missing. */
export async function updateReviewRecord(
  ctx: BlockContext,
  reviewId: string,
  updater: (current: ReviewRecord) => ReviewRecord,
): Promise<ReviewRecord | null> {
  const ref = await collectionOf(ctx).getOptional(reviewId);
  if (ref === undefined) return null;
  let saved: ReviewRecord | null = null;
  await ref.updateState((raw) => {
    const parsed = reviewRecordSchema.safeParse(raw);
    if (!parsed.success) return raw;
    const next = { ...updater(parsed.data), updatedAt: new Date().toISOString() };
    saved = next;
    return next;
  });
  return saved;
}

/** Upsert one aspect sub-task report inside a review resource atomically. */
export async function upsertAspectReport(
  ctx: BlockContext,
  reviewId: string,
  report: AspectReport,
): Promise<ReviewRecord | null> {
  return updateReviewRecord(ctx, reviewId, (current) => {
    const key = report.aspect.trim().toLowerCase();
    const existingIndex = current.aspectReports.findIndex((a) => a.aspect.trim().toLowerCase() === key);
    const aspectReports =
      existingIndex >= 0
        ? current.aspectReports.map((a, idx) => (idx === existingIndex ? report : a))
        : [...current.aspectReports, report];

    // Derive top-level reviewerMode / reviewerHarness from completed aspect reports.
    const completedAspects = aspectReports.filter((a) => a.status === "completed");
    const harnessAspect = completedAspects.find((a) => a.reviewerMode === "harness" && a.reviewerHarness !== null);
    const modelAspect = completedAspects.find((a) => a.reviewerMode === "model");

    const reviewerMode: ReviewerMode | null =
      harnessAspect !== undefined
        ? "harness"
        : modelAspect !== undefined
          ? "model"
          : current.reviewerMode;
    const reviewerHarness =
      harnessAspect !== undefined
        ? harnessAspect.reviewerHarness
        : modelAspect !== undefined && current.reviewerHarness === null
          ? null
          : current.reviewerHarness;
    const reviewerModel =
      harnessAspect !== undefined
        ? null
        : modelAspect !== undefined
          ? modelAspect.reviewerModel
          : current.reviewerModel;

    return {
      ...current,
      status: current.status === "pending" ? "in_progress" : current.status,
      reviewerMode,
      reviewerHarness,
      reviewerModel,
      aspectReports,
    };
  });
}

/** Finalize a review resource with its packaged summary, verdict, findings, and delivery outcome. */
export async function finalizeReviewRecord(
  ctx: BlockContext,
  reviewId: string,
  input: {
    readonly status?: ReviewStatus;
    readonly verdict: ReviewVerdict;
    readonly summary: string;
    readonly findings: readonly ReviewFinding[];
    readonly deliveredToTask?: boolean;
    readonly deliveryMessageId?: string | null;
    readonly deliveryError?: string | null;
  },
): Promise<ReviewRecord | null> {
  const now = new Date().toISOString();
  return updateReviewRecord(ctx, reviewId, (current) => ({
    ...current,
    status: input.status ?? "completed",
    verdict: input.verdict,
    summary: input.summary.trim(),
    findings: [...input.findings],
    ...(input.deliveredToTask !== undefined ? { deliveredToTask: input.deliveredToTask } : {}),
    ...(input.deliveryMessageId !== undefined ? { deliveryMessageId: input.deliveryMessageId } : {}),
    ...(input.deliveryError !== undefined ? { deliveryError: input.deliveryError } : {}),
    completedAt: now,
  }));
}

/** Delete a review resource from the collection by ID. */
export async function removeReviewRecord(ctx: BlockContext, reviewId: string): Promise<boolean> {
  const col = collectionOf(ctx);
  const existing = await col.getOptional(reviewId);
  if (existing === undefined) return false;
  await col.delete(reviewId);
  return true;
}
