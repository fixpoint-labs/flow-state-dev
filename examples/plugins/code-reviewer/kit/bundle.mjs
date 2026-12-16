// ../../examples/plugins/code-reviewer/kit/index.ts
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { defineKit } from "@flow-state-dev/core";
import { harnesses } from "@flow-state-dev/harness-manager/kit";
import { workforce } from "@flow-state-dev/workforce/kit";

// ../../examples/plugins/code-reviewer/kit/capability.ts
import { defineMixin, handler } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import { sendMessage } from "@flow-state-dev/workforce";
import { z as z2 } from "zod";

// ../../examples/plugins/code-reviewer/kit/diff.ts
import { existsSync } from "node:fs";
import { GIT_TIMEOUT_MS, run } from "@flow-state-dev/workspace";

// ../../examples/plugins/code-reviewer/kit/schema.ts
import { z } from "zod";
var DEFAULT_CODE_FILE_EXTENSIONS = [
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
  ".hcl"
];
var DEFAULT_PREFERRED_HARNESSES = ["claude-code", "codex", "cursor"];
var DEFAULT_REVIEW_ASPECTS = [
  "Security",
  "Code Quality",
  "Anti-Bloat",
  "Over Engineering"
];
var reviewStatusSchema = z.enum(["pending", "in_progress", "completed", "failed"]);
var reviewVerdictSchema = z.enum(["approve", "comment", "request_changes"]);
var reviewerModeSchema = z.enum(["harness", "model"]);
var findingSeveritySchema = z.enum(["critical", "high", "medium", "low", "nit"]);
var reviewFindingSchema = z.object({
  id: z.string().min(1),
  aspect: z.string().min(1),
  severity: findingSeveritySchema,
  file: z.string().nullable(),
  line: z.number().int().positive().nullable(),
  title: z.string().min(1),
  detail: z.string(),
  suggestion: z.string().nullable()
});
var aspectReportSchema = z.object({
  aspect: z.string().min(1),
  subTaskId: z.string().nullable(),
  status: z.enum(["pending", "completed", "failed"]),
  reviewerMode: reviewerModeSchema,
  reviewerHarness: z.string().nullable(),
  reviewerModel: z.string().nullable(),
  summary: z.string(),
  findings: z.array(reviewFindingSchema),
  completedAt: z.string().nullable()
});
var reviewRecordSchema = z.object({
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
  completedAt: z.string().nullable()
});
var reviewCountsSchema = z.object({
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
  modelReviews: z.number().int().nonnegative()
});
var codeReviewerConfigSchema = z.object({
  autoReview: z.boolean().optional().describe("Automatically trigger a code review when a task completes with changed code files (default: true)."),
  preferredHarnesses: z.array(z.string().min(1)).min(1).optional().describe("Ordered list of alternate coding harnesses to prefer for reviews (default: claude-code, codex, cursor)."),
  defaultAspects: z.array(z.string().min(1)).min(1).max(8).optional().describe("Default review aspects suggested to Code Reviewer (default: Security, Code Quality, Anti-Bloat, Over Engineering)."),
  reviewModel: z.string().min(1).optional().describe("Fallback non-harness model used when no alternate harness is available (default: intent/chat)."),
  codeFileExtensions: z.array(z.string().regex(/^\.[a-z0-9]+$/i, "Use dotted file extensions such as .ts or .py.")).min(1).optional().describe("File extensions treated as code files when deciding whether to trigger a review.")
}).strict();
function resolveCodeReviewerConfig(config) {
  return {
    autoReview: config.autoReview ?? true,
    preferredHarnesses: config.preferredHarnesses ?? DEFAULT_PREFERRED_HARNESSES,
    defaultAspects: config.defaultAspects ?? DEFAULT_REVIEW_ASPECTS,
    reviewModel: config.reviewModel ?? "intent/chat",
    codeFileExtensions: config.codeFileExtensions ?? DEFAULT_CODE_FILE_EXTENSIONS
  };
}
function reviewKeyFor(sourceTaskId, attempt, round = 0) {
  const safe = sourceTaskId.trim().toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "");
  return round > 0 ? `rev-${safe || "task"}-a${attempt}-r${round}` : `rev-${safe || "task"}-a${attempt}`;
}
function isCodeFile(filePath, extensions = DEFAULT_CODE_FILE_EXTENSIONS) {
  const normalized = filePath.trim().toLowerCase();
  if (normalized === "") return false;
  return extensions.some((ext) => normalized.endsWith(ext.toLowerCase()));
}
function filterCodeFiles(files, extensions = DEFAULT_CODE_FILE_EXTENSIONS) {
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const file of files) {
    const clean = file.trim();
    if (clean === "" || seen.has(clean) || !isCodeFile(clean, extensions)) continue;
    seen.add(clean);
    out.push(clean);
  }
  return out.sort();
}
function countReviews(reviews) {
  const counts = {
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
    modelReviews: 0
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
    modelReviews
  };
}
function sortReviewsNewestFirst(reviews) {
  return [...reviews].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
}
function formatReviewFeedbackMessage(review) {
  const verdictLabel = review.verdict === "approve" ? "APPROVE" : review.verdict === "request_changes" ? "REQUEST CHANGES" : "COMMENT";
  const reviewerSource = review.reviewerMode === "harness" && review.reviewerHarness !== null ? `harness \`${review.reviewerHarness}\`` : `non-harness model \`${review.reviewerModel ?? "default"}\``;
  const codedBy = review.codedHarness !== null ? ` (coded in \`${review.codedHarness}\`)` : "";
  const lines = [
    `# Code Review (${review.id}) \u2014 ${verdictLabel}`,
    "",
    `- **Task:** ${review.sourceTaskTitle} (\`${review.sourceTaskId}\`)`,
    `- **Reviewed with:** ${reviewerSource}${codedBy}`,
    `- **Code files reviewed:** ${review.changedFiles.length > 0 ? review.changedFiles.map((f) => `\`${f}\``).join(", ") : "none listed"}`,
    "",
    "## Summary",
    review.summary || "Review completed."
  ];
  if (review.aspectReports.length > 0) {
    lines.push("", "## Aspect Breakdown");
    for (const aspect of review.aspectReports) {
      const via = aspect.reviewerMode === "harness" && aspect.reviewerHarness !== null ? aspect.reviewerHarness : aspect.reviewerModel ?? "model";
      lines.push(`- **${aspect.aspect}** (${aspect.status}, via \`${via}\`): ${aspect.summary}`);
    }
  }
  if (review.findings.length > 0) {
    lines.push("", "## Findings");
    for (const f of review.findings) {
      const loc = f.file !== null ? f.line !== null ? ` (\`${f.file}:${f.line}\`)` : ` (\`${f.file}\`)` : "";
      lines.push(`- **[${f.severity.toUpperCase()} \xB7 ${f.aspect}] ${f.title}**${loc}: ${f.detail}`);
      if (f.suggestion !== null && f.suggestion.trim() !== "") {
        lines.push(`  - *Suggestion:* ${f.suggestion.trim()}`);
      }
    }
  } else {
    lines.push("", "## Findings", "No issues found.");
  }
  return lines.join("\n");
}

// ../../examples/plugins/code-reviewer/kit/diff.ts
var MAX_DIFF_CHARS = 24e3;
async function gitText(cwd, args) {
  if (!existsSync(cwd)) return null;
  try {
    const out = await run("git", ["-c", "core.hooksPath=/dev/null", ...args], {
      cwd,
      timeoutMs: GIT_TIMEOUT_MS
    });
    return out.stdout;
  } catch {
    return null;
  }
}
async function inspectTaskCodeDiff(options) {
  const { workspacePath, baseCommit, codeFileExtensions } = options;
  if (workspacePath === null || workspacePath.trim() === "" || !existsSync(workspacePath)) {
    return { allChangedFiles: [], codeFiles: [], diff: "", truncated: false };
  }
  const range = baseCommit !== null && baseCommit.trim() !== "" ? `${baseCommit.trim()}...HEAD` : "HEAD~1..HEAD";
  const nameOut = await gitText(workspacePath, ["diff", "--name-only", range]);
  const allChangedFiles = (nameOut ?? "").split(/\r?\n/).map((line) => line.trim()).filter((line) => line !== "");
  const codeFiles = filterCodeFiles(allChangedFiles, codeFileExtensions);
  if (codeFiles.length === 0) {
    return { allChangedFiles, codeFiles: [], diff: "", truncated: false };
  }
  const rawDiff = await gitText(workspacePath, ["diff", range, "--", ...codeFiles]) ?? "";
  const truncated = rawDiff.length > MAX_DIFF_CHARS;
  const diff = truncated ? `${rawDiff.slice(0, MAX_DIFF_CHARS)}

... [diff truncated at ${MAX_DIFF_CHARS} chars]` : rawDiff;
  return { allChangedFiles, codeFiles, diff, truncated };
}
async function selectAlternateHarnesses(installation, codedHarness, preferredHarnesses) {
  const codeWith = installation.sessionFields?.codeWith;
  if (codeWith === void 0) return [];
  const excluded = codedHarness?.trim().toLowerCase() ?? null;
  const candidates = [];
  const seen = /* @__PURE__ */ new Set();
  for (const raw of preferredHarnesses) {
    const id = raw.trim();
    if (id === "" || seen.has(id)) continue;
    seen.add(id);
    if (excluded !== null && id.toLowerCase() === excluded) continue;
    const parsed = await codeWith.schema.safeParseAsync({ harness: id });
    if (parsed.success) candidates.push(id);
  }
  return candidates;
}

// ../../examples/plugins/code-reviewer/kit/store.ts
import { defineResourceCollection } from "@flow-state-dev/core";
var CODE_REVIEWS_COLLECTION = "codeReviews";
var codeReviewsCollection = defineResourceCollection({
  pattern: `${CODE_REVIEWS_COLLECTION}/*`,
  scope: "user",
  flowIsolation: false,
  stateSchema: reviewRecordSchema
});
var codeReviewsResources = {
  [CODE_REVIEWS_COLLECTION]: codeReviewsCollection
};
function collectionOf(ctx) {
  const ref = ctx.resources?.[CODE_REVIEWS_COLLECTION];
  if (ref === void 0) {
    throw new Error(`code-reviewer: resource collection "${CODE_REVIEWS_COLLECTION}" is not declared on this flow.`);
  }
  return ref;
}
async function getReviewRecord(ctx, reviewId) {
  const ref = await collectionOf(ctx).getOptional(reviewId);
  if (ref === void 0) return null;
  const parsed = reviewRecordSchema.safeParse(ref.state);
  return parsed.success ? parsed.data : null;
}
async function listReviewRecords(ctx) {
  const refs = await collectionOf(ctx).list();
  const records = [];
  for (const ref of refs) {
    const parsed = reviewRecordSchema.safeParse(ref.state);
    if (parsed.success) records.push(parsed.data);
  }
  return sortReviewsNewestFirst(records);
}
async function createReviewIfAbsent(ctx, input) {
  const col = collectionOf(ctx);
  const existing = await col.getOptional(input.id);
  if (existing !== void 0) {
    const parsed2 = reviewRecordSchema.safeParse(existing.state);
    if (parsed2.success) return { created: false, review: parsed2.data };
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const initial = {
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
    completedAt: null
  };
  const ref = await col.getOrCreate(input.id, initial);
  const parsed = reviewRecordSchema.safeParse(ref.state);
  return { created: true, review: parsed.success ? parsed.data : initial };
}
async function updateReviewRecord(ctx, reviewId, updater) {
  const ref = await collectionOf(ctx).getOptional(reviewId);
  if (ref === void 0) return null;
  let saved = null;
  await ref.updateState((raw) => {
    const parsed = reviewRecordSchema.safeParse(raw);
    if (!parsed.success) return raw;
    const next = { ...updater(parsed.data), updatedAt: (/* @__PURE__ */ new Date()).toISOString() };
    saved = next;
    return next;
  });
  return saved;
}
async function upsertAspectReport(ctx, reviewId, report) {
  return updateReviewRecord(ctx, reviewId, (current) => {
    const key = report.aspect.trim().toLowerCase();
    const existingIndex = current.aspectReports.findIndex((a) => a.aspect.trim().toLowerCase() === key);
    const aspectReports = existingIndex >= 0 ? current.aspectReports.map((a, idx) => idx === existingIndex ? report : a) : [...current.aspectReports, report];
    const completedAspects = aspectReports.filter((a) => a.status === "completed");
    const harnessAspect = completedAspects.find((a) => a.reviewerMode === "harness" && a.reviewerHarness !== null);
    const modelAspect = completedAspects.find((a) => a.reviewerMode === "model");
    const reviewerMode = harnessAspect !== void 0 ? "harness" : modelAspect !== void 0 ? "model" : current.reviewerMode;
    const reviewerHarness = harnessAspect !== void 0 ? harnessAspect.reviewerHarness : modelAspect !== void 0 && current.reviewerHarness === null ? null : current.reviewerHarness;
    const reviewerModel = harnessAspect !== void 0 ? null : modelAspect !== void 0 ? modelAspect.reviewerModel : current.reviewerModel;
    return {
      ...current,
      status: current.status === "pending" ? "in_progress" : current.status,
      reviewerMode,
      reviewerHarness,
      reviewerModel,
      aspectReports
    };
  });
}
async function finalizeReviewRecord(ctx, reviewId, input) {
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return updateReviewRecord(ctx, reviewId, (current) => ({
    ...current,
    status: input.status ?? "completed",
    verdict: input.verdict,
    summary: input.summary.trim(),
    findings: [...input.findings],
    ...input.deliveredToTask !== void 0 ? { deliveredToTask: input.deliveredToTask } : {},
    ...input.deliveryMessageId !== void 0 ? { deliveryMessageId: input.deliveryMessageId } : {},
    ...input.deliveryError !== void 0 ? { deliveryError: input.deliveryError } : {},
    completedAt: now
  }));
}
async function removeReviewRecord(ctx, reviewId) {
  const col = collectionOf(ctx);
  const existing = await col.getOptional(reviewId);
  if (existing === void 0) return false;
  await col.delete(reviewId);
  return true;
}

// ../../examples/plugins/code-reviewer/kit/capability.ts
var findingInputSchema = z2.object({
  id: z2.string().min(1).optional().describe("Optional finding ID (auto-assigned if omitted, e.g. F-01)."),
  aspect: z2.string().min(1).describe("Review aspect that surfaced the finding (e.g. Security, Anti-Bloat)."),
  severity: findingSeveritySchema.describe("Severity level: critical, high, medium, low, or nit."),
  file: z2.string().nullable().optional().describe("Repository-relative file path, or null if cross-cutting."),
  line: z2.number().int().positive().nullable().optional().describe("1-based line number when known, else null."),
  title: z2.string().min(1).describe("Short, specific title for the finding."),
  detail: z2.string().min(1).describe("Concrete explanation grounded in the diff."),
  suggestion: z2.string().nullable().optional().describe("Actionable fix or simplification.")
});
function createReviewReadTools(config) {
  const listReviewsTool = handler({
    name: "listReviews",
    description: "List code reviews stored in the Review Manager's review collection, optionally filtered by status or verdict.",
    inputSchema: z2.object({
      status: reviewStatusSchema.optional().describe("Filter by review lifecycle status."),
      verdict: reviewVerdictSchema.optional().describe("Filter by verdict (approve, comment, request_changes)."),
      sourceTaskId: z2.string().optional().describe("Filter by the original coding task ID.")
    }),
    outputSchema: z2.object({
      counts: z2.object({
        total: z2.number().int().nonnegative(),
        pending: z2.number().int().nonnegative(),
        inProgress: z2.number().int().nonnegative(),
        completed: z2.number().int().nonnegative(),
        failed: z2.number().int().nonnegative()
      }),
      reviews: z2.array(reviewRecordSchema)
    }),
    resources: codeReviewsResources,
    execute: async (input, ctx) => {
      const all = await listReviewRecords(ctx);
      const filtered = all.filter((review) => {
        if (input.status !== void 0 && review.status !== input.status) return false;
        if (input.verdict !== void 0 && review.verdict !== input.verdict) return false;
        if (input.sourceTaskId !== void 0 && review.sourceTaskId !== input.sourceTaskId) return false;
        return true;
      });
      const counts = countReviews(all);
      return {
        counts: {
          total: counts.total,
          pending: counts.pending,
          inProgress: counts.inProgress,
          completed: counts.completed,
          failed: counts.failed
        },
        reviews: filtered
      };
    }
  });
  const getReviewTool = handler({
    name: "getReview",
    description: "Read one code review resource by its review ID, including all completed aspect sub-task reports, findings, and task delivery status.",
    inputSchema: z2.object({
      reviewId: z2.string().min(1).describe("Review resource ID (e.g. rev-task_123-a1).")
    }),
    outputSchema: z2.object({
      found: z2.boolean(),
      review: reviewRecordSchema.nullable()
    }),
    resources: codeReviewsResources,
    execute: async (input, ctx) => {
      const review = await getReviewRecord(ctx, input.reviewId.trim());
      return { found: review !== null, review };
    }
  });
  const readReviewDiffTool = handler({
    name: "readReviewDiff",
    description: "Read the changed code files and bounded unified diff from the original coding task's checkout for a review ID.",
    inputSchema: z2.object({
      reviewId: z2.string().min(1).describe("Review resource ID.")
    }),
    outputSchema: z2.object({
      found: z2.boolean(),
      codeFiles: z2.array(z2.string()),
      diff: z2.string(),
      truncated: z2.boolean()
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
        codeFileExtensions: config.codeFileExtensions
      });
      return {
        found: true,
        codeFiles: inspected.codeFiles.length > 0 ? [...inspected.codeFiles] : [...review.changedFiles],
        diff: inspected.diff,
        truncated: inspected.truncated
      };
    }
  });
  return { listReviewsTool, getReviewTool, readReviewDiffTool };
}
function createFinalizeAndDeliverTool(options) {
  const { installation, flowKind, boardResources } = options;
  return handler({
    name: "finalizeAndDeliverReview",
    description: "Package all completed aspect sub-task results into the final review resource (verdict, summary, findings) and send the formatted review feedback directly to the original coding task so it has the review feedback.",
    inputSchema: z2.object({
      reviewId: z2.string().min(1).describe("Review resource ID to finalize."),
      verdict: reviewVerdictSchema.describe("Overall verdict: approve, comment, or request_changes."),
      summary: z2.string().min(1).describe("Concise executive summary synthesizing all aspect sub-tasks."),
      findings: z2.array(findingInputSchema).default([]).describe("Deduplicated, prioritized findings across all aspect sub-tasks.")
    }),
    outputSchema: z2.object({
      ok: z2.boolean(),
      review: reviewRecordSchema.nullable(),
      deliveredToTask: z2.boolean(),
      deliveryMessageId: z2.string().nullable(),
      deliveryError: z2.string().nullable()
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
          deliveryError: `Review "${reviewId}" was not found.`
        };
      }
      const normalizedFindings = input.findings.map((finding, index) => ({
        id: finding.id?.trim() || `F-${String(index + 1).padStart(2, "0")}`,
        aspect: finding.aspect.trim(),
        severity: finding.severity,
        file: finding.file ?? null,
        line: finding.line ?? null,
        title: finding.title.trim(),
        detail: finding.detail.trim(),
        suggestion: finding.suggestion ?? null
      }));
      const saved = await finalizeReviewRecord(ctx, reviewId, {
        status: "completed",
        verdict: input.verdict,
        summary: input.summary,
        findings: normalizedFindings
      });
      if (saved === null) {
        return {
          ok: false,
          review: null,
          deliveredToTask: false,
          deliveryMessageId: null,
          deliveryError: `Could not persist review "${reviewId}".`
        };
      }
      const feedbackText = formatReviewFeedbackMessage(saved);
      let deliveredToTask = false;
      let deliveryMessageId = null;
      let deliveryError = null;
      try {
        const sent = await sendMessage(
          ctx,
          installation,
          flowKind,
          { to: { task: saved.sourceTaskId }, text: feedbackText },
          "finalizeAndDeliverReview"
        );
        if (sent.ok) {
          deliveredToTask = true;
          deliveryMessageId = sent.id;
        } else if (sent.error.startsWith("task_running:")) {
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
        deliveryError
      }));
      return {
        ok: true,
        review: updated ?? saved,
        deliveredToTask,
        deliveryMessageId,
        deliveryError
      };
    }
  });
}
function createCodeReviewerCapability(config) {
  const { listReviewsTool, getReviewTool, readReviewDiffTool } = createReviewReadTools(config);
  return defineMixin({
    name: "codeReviewer",
    resources: codeReviewsResources,
    presets: {
      tools: {
        tools: [listReviewsTool, getReviewTool, readReviewDiffTool]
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
              const via = r.reviewerMode === "harness" && r.reviewerHarness !== null ? r.reviewerHarness : r.reviewerMode === "model" ? `model:${r.reviewerModel ?? "default"}` : "pending";
              return `- ${r.id} [${r.status}${r.verdict ? `/${r.verdict}` : ""}] "${r.sourceTaskTitle}" (coded: ${r.codedHarness ?? "unknown"}, reviewer: ${via}, delivered: ${r.deliveredToTask ? "yes" : "no"})`;
            })
          ];
          return lines.join("\n");
        }
      },
      default: ["tools"]
    }
  });
}

// ../../examples/plugins/code-reviewer/kit/flow.ts
import { defineFlow, defineView, handler as handler2 } from "@flow-state-dev/core";
import { z as z3 } from "zod";
var CODE_REVIEWER_API_FLOW = "code-reviewer-ui";
var CODE_REVIEWER_LIST_VIEW = "list";
var CODE_REVIEWER_GET_VIEW = "get";
var listOutputSchema = z3.object({
  autoReview: z3.boolean(),
  defaultAspects: z3.array(z3.string()),
  preferredHarnesses: z3.array(z3.string()),
  counts: reviewCountsSchema,
  reviews: z3.array(reviewRecordSchema)
});
function createCodeReviewerApiFlow(config) {
  const listView = defineView({
    scope: "user",
    description: "Every code review resource left by the Review Manager, newest first, with live status counts.",
    block: handler2({
      name: CODE_REVIEWER_LIST_VIEW,
      inputSchema: z3.object({}),
      outputSchema: listOutputSchema,
      resources: codeReviewsResources,
      execute: async (_input, ctx) => {
        const reviews = await listReviewRecords(ctx);
        return {
          autoReview: config.autoReview,
          defaultAspects: [...config.defaultAspects],
          preferredHarnesses: [...config.preferredHarnesses],
          counts: countReviews(reviews),
          reviews
        };
      }
    })
  });
  const getView = defineView({
    scope: "user",
    description: "Read one code review resource by ID.",
    block: handler2({
      name: CODE_REVIEWER_GET_VIEW,
      inputSchema: z3.object({ reviewId: z3.string().min(1) }),
      outputSchema: z3.object({ found: z3.boolean(), review: reviewRecordSchema.nullable() }),
      resources: codeReviewsResources,
      execute: async (input, ctx) => {
        const review = await getReviewRecord(ctx, input.reviewId.trim());
        return { found: review !== null, review };
      }
    })
  });
  const removeAction = handler2({
    name: "remove",
    inputSchema: z3.object({ reviewId: z3.string().min(1) }),
    outputSchema: z3.object({ removed: z3.boolean() }),
    resources: codeReviewsResources,
    execute: async (input, ctx) => ({
      removed: await removeReviewRecord(ctx, input.reviewId.trim())
    })
  });
  return defineFlow({
    kind: CODE_REVIEWER_API_FLOW,
    description: "Read and manage per-review resources stored in the Review Manager's codeReviews/* collection.",
    actions: {
      remove: { inputSchema: removeAction.inputSchema, block: removeAction }
    },
    views: {
      [CODE_REVIEWER_LIST_VIEW]: listView,
      [CODE_REVIEWER_GET_VIEW]: getView
    }
  })({ id: CODE_REVIEWER_API_FLOW });
}

// ../../examples/plugins/code-reviewer/kit/hook.ts
import { handler as handler3 } from "@flow-state-dev/core";
import { dispatchThroughSeam } from "@flow-state-dev/core/internal";
import { reviewRequestedHook } from "@flow-state-dev/harness-manager/kit";
import { taskSettledHook } from "@flow-state-dev/orchestration/internal";
import { deriveWorkerSessionId } from "@flow-state-dev/workforce";
import { CONVERSATION_LEDGER_ID } from "@flow-state-dev/workforce/internal";
var REVIEW_MANAGER_WORKER = "review-manager";
var REVIEW_MANAGER_FLOW = "review-manager";
var CODE_REVIEWER_WORKER = "code-reviewer";
var CODE_REVIEWER_FLOW = "code-reviewer";
var INTAKE_REVIEW_ACTION = "intakeReview";
function codingOutputOf(output) {
  if (typeof output !== "object" || output === null) return null;
  const record = output;
  const path = typeof record.path === "string" && record.path.trim() !== "" ? record.path.trim() : null;
  const baseCommit = typeof record.baseCommit === "string" && record.baseCommit.trim() !== "" ? record.baseCommit.trim() : null;
  const branch = typeof record.branch === "string" && record.branch.trim() !== "" ? record.branch.trim() : null;
  const commits = typeof record.commits === "number" && Number.isFinite(record.commits) ? record.commits : 0;
  const answer = typeof record.answer === "string" && record.answer.trim() !== "" ? record.answer.trim() : null;
  if (path === null) return null;
  return { path, baseCommit, branch, commits, answer };
}
function codedHarnessOf(task) {
  const fromSpend = task.spend?.harness;
  if (typeof fromSpend === "string" && fromSpend.trim() !== "") return fromSpend.trim();
  const fromInput = task.input?.harness;
  if (typeof fromInput === "string" && fromInput.trim() !== "") return fromInput.trim();
  return null;
}
function isReviewInput(input) {
  if (typeof input !== "object" || input === null) return false;
  const record = input;
  return record.__codeReview === true || record.kind === "review" || record.kind === "aspect";
}
function isReviewTask(task) {
  if (task.assignee === REVIEW_MANAGER_WORKER || task.assignee === CODE_REVIEWER_WORKER) return true;
  return isReviewInput(task.input);
}
async function dispatchReviewIntake(ctx, payload, from) {
  const identity = ctx.session.identity;
  if (identity.userId === void 0 || identity.orgId === void 0) return;
  const reviewManagerSessionId = await deriveWorkerSessionId({
    userId: identity.userId,
    orgId: identity.orgId,
    flow: REVIEW_MANAGER_FLOW,
    criteria: { worker: REVIEW_MANAGER_WORKER }
  });
  const outcome = await dispatchThroughSeam(ctx, {
    type: "internal",
    action: INTAKE_REVIEW_ACTION,
    flowKind: REVIEW_MANAGER_FLOW,
    session: {
      id: reviewManagerSessionId,
      state: { workerId: REVIEW_MANAGER_WORKER }
    },
    payload,
    from
  });
  if (!outcome.ok && outcome.refused !== "flow-not-found") {
    console.warn("[code-reviewer] could not dispatch review intake to Review Manager", {
      reviewId: payload.reviewId,
      sourceTaskId: payload.sourceTaskId,
      refused: outcome.refused
    });
  }
}
function createReviewRequestedHook(config) {
  return handler3({
    name: "code-reviewer-on-review-requested",
    inputSchema: reviewRequestedHook.inputSchema,
    resources: codeReviewsResources,
    execute: async (event, ctx) => {
      if (!config.autoReview) return {};
      if (isReviewInput(event.taskInput)) return {};
      let codeFiles = filterCodeFiles(event.changedFiles, config.codeFileExtensions);
      if (codeFiles.length === 0 && event.changedFiles.length === 0 && event.workspacePath !== null) {
        const inspected = await inspectTaskCodeDiff({
          workspacePath: event.workspacePath,
          baseCommit: event.baseCommit,
          codeFileExtensions: config.codeFileExtensions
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
          taskAnswer: null
        },
        "code-reviewer-review-requested"
      );
      return {};
    }
  });
}
function createTaskSettledReviewHook(config) {
  return handler3({
    name: "code-reviewer-on-task-settled",
    inputSchema: taskSettledHook.inputSchema,
    resources: codeReviewsResources,
    execute: async ({ notice, task, board }, ctx) => {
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
        codeFileExtensions: config.codeFileExtensions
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
          taskAnswer: output.answer !== null ? output.answer.slice(0, 2e3) : null
        },
        "code-reviewer-task-settled"
      );
      return {};
    }
  });
}

// ../../examples/plugins/code-reviewer/kit/review-flows.ts
import { defineFlow as defineFlow2, generator, handler as handler4, router, sequencer } from "@flow-state-dev/core";
import { isTerminalStatus } from "@flow-state-dev/orchestration/tasks";
import { taskWorkerInputSchema } from "@flow-state-dev/orchestration/task-board";
import {
  answerTextOf,
  defineSessionBoard,
  doorTask,
  workerConfigOf,
  workerConfigSchema,
  workerFlow,
  workerIdentityPrompt,
  workerTaskEntry
} from "@flow-state-dev/workforce";
import { conversationLedgerAt } from "@flow-state-dev/workforce/internal";
import { z as z4 } from "zod";
var CODER_WORKER = "teammates.coder";
var aspectRunStateSchema = z4.object({
  reviewId: z4.string().min(1),
  aspect: z4.string().min(1),
  subTaskId: z4.string().min(1),
  codedHarness: z4.string().nullable(),
  workspacePath: z4.string().nullable(),
  baseCommit: z4.string().nullable(),
  changedFiles: z4.array(z4.string()),
  diffText: z4.string(),
  candidates: z4.array(z4.string()),
  triedIndex: z4.number().int().nonnegative(),
  activeChildTaskId: z4.string().nullable()
});
var codeReviewerSessionShape = {
  reviewSessionRole: z4.enum(["orchestrator", "aspect"]).nullable().default(null),
  activeReviewId: z4.string().nullable().default(null),
  aspectRun: aspectRunStateSchema.nullable().default(null)
};
var CODE_REVIEWER_SERVER_OWNED = ["reviewSessionRole", "activeReviewId", "aspectRun"];
var intakeReviewInputSchema = z4.object({
  reviewId: z4.string().min(1),
  sourceTaskId: z4.string().min(1),
  sourceAttempt: z4.number().int().nonnegative(),
  sourceRound: z4.number().int().nonnegative().default(0),
  sourceTaskTitle: z4.string(),
  sourceTaskGoal: z4.string(),
  sourceBoardSession: z4.string().min(1),
  sourceTaskSession: z4.string().nullable(),
  codedHarness: z4.string().nullable(),
  branch: z4.string().nullable(),
  baseCommit: z4.string().nullable(),
  workspacePath: z4.string().nullable(),
  changedFiles: z4.array(z4.string()),
  taskAnswer: z4.string().nullable()
});
function pluginWorkerConfigSchema() {
  return workerConfigSchema().extend({
    icon: z4.string().optional(),
    color: z4.string().optional(),
    model: z4.string().optional()
  });
}
function buildReviewTaskGoal(payload, config) {
  const lines = [
    `Review the completed coding task "${payload.sourceTaskTitle}" (taskId: ${payload.sourceTaskId}).`,
    `Review resource ID: ${payload.reviewId}`,
    `Coded with harness: ${payload.codedHarness ?? "unknown"}`,
    ...payload.branch !== null ? [`Branch: ${payload.branch}`] : [],
    `Changed code files (${payload.changedFiles.length}):`,
    ...payload.changedFiles.map((file) => `- ${file}`),
    "",
    `Suggested review aspects to assign as sub-tasks to yourself (\`code-reviewer\`): ${config.defaultAspects.join(", ")}.`,
    'Assign focused aspect sub-tasks to `code-reviewer` with `session: "new"` and `input.kind = "aspect"`. Once all sub-tasks complete, package their findings and call `finalizeAndDeliverReview` to persist the final review and send feedback back to the coding task.'
  ];
  return lines.join("\n");
}
function buildAspectPrompt(input) {
  const lines = [
    `You are performing a focused **${input.aspect}** code review (review ID: ${input.reviewId}).`,
    "IMPORTANT: This is a READ-ONLY code review. Do NOT modify, create, or commit any files.",
    ...input.codedHarness !== null ? [`The original code was written with harness "${input.codedHarness}". Provide an independent ${input.aspect} review.`] : [],
    "",
    `Changed code files (${input.changedFiles.length}):`,
    ...input.changedFiles.map((file) => `- ${file}`),
    "",
    "Unified diff of changed code files:",
    "```diff",
    input.diffText.trim() !== "" ? input.diffText : "(diff unavailable \u2014 inspect the listed files if present)",
    "```",
    "",
    "Return a concise JSON object (or markdown if needed) with shape:",
    '{"summary": "<1-3 sentence assessment for this aspect>", "findings": [{"severity": "critical|high|medium|low|nit", "file": "<path or null>", "line": <number or null>, "title": "<short title>", "detail": "<concrete issue>", "suggestion": "<fix or null>"}]}'
  ];
  return lines.join("\n");
}
function parseAspectReviewOutput(aspect, rawText) {
  const trimmed = rawText.trim();
  if (trimmed === "") {
    return { summary: `${aspect} review completed with no issues noted.`, findings: [] };
  }
  const candidateJson = extractJsonObject(trimmed);
  if (candidateJson !== null) {
    try {
      const parsed = JSON.parse(candidateJson);
      const summary = typeof parsed.summary === "string" && parsed.summary.trim() !== "" ? parsed.summary.trim() : `${aspect} review completed.`;
      const findings = [];
      if (Array.isArray(parsed.findings)) {
        for (let i = 0; i < parsed.findings.length; i += 1) {
          const item = parsed.findings[i];
          if (typeof item !== "object" || item === null) continue;
          const title = typeof item.title === "string" ? item.title.trim() : "";
          const detail = typeof item.detail === "string" ? item.detail.trim() : "";
          if (title === "" && detail === "") continue;
          const sevParsed = findingSeveritySchema.safeParse(item.severity);
          const severity = sevParsed.success ? sevParsed.data : "medium";
          findings.push({
            id: typeof item.id === "string" && item.id.trim() !== "" ? item.id.trim() : `${aspect.slice(0, 3).toUpperCase()}-${String(i + 1).padStart(2, "0")}`,
            aspect,
            severity,
            file: typeof item.file === "string" && item.file.trim() !== "" ? item.file.trim() : null,
            line: typeof item.line === "number" && Number.isInteger(item.line) && item.line > 0 ? item.line : null,
            title: title || detail.slice(0, 80),
            detail: detail || title,
            suggestion: typeof item.suggestion === "string" && item.suggestion.trim() !== "" ? item.suggestion.trim() : null
          });
        }
      }
      return { summary, findings };
    } catch {
    }
  }
  const firstParagraph = trimmed.split(/\n{2,}/)[0]?.trim() ?? trimmed;
  return {
    summary: firstParagraph.slice(0, 500),
    findings: []
  };
}
function extractJsonObject(text) {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced !== null && fenced[1] !== void 0) {
    const inner = fenced[1].trim();
    if (inner.startsWith("{") && inner.endsWith("}")) return inner;
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start >= 0 && end > start) {
    return text.slice(start, end + 1);
  }
  return null;
}
function formatAspectReportText(report) {
  const via = report.reviewerMode === "harness" && report.reviewerHarness !== null ? `harness:${report.reviewerHarness}` : `model:${report.reviewerModel ?? "default"}`;
  const lines = [
    `Aspect: ${report.aspect} (${report.status}, reviewed via ${via})`,
    `Summary: ${report.summary}`
  ];
  if (report.findings.length > 0) {
    lines.push("Findings:");
    for (const f of report.findings) {
      const loc = f.file !== null ? f.line !== null ? ` (${f.file}:${f.line})` : ` (${f.file})` : "";
      lines.push(`- [${f.severity}] ${f.title}${loc}: ${f.detail}`);
    }
  } else {
    lines.push("Findings: none.");
  }
  return lines.join("\n");
}
function buildWorkerSessionConfig(installation, stateShape, extraServerOwned) {
  const base = installation.session(stateShape);
  return {
    ...base,
    serverOwned: [.../* @__PURE__ */ new Set([...base.serverOwned ?? [], ...extraServerOwned])]
  };
}
function createResolveWorkerHook(installation, flowKind) {
  return handler4({
    name: `${flowKind}-resolve-worker`,
    inputSchema: z4.unknown(),
    outputSchema: z4.object({ worker: z4.string() }),
    resources: { ...installation.resources },
    execute: async (_input, ctx) => ({
      worker: (await installation.resolveWorker(ctx, flowKind)).id
    })
  });
}
function createReviewManagerWorkerFlow(config) {
  return workerFlow(
    (installation) => {
      const board = defineSessionBoard({
        installation,
        flowKind: REVIEW_MANAGER_FLOW,
        seed: async () => [{ worker: CODE_REVIEWER_WORKER }]
      });
      const { listReviewsTool, getReviewTool, readReviewDiffTool } = createReviewReadTools(config);
      const createTaskBlock = board.actions.createTask_tasks.block;
      const managerTurn = generator({
        name: "review-manager-turn",
        model: (_input, ctx) => {
          const configured = workerConfigOf(ctx).model;
          return typeof configured === "string" && configured.trim() !== "" ? configured : config.reviewModel;
        },
        inputSchema: z4.object({ message: z4.string() }),
        outputSchema: z4.string(),
        maxSteps: 16,
        resources: { ...installation.resources, ...board.resources, ...codeReviewsResources },
        uses: [board.tools, board.messages, board.delegateTools, board.questions, board.progress, board.steers],
        tools: [listReviewsTool, getReviewTool, readReviewDiffTool],
        prompt: [
          (_input, ctx) => workerIdentityPrompt(ctx, installation),
          (_input, ctx) => {
            const instructions = workerConfigOf(ctx).instructions;
            return typeof instructions === "string" && instructions.trim() !== "" ? instructions : "You are the Review Manager. Never review code inline; delegate reviews to `code-reviewer` with `createTask`.";
          }
        ],
        context: [
          async (_input, ctx) => {
            const reviews = await listReviewRecords(ctx);
            if (reviews.length === 0) return "Review Manager log: no code reviews recorded yet.";
            const recent = reviews.slice(0, 8).map((r) => {
              const via = r.reviewerMode === "harness" && r.reviewerHarness !== null ? `harness:${r.reviewerHarness}` : r.reviewerMode === "model" ? `model:${r.reviewerModel ?? "default"}` : "pending";
              return `- ${r.id} [${r.status}${r.verdict ? `/${r.verdict}` : ""}] ${r.sourceTaskTitle} (coded: ${r.codedHarness ?? "unknown"}, reviewed: ${via}, delivered: ${r.deliveredToTask})`;
            });
            return `Review Manager log (${reviews.length} total):
${recent.join("\n")}`;
          }
        ],
        user: (input) => input.message,
        history: true
      });
      const plannedTurn = board.planned(managerTurn);
      const prepareIntake = handler4({
        name: "review-manager-prepare-intake",
        inputSchema: intakeReviewInputSchema,
        outputSchema: z4.object({
          skip: z4.boolean(),
          reviewId: z4.string(),
          taskInput: z4.record(z4.unknown()).optional()
        }),
        resources: { ...installation.resources, ...codeReviewsResources },
        execute: async (input, ctx) => {
          const { created } = await createReviewIfAbsent(ctx, {
            id: input.reviewId,
            sourceTaskId: input.sourceTaskId,
            sourceAttempt: input.sourceAttempt,
            sourceRound: input.sourceRound,
            sourceTaskTitle: input.sourceTaskTitle,
            sourceTaskGoal: input.sourceTaskGoal,
            sourceBoardSession: input.sourceBoardSession,
            sourceTaskSession: input.sourceTaskSession,
            codedHarness: input.codedHarness,
            branch: input.branch,
            baseCommit: input.baseCommit,
            workspacePath: input.workspacePath,
            changedFiles: input.changedFiles
          });
          if (!created) {
            return { skip: true, reviewId: input.reviewId };
          }
          return {
            skip: false,
            reviewId: input.reviewId,
            taskInput: {
              assignee: CODE_REVIEWER_WORKER,
              title: `Review: ${input.sourceTaskTitle}`,
              goal: buildReviewTaskGoal(input, config),
              session: "new",
              input: {
                kind: "review",
                reviewId: input.reviewId,
                sourceTaskId: input.sourceTaskId,
                sourceBoardSession: input.sourceBoardSession,
                codedHarness: input.codedHarness,
                workspacePath: input.workspacePath,
                baseCommit: input.baseCommit,
                branch: input.branch,
                changedFiles: [...input.changedFiles]
              }
            }
          };
        }
      });
      const skipIntake = handler4({
        name: "review-manager-skip-intake",
        inputSchema: z4.object({ skip: z4.boolean(), reviewId: z4.string(), taskInput: z4.record(z4.unknown()).optional() }),
        outputSchema: z4.object({ reviewId: z4.string(), queued: z4.boolean(), reviewTaskId: z4.string().nullable() }),
        execute: (input) => ({ reviewId: input.reviewId, queued: false, reviewTaskId: null })
      });
      const recordFiledReviewTask = handler4({
        name: "review-manager-record-filed-task",
        inputSchema: z4.object({
          reviewId: z4.string(),
          created: z4.unknown()
        }),
        outputSchema: z4.object({ reviewId: z4.string(), queued: z4.boolean(), reviewTaskId: z4.string().nullable() }),
        resources: codeReviewsResources,
        execute: async (input, ctx) => {
          const created = input.created;
          const reviewTaskId = typeof created?.taskId === "string" ? created.taskId : typeof created?.task?.id === "string" ? created.task.id : null;
          if (reviewTaskId !== null) {
            await updateReviewRecord(ctx, input.reviewId, (current) => ({
              ...current,
              reviewTaskId
            }));
          }
          return { reviewId: input.reviewId, queued: created?.ok === true, reviewTaskId };
        }
      });
      const fileCodeReviewerTaskSeq = sequencer({
        name: "review-manager-file-code-reviewer",
        inputSchema: z4.object({ skip: z4.boolean(), reviewId: z4.string(), taskInput: z4.record(z4.unknown()).optional() }),
        stateSchema: z4.object({ reviewId: z4.string().nullable().default(null) })
      }).tap(
        handler4({
          name: "review-manager-remember-id",
          inputSchema: z4.object({ reviewId: z4.string() }).passthrough(),
          outputSchema: z4.void(),
          execute: async (input, ctx) => {
            await ctx.sequencer.patchState({ reviewId: input.reviewId });
          }
        })
      ).step((input) => input.taskInput, createTaskBlock).step(
        (created, ctx) => ({
          reviewId: String(ctx.sequencer?.state?.reviewId ?? ""),
          created
        }),
        recordFiledReviewTask
      );
      const intakeRouter = router({
        name: "review-manager-intake-router",
        inputSchema: z4.object({ skip: z4.boolean(), reviewId: z4.string(), taskInput: z4.record(z4.unknown()).optional() }),
        routes: [skipIntake, fileCodeReviewerTaskSeq],
        execute: (input) => input.skip ? skipIntake : fileCodeReviewerTaskSeq
      });
      const intakeBlock = sequencer({
        name: "review-manager-intake",
        inputSchema: intakeReviewInputSchema
      }).step(prepareIntake).step(intakeRouter);
      const door = doorTask(z4.object({ message: z4.string() }));
      return defineFlow2({
        kind: REVIEW_MANAGER_FLOW,
        description: "Review Manager worker flow: coordinates code reviews by delegating to Code Reviewer.",
        configSchema: pluginWorkerConfigSchema(),
        session: buildWorkerSessionConfig(installation, board.sessionStateShape, board.serverOwned),
        request: { hooks: { requestStarted: [createResolveWorkerHook(installation, REVIEW_MANAGER_FLOW)] } },
        resources: { ...installation.resources, ...board.resources, ...codeReviewsResources },
        actions: {
          respond: {
            ...door,
            userMessage: (input) => input.message,
            block: sequencer({ name: "review-manager-respond", inputSchema: door.inputSchema }).step(
              (input) => ({ message: input.message }),
              plannedTurn
            )
          },
          ...board.actions
        },
        views: board.views,
        internal: {
          actions: {
            // Fixed policy: settled Code Reviewer tasks land as a quiet line on Review Manager's session
            // without running review reasoning in Review Manager's main UI conversation.
            ...board.entries(plannedTurn, () => "fixed"),
            [INTAKE_REVIEW_ACTION]: {
              inputSchema: intakeReviewInputSchema,
              block: intakeBlock
            }
          }
        },
        task: {
          actions: {
            work: workerTaskEntry({
              name: "review-manager-work",
              turn: plannedTurn
            })
          }
        }
      });
    },
    { roles: ["contributor", "manager"], showSettings: ["icon", "color", "model"] }
  );
}
function createCodeReviewerWorkerFlow(config) {
  return workerFlow(
    (installation) => {
      const board = defineSessionBoard({
        installation,
        flowKind: CODE_REVIEWER_FLOW,
        seed: async () => [{ worker: CODER_WORKER }]
      });
      const { listReviewsTool, getReviewTool, readReviewDiffTool } = createReviewReadTools(config);
      const finalizeAndDeliverTool = createFinalizeAndDeliverTool({
        installation,
        flowKind: CODE_REVIEWER_FLOW,
        boardResources: board.resources
      });
      const createTaskBlock = board.actions.createTask_tasks.block;
      const orchestratorGenerator = generator({
        name: "code-reviewer-orchestrator",
        model: (_input, ctx) => {
          const configured = workerConfigOf(ctx).model;
          return typeof configured === "string" && configured.trim() !== "" ? configured : config.reviewModel;
        },
        inputSchema: z4.object({ message: z4.string() }),
        outputSchema: z4.string(),
        maxSteps: 20,
        resources: { ...installation.resources, ...board.resources, ...codeReviewsResources },
        uses: [board.tools, board.messages, board.delegateTools, board.questions, board.progress, board.steers],
        tools: [listReviewsTool, getReviewTool, readReviewDiffTool, finalizeAndDeliverTool],
        prompt: [
          (_input, ctx) => workerIdentityPrompt(ctx, installation),
          (_input, ctx) => {
            const instructions = workerConfigOf(ctx).instructions;
            return typeof instructions === "string" && instructions.trim() !== "" ? instructions : "You are the Code Reviewer. Assign multiple focused aspect sub-tasks to yourself (`code-reviewer`) and package them into one review once all sub-tasks finish.";
          }
        ],
        context: [
          async (_input, ctx) => {
            const reviewId = ctx.session.state.activeReviewId;
            if (typeof reviewId !== "string" || reviewId === "") return null;
            const review = await getReviewRecord(ctx, reviewId);
            if (review === null) return null;
            const lines = [
              `Active review resource: ${review.id} (status: ${review.status})`,
              `Source task: ${review.sourceTaskTitle} (${review.sourceTaskId})`,
              `Coded with harness: ${review.codedHarness ?? "unknown"}`,
              `Changed code files: ${review.changedFiles.join(", ") || "none"}`,
              `Default suggested aspects: ${config.defaultAspects.join(", ")}`
            ];
            if (review.aspectReports.length > 0) {
              lines.push("", `Completed aspect sub-task reports (${review.aspectReports.length}):`);
              for (const report of review.aspectReports) {
                lines.push("---", formatAspectReportText(report));
              }
              lines.push(
                "",
                "All aspect sub-tasks are done. Synthesize them into a single cohesive review and call `finalizeAndDeliverReview` now."
              );
            } else {
              lines.push(
                "",
                'No aspect sub-tasks have completed yet. Decide which aspects to review and call `createTask` for each with `assignee: "code-reviewer"`, `session: "new"`, and `input: { kind: "aspect", reviewId, aspect, codedHarness, workspacePath, baseCommit, changedFiles }`.'
              );
            }
            return lines.join("\n");
          }
        ],
        user: (input) => input.message,
        history: true
      });
      const plannedOrchestrator = board.planned(orchestratorGenerator);
      const aspectFallbackModel = generator({
        name: "code-reviewer-aspect-model",
        model: () => config.reviewModel,
        inputSchema: z4.object({
          reviewId: z4.string(),
          aspect: z4.string(),
          subTaskId: z4.string(),
          prompt: z4.string()
        }),
        outputSchema: z4.string(),
        maxSteps: 4,
        prompt: "You are a senior code reviewer performing a focused single-aspect code review. Be concrete, cite file paths and lines from the diff, avoid fluff, and respond with the requested JSON object.",
        user: (input) => input.prompt
      });
      const saveModelAspectReport = handler4({
        name: "code-reviewer-save-model-aspect",
        inputSchema: z4.object({
          reviewId: z4.string(),
          aspect: z4.string(),
          subTaskId: z4.string(),
          rawText: z4.string()
        }),
        outputSchema: z4.string(),
        resources: codeReviewsResources,
        execute: async (input, ctx) => {
          const parsed = parseAspectReviewOutput(input.aspect, input.rawText);
          const report = {
            aspect: input.aspect,
            subTaskId: input.subTaskId,
            status: "completed",
            reviewerMode: "model",
            reviewerHarness: null,
            reviewerModel: config.reviewModel,
            summary: parsed.summary,
            findings: parsed.findings,
            completedAt: (/* @__PURE__ */ new Date()).toISOString()
          };
          await upsertAspectReport(ctx, input.reviewId, report);
          return formatAspectReportText(report);
        }
      });
      const runFallbackModelSeq = sequencer({
        name: "code-reviewer-run-fallback-model",
        inputSchema: z4.object({
          reviewId: z4.string(),
          aspect: z4.string(),
          subTaskId: z4.string(),
          prompt: z4.string()
        }),
        stateSchema: z4.object({
          reviewId: z4.string().default(""),
          aspect: z4.string().default(""),
          subTaskId: z4.string().default("")
        })
      }).tap(
        handler4({
          name: "code-reviewer-remember-fallback-meta",
          inputSchema: z4.object({ reviewId: z4.string(), aspect: z4.string(), subTaskId: z4.string() }).passthrough(),
          outputSchema: z4.void(),
          execute: async (input, ctx) => {
            await ctx.sequencer.patchState({
              reviewId: input.reviewId,
              aspect: input.aspect,
              subTaskId: input.subTaskId
            });
          }
        })
      ).step(aspectFallbackModel).step(
        (rawText, ctx) => {
          const st = ctx.sequencer.state;
          return { reviewId: st.reviewId, aspect: st.aspect, subTaskId: st.subTaskId, rawText };
        },
        saveModelAspectReport
      );
      const dispatchHarnessTaskInputSchema = z4.object({
        candidate: z4.string(),
        aspect: z4.string(),
        taskInput: z4.record(z4.unknown())
      });
      const recordHarnessChildId = handler4({
        name: "code-reviewer-record-harness-child",
        inputSchema: z4.object({
          candidate: z4.string(),
          aspect: z4.string(),
          created: z4.unknown()
        }),
        outputSchema: z4.string(),
        execute: async (input, ctx) => {
          const created = input.created;
          const childId = typeof created?.taskId === "string" ? created.taskId : typeof created?.task?.id === "string" ? created.task.id : null;
          const current = ctx.session.state.aspectRun;
          if (current !== null && current !== void 0) {
            await ctx.session.patchState({
              aspectRun: { ...current, activeChildTaskId: childId }
            });
          }
          return `Dispatched ${input.aspect} review to alternate harness ${input.candidate}.`;
        }
      });
      const dispatchHarnessSeq = sequencer({
        name: "code-reviewer-dispatch-harness",
        inputSchema: dispatchHarnessTaskInputSchema,
        stateSchema: z4.object({ candidate: z4.string().default(""), aspect: z4.string().default("") })
      }).tap(
        handler4({
          name: "code-reviewer-remember-harness-meta",
          inputSchema: dispatchHarnessTaskInputSchema,
          outputSchema: z4.void(),
          execute: async (input, ctx) => {
            await ctx.sequencer.patchState({ candidate: input.candidate, aspect: input.aspect });
          }
        })
      ).step((input) => input.taskInput, createTaskBlock).step(
        (created, ctx) => {
          const st = ctx.sequencer.state;
          return { candidate: st.candidate, aspect: st.aspect, created };
        },
        recordHarnessChildId
      );
      const aspectPlanSchema = z4.discriminatedUnion("mode", [
        z4.object({
          mode: z4.literal("harness"),
          candidate: z4.string(),
          aspect: z4.string(),
          taskInput: z4.record(z4.unknown())
        }),
        z4.object({
          mode: z4.literal("model"),
          reviewId: z4.string(),
          aspect: z4.string(),
          subTaskId: z4.string(),
          prompt: z4.string()
        })
      ]);
      const prepareAspectWork = handler4({
        name: "code-reviewer-prepare-aspect",
        inputSchema: taskWorkerInputSchema.passthrough(),
        outputSchema: aspectPlanSchema,
        resources: { ...installation.resources, ...codeReviewsResources },
        execute: async (task, ctx) => {
          const raw = task.input ?? {};
          const reviewId = typeof raw.reviewId === "string" && raw.reviewId.trim() !== "" ? raw.reviewId.trim() : task.taskId;
          const aspect = typeof raw.aspect === "string" && raw.aspect.trim() !== "" ? raw.aspect.trim() : "General";
          const existing = await getReviewRecord(ctx, reviewId);
          const codedHarness = typeof raw.codedHarness === "string" && raw.codedHarness.trim() !== "" ? raw.codedHarness.trim() : existing?.codedHarness ?? null;
          const workspacePath = typeof raw.workspacePath === "string" && raw.workspacePath.trim() !== "" ? raw.workspacePath.trim() : existing?.workspacePath ?? null;
          const baseCommit = typeof raw.baseCommit === "string" && raw.baseCommit.trim() !== "" ? raw.baseCommit.trim() : existing?.baseCommit ?? null;
          const changedFiles = Array.isArray(raw.changedFiles) ? raw.changedFiles.filter((f) => typeof f === "string" && f.trim() !== "") : existing?.changedFiles ?? [];
          const inspected = await inspectTaskCodeDiff({
            workspacePath,
            baseCommit,
            codeFileExtensions: config.codeFileExtensions
          });
          const effectiveFiles = inspected.codeFiles.length > 0 ? [...inspected.codeFiles] : changedFiles;
          const diffText = inspected.diff;
          const candidates = await selectAlternateHarnesses(
            installation,
            codedHarness,
            config.preferredHarnesses
          );
          await upsertAspectReport(ctx, reviewId, {
            aspect,
            subTaskId: task.taskId,
            status: "pending",
            reviewerMode: candidates.length > 0 ? "harness" : "model",
            reviewerHarness: candidates[0] ?? null,
            reviewerModel: candidates.length > 0 ? null : config.reviewModel,
            summary: "",
            findings: [],
            completedAt: null
          });
          const prompt = buildAspectPrompt({
            reviewId,
            aspect,
            changedFiles: effectiveFiles,
            diffText,
            codedHarness
          });
          if (candidates.length > 0) {
            const candidate = candidates[0];
            const runState = {
              reviewId,
              aspect,
              subTaskId: task.taskId,
              codedHarness,
              workspacePath,
              baseCommit,
              changedFiles: effectiveFiles,
              diffText,
              candidates,
              triedIndex: 0,
              activeChildTaskId: null
            };
            await ctx.session.patchState({
              reviewSessionRole: "aspect",
              activeReviewId: reviewId,
              aspectRun: runState,
              codingRun: { harness: candidate }
            });
            return {
              mode: "harness",
              candidate,
              aspect,
              taskInput: {
                assignee: CODER_WORKER,
                title: `${aspect} review (${candidate})`,
                goal: prompt,
                session: "new",
                input: { __codeReview: true }
              }
            };
          }
          await ctx.session.patchState({
            reviewSessionRole: "aspect",
            activeReviewId: reviewId,
            aspectRun: {
              reviewId,
              aspect,
              subTaskId: task.taskId,
              codedHarness,
              workspacePath,
              baseCommit,
              changedFiles: effectiveFiles,
              diffText,
              candidates: [],
              triedIndex: 0,
              activeChildTaskId: null
            }
          });
          return {
            mode: "model",
            reviewId,
            aspect,
            subTaskId: task.taskId,
            prompt
          };
        }
      });
      const aspectWorkRouter = router({
        name: "code-reviewer-aspect-work-router",
        inputSchema: aspectPlanSchema,
        routes: [dispatchHarnessSeq, runFallbackModelSeq],
        execute: (plan) => plan.mode === "harness" ? dispatchHarnessSeq : runFallbackModelSeq
      });
      const aspectWorkSeq = sequencer({
        name: "code-reviewer-aspect-work",
        inputSchema: taskWorkerInputSchema.passthrough()
      }).step(prepareAspectWork).step(aspectWorkRouter);
      const prepareOrchestratorWork = handler4({
        name: "code-reviewer-prepare-orchestrator",
        inputSchema: taskWorkerInputSchema.passthrough(),
        outputSchema: z4.object({ message: z4.string() }),
        resources: codeReviewsResources,
        execute: async (task, ctx) => {
          const raw = task.input ?? {};
          const reviewId = typeof raw.reviewId === "string" && raw.reviewId.trim() !== "" ? raw.reviewId.trim() : null;
          await ctx.session.patchState({
            reviewSessionRole: "orchestrator",
            activeReviewId: reviewId
          });
          if (reviewId !== null) {
            await updateReviewRecord(ctx, reviewId, (current) => ({
              ...current,
              status: "in_progress",
              reviewTaskId: task.taskId
            }));
          }
          const header = task.title ? `${task.title}

${task.goal}` : task.goal;
          return { message: header };
        }
      });
      const orchestratorWorkSeq = sequencer({
        name: "code-reviewer-orchestrator-work",
        inputSchema: taskWorkerInputSchema.passthrough()
      }).step(prepareOrchestratorWork).step(plannedOrchestrator);
      const workRouter = router({
        name: "code-reviewer-work-router",
        inputSchema: taskWorkerInputSchema.passthrough(),
        routes: [aspectWorkSeq, orchestratorWorkSeq],
        execute: (task) => {
          const raw = task.input ?? {};
          return raw.kind === "aspect" ? aspectWorkSeq : orchestratorWorkSeq;
        }
      });
      const settledDecisionSchema = z4.discriminatedUnion("action", [
        z4.object({ action: z4.literal("done"), text: z4.string() }),
        z4.object({
          action: z4.literal("retry-harness"),
          candidate: z4.string(),
          aspect: z4.string(),
          taskInput: z4.record(z4.unknown())
        }),
        z4.object({
          action: z4.literal("fallback-model"),
          reviewId: z4.string(),
          aspect: z4.string(),
          subTaskId: z4.string(),
          prompt: z4.string()
        }),
        z4.object({ action: z4.literal("orchestrate"), message: z4.string() })
      ]);
      const decideSettledTurn = handler4({
        name: "code-reviewer-decide-settled",
        inputSchema: z4.object({ message: z4.string() }),
        outputSchema: settledDecisionSchema,
        resources: { ...board.resources, ...codeReviewsResources },
        execute: async (input, ctx) => {
          const state = ctx.session.state;
          if (state.reviewSessionRole === "aspect" && state.aspectRun !== null && state.aspectRun !== void 0) {
            const run2 = state.aspectRun;
            const ledger = await conversationLedgerAt(ctx);
            const child = run2.activeChildTaskId !== null ? ledger?.get(run2.activeChildTaskId) : ledger?.list().sort((a, b) => b.createdAt - a.createdAt)[0];
            const triedHarness = run2.candidates[run2.triedIndex] ?? null;
            if (child?.status === "completed") {
              const rawAnswer = answerTextOf(child.output) ?? "";
              const parsed = parseAspectReviewOutput(run2.aspect, rawAnswer);
              const report = {
                aspect: run2.aspect,
                subTaskId: run2.subTaskId,
                status: "completed",
                reviewerMode: "harness",
                reviewerHarness: triedHarness,
                reviewerModel: null,
                summary: parsed.summary,
                findings: parsed.findings,
                completedAt: (/* @__PURE__ */ new Date()).toISOString()
              };
              await upsertAspectReport(ctx, run2.reviewId, report);
              return { action: "done", text: formatAspectReportText(report) };
            }
            const nextIndex = run2.triedIndex + 1;
            if (nextIndex < run2.candidates.length) {
              const nextCandidate = run2.candidates[nextIndex];
              const prompt = buildAspectPrompt({
                reviewId: run2.reviewId,
                aspect: run2.aspect,
                changedFiles: run2.changedFiles,
                diffText: run2.diffText,
                codedHarness: run2.codedHarness
              });
              await ctx.session.patchState({
                aspectRun: { ...run2, triedIndex: nextIndex, activeChildTaskId: null },
                codingRun: { harness: nextCandidate }
              });
              return {
                action: "retry-harness",
                candidate: nextCandidate,
                aspect: run2.aspect,
                taskInput: {
                  assignee: CODER_WORKER,
                  title: `${run2.aspect} review (${nextCandidate})`,
                  goal: prompt,
                  session: "new",
                  input: { __codeReview: true }
                }
              };
            }
            return {
              action: "fallback-model",
              reviewId: run2.reviewId,
              aspect: run2.aspect,
              subTaskId: run2.subTaskId,
              prompt: buildAspectPrompt({
                reviewId: run2.reviewId,
                aspect: run2.aspect,
                changedFiles: run2.changedFiles,
                diffText: run2.diffText,
                codedHarness: run2.codedHarness
              })
            };
          }
          if (state.reviewSessionRole === "orchestrator") {
            const ledger = await conversationLedgerAt(ctx);
            const allTasks = ledger?.list() ?? [];
            const stillOpen = allTasks.filter((t) => !isTerminalStatus(t.status));
            if (stillOpen.length > 0) {
              return {
                action: "done",
                text: `Waiting for ${stillOpen.length} remaining aspect sub-task(s) to complete.`
              };
            }
          }
          return { action: "orchestrate", message: input.message };
        }
      });
      const returnSettledText = handler4({
        name: "code-reviewer-return-text",
        inputSchema: z4.object({ action: z4.literal("done"), text: z4.string() }),
        outputSchema: z4.string(),
        execute: (input) => input.text
      });
      const settledRouter = router({
        name: "code-reviewer-settled-router",
        inputSchema: settledDecisionSchema,
        routes: [returnSettledText, dispatchHarnessSeq, runFallbackModelSeq, plannedOrchestrator],
        execute: (decision) => {
          if (decision.action === "done") return returnSettledText;
          if (decision.action === "retry-harness") return dispatchHarnessSeq;
          if (decision.action === "fallback-model") return runFallbackModelSeq;
          return plannedOrchestrator;
        }
      });
      const settledTurn = sequencer({
        name: "code-reviewer-settled-turn",
        inputSchema: z4.object({ message: z4.string() })
      }).step(decideSettledTurn).step(settledRouter);
      const door = doorTask(z4.object({ message: z4.string() }));
      return defineFlow2({
        kind: CODE_REVIEWER_FLOW,
        description: "Code Reviewer worker flow: fans out aspect sub-tasks to itself on an alternate harness (or fallback model), then packages and delivers review feedback.",
        configSchema: pluginWorkerConfigSchema(),
        session: buildWorkerSessionConfig(
          installation,
          { ...board.sessionStateShape, ...codeReviewerSessionShape },
          [...board.serverOwned, ...CODE_REVIEWER_SERVER_OWNED]
        ),
        request: { hooks: { requestStarted: [createResolveWorkerHook(installation, CODE_REVIEWER_FLOW)] } },
        resources: { ...installation.resources, ...board.resources, ...codeReviewsResources },
        actions: {
          respond: {
            ...door,
            userMessage: (input) => input.message,
            block: sequencer({ name: "code-reviewer-respond", inputSchema: door.inputSchema }).step(
              (input) => ({ message: input.message }),
              plannedOrchestrator
            )
          },
          ...board.actions
        },
        views: board.views,
        internal: {
          actions: {
            ...board.entries(settledTurn, () => "judgment")
          }
        },
        task: {
          actions: {
            work: workerTaskEntry({
              name: "code-reviewer-work",
              block: workRouter
            })
          }
        }
      });
    },
    { roles: ["contributor", "manager"], showSettings: ["icon", "color", "model"] }
  );
}

// ../../examples/plugins/code-reviewer/kit/index.ts
var TEAMMATES_KIT = {
  kitName: "teammates",
  slots: {
    panelTabs: "teammates.panelTabs",
    taskReview: "teammates.taskReview"
  }
};
function uiEntry(file) {
  return join(dirname(fileURLToPath(import.meta.url)), "..", "ui", file);
}
var index_default = defineKit({
  name: "code-reviewer",
  config: codeReviewerConfigSchema,
  requires: [TEAMMATES_KIT, workforce, harnesses],
  contributes: ({ config }) => {
    const resolved = resolveCodeReviewerConfig(config);
    return {
      [workforce.slots.workerFlows]: {
        [REVIEW_MANAGER_FLOW]: createReviewManagerWorkerFlow(resolved),
        [CODE_REVIEWER_FLOW]: createCodeReviewerWorkerFlow(resolved)
      },
      [harnesses.slots.hooks.reviewRequested]: [createReviewRequestedHook(resolved)],
      [workforce.slots.hooks.taskSettled]: [createTaskSettledReviewHook(resolved)],
      [workforce.slots.uses]: [createCodeReviewerCapability(resolved)],
      [TEAMMATES_KIT.slots.panelTabs]: {
        "code-reviewer/reviews": {
          title: "Reviews",
          label: "Reviews",
          order: 5,
          worker: REVIEW_MANAGER_WORKER,
          entry: uiEntry("reviews-panel.tsx")
        }
      },
      [TEAMMATES_KIT.slots.taskReview]: {
        "code-reviewer/task-review": {
          title: "Automated Code Review",
          order: 10,
          entry: uiEntry("task-review-card.tsx")
        }
      }
    };
  },
  install: ({ config }) => {
    const resolved = resolveCodeReviewerConfig(config);
    return {
      flows: [createCodeReviewerApiFlow(resolved)]
    };
  }
});
export {
  index_default as default
};
