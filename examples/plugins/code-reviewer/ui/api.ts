/**
 * Browser-side data hooks and formatting helpers for the Review Manager UI fills.
 * Imports only host libraries guaranteed on Teammates' page (`react`,
 * `@flow-state-dev/client`, `@flow-state-dev/react`).
 */
import { useCallback } from "react";
import { viewRef } from "@flow-state-dev/client";
import { useAction, useView } from "@flow-state-dev/react";

export type ReviewStatus = "pending" | "in_progress" | "completed" | "failed";
export type ReviewVerdict = "approve" | "comment" | "request_changes";
export type ReviewerMode = "harness" | "model";
export type FindingSeverity = "critical" | "high" | "medium" | "low" | "nit";

export interface ReviewFinding {
  readonly id: string;
  readonly aspect: string;
  readonly severity: FindingSeverity;
  readonly file: string | null;
  readonly line: number | null;
  readonly title: string;
  readonly detail: string;
  readonly suggestion: string | null;
}

export interface AspectReport {
  readonly aspect: string;
  readonly subTaskId: string | null;
  readonly status: "pending" | "completed" | "failed";
  readonly reviewerMode: ReviewerMode;
  readonly reviewerHarness: string | null;
  readonly reviewerModel: string | null;
  readonly summary: string;
  readonly findings: readonly ReviewFinding[];
  readonly completedAt: string | null;
}

export interface ReviewRecord {
  readonly id: string;
  readonly status: ReviewStatus;
  readonly verdict: ReviewVerdict | null;
  readonly sourceTaskId: string;
  readonly sourceAttempt: number;
  readonly sourceRound?: number;
  readonly sourceTaskTitle: string;
  readonly sourceTaskGoal: string;
  readonly sourceBoardSession: string;
  readonly sourceTaskSession: string | null;
  readonly codedHarness: string | null;
  readonly reviewerMode: ReviewerMode | null;
  readonly reviewerHarness: string | null;
  readonly reviewerModel: string | null;
  readonly branch: string | null;
  readonly baseCommit: string | null;
  readonly workspacePath: string | null;
  readonly changedFiles: readonly string[];
  readonly summary: string;
  readonly aspectReports: readonly AspectReport[];
  readonly findings: readonly ReviewFinding[];
  readonly deliveredToTask: boolean;
  readonly deliveryMessageId: string | null;
  readonly deliveryError: string | null;
  readonly reviewTaskId: string | null;
  readonly createdAt: string;
  readonly updatedAt: string;
  readonly completedAt: string | null;
}

export interface ReviewCounts {
  readonly total: number;
  readonly pending: number;
  readonly inProgress: number;
  readonly completed: number;
  readonly failed: number;
  readonly approve: number;
  readonly comment: number;
  readonly requestChanges: number;
  readonly delivered: number;
  readonly harnessReviews: number;
  readonly modelReviews: number;
}

export interface CodeReviewsViewData {
  readonly autoReview: boolean;
  readonly defaultAspects: readonly string[];
  readonly preferredHarnesses: readonly string[];
  readonly counts: ReviewCounts;
  readonly reviews: readonly ReviewRecord[];
}

const FLOW = "code-reviewer-ui";
const LIST_VIEW = viewRef(FLOW, "list");

function oneOffSession(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return `cr-${crypto.randomUUID()}`;
  }
  return `cr-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

/** Live read of every review resource in `codeReviews/*` for the current user. */
export function useCodeReviewsView() {
  const result = useView(LIST_VIEW, {} as never, { pollIntervalMs: 2_000 });
  return { ...result, value: result.value as CodeReviewsViewData | undefined };
}

/** Action helpers for managing review resources from the Review Manager sheet. */
export function useCodeReviewActions(onMutated?: () => void) {
  const removeAction = useAction({ flowKind: FLOW, action: "remove", result: true });

  const remove = useCallback(
    async (reviewId: string) => {
      const res = await removeAction.execute({ reviewId }, oneOffSession());
      if (res.status !== "completed") {
        throw new Error(res.error?.message ?? `Could not delete review (${res.status}).`);
      }
      onMutated?.();
      return res.output;
    },
    [removeAction, onMutated],
  );

  return { remove, busy: removeAction.loading };
}

/** Human-readable verdict or status label for pills and summaries. */
export function reviewStateLabel(review: Pick<ReviewRecord, "status" | "verdict">): string {
  if (review.status === "pending") return "Queued";
  if (review.status === "in_progress") return "Reviewing";
  if (review.status === "failed") return "Failed";
  if (review.verdict === "approve") return "Approved";
  if (review.verdict === "request_changes") return "Changes requested";
  return "Commented";
}

/** Short label for the harness or fallback non-harness model that performed the review. */
export function reviewerEngineLabel(
  review: Pick<ReviewRecord, "reviewerMode" | "reviewerHarness" | "reviewerModel">,
): string {
  if (review.reviewerMode === "harness" && review.reviewerHarness !== null) {
    return review.reviewerHarness;
  }
  if (review.reviewerMode === "model") {
    return review.reviewerModel ? `model (${review.reviewerModel})` : "fallback model";
  }
  return "pending";
}

/** Format a review resource as clean Markdown for pasting into PRs or task replies. */
export function formatReviewMarkdown(review: ReviewRecord): string {
  const lines = [
    `# Code Review (${review.id}) — ${reviewStateLabel(review)}`,
    "",
    `- **Task:** ${review.sourceTaskTitle} (\`${review.sourceTaskId}\`)`,
    `- **Coded with:** ${review.codedHarness ?? "unknown"}`,
    `- **Reviewed with:** ${reviewerEngineLabel(review)}`,
    `- **Delivered to task:** ${review.deliveredToTask ? "yes" : "no"}`,
    `- **Date:** ${(review.completedAt ?? review.updatedAt).slice(0, 10)}`,
  ];
  if (review.changedFiles.length > 0) {
    lines.push("", "## Changed code files", ...review.changedFiles.map((f) => `- \`${f}\``));
  }
  if (review.summary) {
    lines.push("", "## Summary", review.summary);
  }
  if (review.aspectReports.length > 0) {
    lines.push("", "## Aspect reviews");
    for (const aspect of review.aspectReports) {
      const via =
        aspect.reviewerMode === "harness" && aspect.reviewerHarness !== null
          ? aspect.reviewerHarness
          : aspect.reviewerModel ?? "model";
      lines.push(`- **${aspect.aspect}** (${aspect.status}, via \`${via}\`): ${aspect.summary}`);
    }
  }
  if (review.findings.length > 0) {
    lines.push("", "## Findings");
    for (const f of review.findings) {
      const loc = f.file !== null ? (f.line !== null ? ` (\`${f.file}:${f.line}\`)` : ` (\`${f.file}\`)`) : "";
      lines.push(`- **[${f.severity.toUpperCase()} · ${f.aspect}] ${f.title}**${loc}: ${f.detail}`);
      if (f.suggestion) lines.push(`  - *Suggestion:* ${f.suggestion}`);
    }
  }
  return `${lines.join("\n")}\n`;
}

/** Format a thrown value for an inline alert. */
export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message !== "") return error.message;
  return String(error);
}

/** Compact short date for review cards. */
export function shortDate(iso: string): string {
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso.slice(0, 10);
  return parsed.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
