/**
 * Schemas and pure helpers for the Code Reviewer plugin: shared across the
 * Review Manager and Code Reviewer worker flows, the `taskSettled` hook, the
 * plugin's `code-reviewer` flow views/actions, and the browser UI fills.
 */
import { z } from "zod";

/** Default file extensions treated as code files when checking a completed task's diff. */
export const DEFAULT_CODE_FILE_EXTENSIONS: readonly string[] = [
  ".ts",
  ".tsx",
  ".mts",
  ".cts",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".py",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".kts",
  ".rb",
  ".php",
  ".c",
  ".cc",
  ".cpp",
  ".cxx",
  ".h",
  ".hpp",
  ".cs",
  ".swift",
  ".scala",
  ".sh",
  ".bash",
  ".zsh",
  ".sql",
  ".css",
  ".scss",
  ".less",
  ".html",
  ".vue",
  ".svelte",
  ".astro",
  ".graphql",
  ".gql",
  ".proto",
  ".tf",
  ".hcl",
];

/** Default harness preference order when selecting a reviewer harness different from the coding harness. */
export const DEFAULT_PREFERRED_HARNESSES: readonly string[] = ["claude-code", "codex", "cursor"];

/** Default review aspects the Code Reviewer considers when breaking a review into sub-tasks. */
export const DEFAULT_REVIEW_ASPECTS: readonly string[] = [
  "Security",
  "Code Quality",
  "Anti-Bloat",
  "Over Engineering",
];

/** Lifecycle state of a single code review resource. */
export const reviewStatusSchema = z.enum(["pending", "in_progress", "completed", "failed"]);
export type ReviewStatus = z.infer<typeof reviewStatusSchema>;

/** Overall review verdict packaged by the Code Reviewer. */
export const reviewVerdictSchema = z.enum(["approve", "comment", "request_changes"]);
export type ReviewVerdict = z.infer<typeof reviewVerdictSchema>;

/** Whether aspect reviews ran on an alternate coding harness or the fallback non-harness model. */
export const reviewerModeSchema = z.enum(["harness", "model"]);
export type ReviewerMode = z.infer<typeof reviewerModeSchema>;

/** Severity level of an individual code review finding. */
export const findingSeveritySchema = z.enum(["critical", "high", "medium", "low", "nit"]);
export type FindingSeverity = z.infer<typeof findingSeveritySchema>;

/** One concrete finding reported during a code review. */
export const reviewFindingSchema = z.object({
  id: z.string().min(1),
  aspect: z.string().min(1),
  severity: findingSeveritySchema,
  file: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  title: z.string().min(1),
  detail: z.string(),
  suggestion: z.string().nullable(),
});
export type ReviewFinding = z.infer<typeof reviewFindingSchema>;

/** One focused aspect sub-task report (e.g. Security, Code Quality, Anti-Bloat, Over Engineering). */
export const aspectReportSchema = z.object({
  aspect: z.string().min(1),
  subTaskId: z.string().nullable(),
  status: z.enum(["pending", "completed", "failed"]),
  reviewerMode: reviewerModeSchema,
  reviewerHarness: z.string().nullable(),
  reviewerModel: z.string().nullable(),
  summary: z.string(),
  findings: z.array(reviewFindingSchema),
  completedAt: z.string().nullable(),
});
export type AspectReport = z.infer<typeof aspectReportSchema>;

/**
 * State schema for ONE review resource inside the `codeReviews/*` user-scoped
 * resource collection. Each completed coding task review owns its own resource.
 */
export const reviewRecordSchema = z.object({
  id: z.string().min(1),
  status: reviewStatusSchema,
  verdict: reviewVerdictSchema.nullable(),
  sourceTaskId: z.string().min(1),
  sourceAttempt: z.number().int().nonnegative(),
  sourceRound: z.number().int().nonnegative().default(0),
  sourceTaskTitle: z.string(),
  sourceTaskGoal: z.string(),
  sourceBoardSession: z.string().min(1),
  sourceTaskSession: z.string().nullable(),
  codedHarness: z.string().nullable(),
  reviewerMode: reviewerModeSchema.nullable(),
  reviewerHarness: z.string().nullable(),
  reviewerModel: z.string().nullable(),
  branch: z.string().nullable(),
  baseCommit: z.string().nullable(),
  workspacePath: z.string().nullable(),
  changedFiles: z.array(z.string()),
  summary: z.string(),
  aspectReports: z.array(aspectReportSchema),
  findings: z.array(reviewFindingSchema),
  deliveredToTask: z.boolean(),
  deliveryMessageId: z.string().nullable(),
  deliveryError: z.string().nullable(),
  reviewTaskId: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable(),
});
export type ReviewRecord = z.infer<typeof reviewRecordSchema>;

/** Aggregate counts for the Review Manager sidebar tab and sheet filters. */
export const reviewCountsSchema = z.object({
  total: z.number().int().nonnegative(),
  pending: z.number().int().nonnegative(),
  inProgress: z.number().int().nonnegative(),
  completed: z.number().int().nonnegative(),
  failed: z.number().int().nonnegative(),
  approve: z.number().int().nonnegative(),
  comment: z.number().int().nonnegative(),
  requestChanges: z.number().int().nonnegative(),
  delivered: z.number().int().nonnegative(),
  harnessReviews: z.number().int().nonnegative(),
  modelReviews: z.number().int().nonnegative(),
});
export type ReviewCounts = z.infer<typeof reviewCountsSchema>;

/** Plugin settings schema (`settings.json` -> `plugins.code-reviewer`). */
export const codeReviewerConfigSchema = z
  .object({
    autoReview: z
      .boolean()
      .optional()
      .describe("Automatically trigger a code review when a task completes with changed code files (default: true)."),
    preferredHarnesses: z
      .array(z.string().min(1))
      .min(1)
      .optional()
      .describe("Ordered list of alternate coding harnesses to prefer for reviews (default: claude-code, codex, cursor)."),
    defaultAspects: z
      .array(z.string().min(1))
      .min(1)
      .max(8)
      .optional()
      .describe("Default review aspects suggested to Code Reviewer (default: Security, Code Quality, Anti-Bloat, Over Engineering)."),
    reviewModel: z
      .string()
      .min(1)
      .optional()
      .describe("Fallback non-harness model used when no alternate harness is available (default: intent/chat)."),
    codeFileExtensions: z
      .array(z.string().regex(/^\.[a-z0-9]+$/i, "Use dotted file extensions such as .ts or .py."))
      .min(1)
      .optional()
      .describe("File extensions treated as code files when deciding whether to trigger a review."),
  })
  .strict();
export type CodeReviewerConfig = z.infer<typeof codeReviewerConfigSchema>;

/** Resolve defaulted plugin settings from raw parsed config. */
export interface ResolvedCodeReviewerConfig {
  readonly autoReview: boolean;
  readonly preferredHarnesses: readonly string[];
  readonly defaultAspects: readonly string[];
  readonly reviewModel: string;
  readonly codeFileExtensions: readonly string[];
}

/** Apply defaults to plugin config once. */
export function resolveCodeReviewerConfig(config: CodeReviewerConfig): ResolvedCodeReviewerConfig {
  return {
    autoReview: config.autoReview ?? true,
    preferredHarnesses: config.preferredHarnesses ?? DEFAULT_PREFERRED_HARNESSES,
    defaultAspects: config.defaultAspects ?? DEFAULT_REVIEW_ASPECTS,
    reviewModel: config.reviewModel ?? "intent/chat",
    codeFileExtensions: config.codeFileExtensions ?? DEFAULT_CODE_FILE_EXTENSIONS,
  };
}

/**
 * Deterministic, URL/key-safe collection key for one task attempt's review
 * resource. Because `codeReviews/*` is a single-segment collection pattern,
 * the key contains only safe characters with no slashes.
 */
export function reviewKeyFor(sourceTaskId: string, attempt: number, round = 0): string {
  const safe = sourceTaskId
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return round > 0 ? `rev-${safe || "task"}-a${attempt}-r${round}` : `rev-${safe || "task"}-a${attempt}`;
}

/** Whether `filePath` matches the configured code file extensions. */
export function isCodeFile(filePath: string, extensions: readonly string[] = DEFAULT_CODE_FILE_EXTENSIONS): boolean {
  const normalized = filePath.trim().toLowerCase();
  if (normalized === "") return false;
  return extensions.some((ext) => normalized.endsWith(ext.toLowerCase()));
}

/** Filter a changed-file list down to code files only, deduplicated and sorted. */
export function filterCodeFiles(
  files: readonly string[],
  extensions: readonly string[] = DEFAULT_CODE_FILE_EXTENSIONS,
): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const file of files) {
    const clean = file.trim();
    if (clean === "" || seen.has(clean) || !isCodeFile(clean, extensions)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.sort();
}

/** Tally review counts across every review resource in the collection. */
export function countReviews(reviews: readonly ReviewRecord[]): ReviewCounts {
  const counts: ReviewCounts = {
    total: reviews.length,
    pending: 0,
    inProgress: 0,
    completed: 0,
    failed: 0,
    approve: 0,
    comment: 0,
    requestChanges: 0,
    delivered: 0,
    harnessReviews: 0,
    modelReviews: 0,
  };
  let pending = 0;
  let inProgress = 0;
  let completed = 0;
  let failed = 0;
  let approve = 0;
  let comment = 0;
  let requestChanges = 0;
  let delivered = 0;
  let harnessReviews = 0;
  let modelReviews = 0;
  for (const review of reviews) {
    if (review.status === "pending") pending += 1;
    else if (review.status === "in_progress") inProgress += 1;
    else if (review.status === "completed") completed += 1;
    else if (review.status === "failed") failed += 1;

    if (review.verdict === "approve") approve += 1;
    else if (review.verdict === "comment") comment += 1;
    else if (review.verdict === "request_changes") requestChanges += 1;

    if (review.deliveredToTask) delivered += 1;
    if (review.reviewerMode === "harness") harnessReviews += 1;
    else if (review.reviewerMode === "model") modelReviews += 1;
  }
  return {
    ...counts,
    pending,
    inProgress,
    completed,
    failed,
    approve,
    comment,
    requestChanges,
    delivered,
    harnessReviews,
    modelReviews,
  };
}

/** Sort reviews newest-first by `createdAt`, breaking ties by `id`. */
export function sortReviewsNewestFirst(reviews: readonly ReviewRecord[]): ReviewRecord[] {
  return [...reviews].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}

/** Format a packaged code review as crisp Markdown sent to the coding task and copyable from the UI. */
export function formatReviewFeedbackMessage(review: ReviewRecord): string {
  const verdictLabel =
    review.verdict === "approve"
      ? "APPROVE"
      : review.verdict === "request_changes"
        ? "REQUEST CHANGES"
        : "COMMENT";
  const reviewerSource =
    review.reviewerMode === "harness" && review.reviewerHarness !== null
      ? `harness \`${review.reviewerHarness}\``
      : `non-harness model \`${review.reviewerModel ?? "default"}\``;
  const codedBy = review.codedHarness !== null ? ` (coded in \`${review.codedHarness}\`)` : "";

  const lines: string[] = [
    `# Code Review (${review.id}) — ${verdictLabel}`,
    "",
    `- **Task:** ${review.sourceTaskTitle} (\`${review.sourceTaskId}\`)`,
    `- **Reviewed with:** ${reviewerSource}${codedBy}`,
    `- **Code files reviewed:** ${review.changedFiles.length > 0 ? review.changedFiles.map((f) => `\`${f}\``).join(", ") : "none listed"}`,
    "",
    "## Summary",
    review.summary || "Review completed.",
  ];

  if (review.aspectReports.length > 0) {
    lines.push("", "## Aspect Breakdown");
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
      if (f.suggestion !== null && f.suggestion.trim() !== "") {
        lines.push(`  - *Suggestion:* ${f.suggestion.trim()}`);
      }
    }
  } else {
    lines.push("", "## Findings", "No issues found.");
  }

  return lines.join("\n");
}
