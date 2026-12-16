/**
 * Shared tools and context capability for Review Manager and Code Reviewer:
 * - `listReviews`: list all review resources in `codeReviews/*` (optionally filtered)
 * - `getReview`: inspect one review resource in full (aspect reports, findings, delivery)
 * - `readReviewDiff`: read the bounded git diff of code files for a review resource
 * - `finalizeAndDeliverReview`: save the packaged review (verdict, summary, findings)
 *   onto the review's collection resource AND deliver the formatted review directly
 *   back to the original coding task via Workforce's `sendMessage({ to: { task } })`.
 */
import { defineMixin, handler } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { DeclaredResources } from "@flow-state-dev/core";
import { sendMessage, type WorkerInstallation } from "@flow-state-dev/workforce";
import { z } from "zod";
import { inspectTaskCodeDiff } from "./diff";
import {
  countReviews,
  findingSeveritySchema,
  formatReviewFeedbackMessage,
  reviewRecordSchema,
  reviewStatusSchema,
  reviewVerdictSchema,
  type ResolvedCodeReviewerConfig,
  type ReviewFinding,
} from "./schema";
import {
  codeReviewsResources,
  finalizeReviewRecord,
  getReviewRecord,
  listReviewRecords,
  updateReviewRecord,
} from "./store";

/** Input schema for one finding passed into `finalizeAndDeliverReview`. */
const findingInputSchema = z.object({
  id: z.string().min(1).optional().describe("Optional finding ID (auto-assigned if omitted, e.g. F-01)."),
  aspect: z.string().min(1).describe("Review aspect that surfaced the finding (e.g. Security, Anti-Bloat)."),
  severity: findingSeveritySchema.describe("Severity level: critical, high, medium, low, or nit."),
  file: z.string().nullable().optional().describe("Repository-relative file path, or null if cross-cutting."),
  line: z.number().int().positive().nullable().optional().describe("1-based line number when known, else null."),
  title: z.string().min(1).describe("Short, specific title for the finding."),
  detail: z.string().min(1).describe("Concrete explanation grounded in the diff."),
  suggestion: z.string().nullable().optional().describe("Actionable fix or simplification."),
});

/** Build the read-only review tools (`listReviews`, `getReview`, `readReviewDiff`). */
export function createReviewReadTools(config: ResolvedCodeReviewerConfig) {
  const listReviewsTool = handler({
    name: "listReviews",
    description:
      "List code reviews stored in the Review Manager's review collection, optionally filtered by status or verdict.",
    inputSchema: z.object({
      status: reviewStatusSchema.optional().describe("Filter by review lifecycle status."),
      verdict: reviewVerdictSchema.optional().describe("Filter by verdict (approve, comment, request_changes)."),
      sourceTaskId: z.string().optional().describe("Filter by the original coding task ID."),
    }),
    outputSchema: z.object({
      counts: z.object({
        total: z.number().int().nonnegative(),
        pending: z.number().int().nonnegative(),
        inProgress: z.number().int().nonnegative(),
        completed: z.number().int().nonnegative(),
        failed: z.number().int().nonnegative(),
      }),
      reviews: z.array(reviewRecordSchema),
    }),
    resources: codeReviewsResources,
    execute: async (input, ctx) => {
      const all = await listReviewRecords(ctx);
      const filtered = all.filter((review) => {
        if (input.status !== undefined && review.status !== input.status) return false;
        if (input.verdict !== undefined && review.verdict !== input.verdict) return false;
        if (input.sourceTaskId !== undefined && review.sourceTaskId !== input.sourceTaskId) return false;
        return true;
      });
      const counts = countReviews(all);
      return {
        counts: {
          total: counts.total,
          pending: counts.pending,
          inProgress: counts.inProgress,
          completed: counts.completed,
          failed: counts.failed,
        },
        reviews: filtered,
      };
    },
  });

  const getReviewTool = handler({
    name: "getReview",
    description:
      "Read one code review resource by its review ID, including all completed aspect sub-task reports, findings, and task delivery status.",
    inputSchema: z.object({
      reviewId: z.string().min(1).describe("Review resource ID (e.g. rev-task_123-a1)."),
    }),
    outputSchema: z.object({
      found: z.boolean(),
      review: reviewRecordSchema.nullable(),
    }),
    resources: codeReviewsResources,
    execute: async (input, ctx) => {
      const review = await getReviewRecord(ctx, input.reviewId.trim());
      return { found: review !== null, review };
    },
  });

  const readReviewDiffTool = handler({
    name: "readReviewDiff",
    description:
      "Read the changed code files and bounded unified diff from the original coding task's checkout for a review ID.",
    inputSchema: z.object({
      reviewId: z.string().min(1).describe("Review resource ID."),
    }),
    outputSchema: z.object({
      found: z.boolean(),
      codeFiles: z.array(z.string()),
      diff: z.string(),
      truncated: z.boolean(),
    }),
    resources: codeReviewsResources,
    execute: async (input, ctx) => {
      const review = await getReviewRecord(ctx, input.reviewId.trim());
      if (review === null) {
        return { found: false, codeFiles: [], diff: "", truncated: false };
      }
      const inspected = await inspectTaskCodeDiff({
        workspacePath: review.workspacePath,
        baseCommit: review.baseCommit,
        codeFileExtensions: config.codeFileExtensions,
      });
      return {
        found: true,
        codeFiles: inspected.codeFiles.length > 0 ? [...inspected.codeFiles] : [...review.changedFiles],
        diff: inspected.diff,
        truncated: inspected.truncated,
      };
    },
  });

  return { listReviewsTool, getReviewTool, readReviewDiffTool };
}

/**
 * Build the `finalizeAndDeliverReview` tool used by Code Reviewer once all of
 * its aspect sub-tasks have completed: saves the packaged review onto its
 * collection resource and delivers the review feedback directly to the source
 * coding task via `sendMessage({ to: { task: sourceTaskId } })`.
 */
export function createFinalizeAndDeliverTool(options: {
  readonly installation: WorkerInstallation;
  readonly flowKind: string;
  readonly boardResources: DeclaredResources;
}) {
  const { installation, flowKind, boardResources } = options;

  return handler({
    name: "finalizeAndDeliverReview",
    description:
      "Package all completed aspect sub-task results into the final review resource (verdict, summary, findings) " +
      "and send the formatted review feedback directly to the original coding task so it has the review feedback.",
    inputSchema: z.object({
      reviewId: z.string().min(1).describe("Review resource ID to finalize."),
      verdict: reviewVerdictSchema.describe("Overall verdict: approve, comment, or request_changes."),
      summary: z.string().min(1).describe("Concise executive summary synthesizing all aspect sub-tasks."),
      findings: z
        .array(findingInputSchema)
        .default([])
        .describe("Deduplicated, prioritized findings across all aspect sub-tasks."),
    }),
    outputSchema: z.object({
      ok: z.boolean(),
      review: reviewRecordSchema.nullable(),
      deliveredToTask: z.boolean(),
      deliveryMessageId: z.string().nullable(),
      deliveryError: z.string().nullable(),
    }),
    resources: { ...installation.resources, ...boardResources, ...codeReviewsResources },
    execute: async (input, ctx) => {
      const reviewId = input.reviewId.trim();
      const existing = await getReviewRecord(ctx, reviewId);
      if (existing === null) {
        return {
          ok: false,
          review: null,
          deliveredToTask: false,
          deliveryMessageId: null,
          deliveryError: `Review "${reviewId}" was not found.`,
        };
      }

      const normalizedFindings: ReviewFinding[] = input.findings.map((finding, index) => ({
        id: finding.id?.trim() || `F-${String(index + 1).padStart(2, "0")}`,
        aspect: finding.aspect.trim(),
        severity: finding.severity,
        file: finding.file ?? null,
        line: finding.line ?? null,
        title: finding.title.trim(),
        detail: finding.detail.trim(),
        suggestion: finding.suggestion ?? null,
      }));

      const saved = await finalizeReviewRecord(ctx, reviewId, {
        status: "completed",
        verdict: input.verdict,
        summary: input.summary,
        findings: normalizedFindings,
      });
      if (saved === null) {
        return {
          ok: false,
          review: null,
          deliveredToTask: false,
          deliveryMessageId: null,
          deliveryError: `Could not persist review "${reviewId}".`,
        };
      }

      const feedbackText = formatReviewFeedbackMessage(saved);
      let deliveredToTask = false;
      let deliveryMessageId: string | null = null;
      let deliveryError: string | null = null;

      try {
        const sent = await sendMessage(
          ctx,
          installation,
          flowKind,
          { to: { task: saved.sourceTaskId }, text: feedbackText },
          "finalizeAndDeliverReview",
        );
        if (sent.ok) {
          deliveredToTask = true;
          deliveryMessageId = sent.id;
        } else if (sent.error.startsWith("task_running:")) {
          // The coding task is still open and waiting in its Review dialog for human sign-off.
          // The packaged review is persisted in `codeReviews/*` and rendered directly inside the
          // task's Review dialog (`teammates.taskReview`) without interrupting the waiting run.
          deliveredToTask = true;
          deliveryMessageId = null;
          deliveryError = null;
        } else {
          deliveryError = sent.error;
        }
      } catch (error) {
        deliveryError = errorText(error);
      }

      const updated = await updateReviewRecord(ctx, reviewId, (current) => ({
        ...current,
        deliveredToTask,
        deliveryMessageId,
        deliveryError,
      }));

      return {
        ok: true,
        review: updated ?? saved,
        deliveredToTask,
        deliveryMessageId,
        deliveryError,
      };
    },
  });
}

/** Build the workforce capability exposing review read tools and brief context to workers. */
export function createCodeReviewerCapability(config: ResolvedCodeReviewerConfig) {
  const { listReviewsTool, getReviewTool, readReviewDiffTool } = createReviewReadTools(config);

  return defineMixin({
    name: "codeReviewer",
    resources: codeReviewsResources,
    presets: {
      tools: {
        tools: [listReviewsTool, getReviewTool, readReviewDiffTool],
      },
      brief: {
        context: async (_input, ctx) => {
          const reviews = await listReviewRecords(ctx);
          if (reviews.length === 0) {
            return "Code Reviews: none recorded yet.";
          }
          const counts = countReviews(reviews);
          const recent = reviews.slice(0, 6);
          const lines = [
            `Code Reviews: ${counts.total} total (${counts.completed} completed, ${counts.inProgress + counts.pending} active, ${counts.requestChanges} requesting changes, ${counts.delivered} delivered to tasks).`,
            "Recent reviews:",
            ...recent.map((r) => {
              const via =
                r.reviewerMode === "harness" && r.reviewerHarness !== null
                  ? r.reviewerHarness
                  : r.reviewerMode === "model"
                    ? `model:${r.reviewerModel ?? "default"}`
                    : "pending";
              return `- ${r.id} [${r.status}${r.verdict ? `/${r.verdict}` : ""}] "${r.sourceTaskTitle}" (coded: ${r.codedHarness ?? "unknown"}, reviewer: ${via}, delivered: ${r.deliveredToTask ? "yes" : "no"})`;
            }),
          ];
          return lines.join("\n");
        },
      },
      default: ["tools"],
    },
  });
}
