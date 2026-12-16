/**
 * Custom Workforce worker flows contributed by the Code Reviewer plugin:
 *
 * 1. `review-manager` (`REVIEW_MANAGER_FLOW`):
 *    - Owns the user-facing Review Manager worker conversation and task board.
 *    - Never performs reviews inline in its main UI session.
 *    - Exposes an internal `intakeReview` entry (called by `taskSettled` hook)
 *      that creates a dedicated review resource in `codeReviews/*` and files a
 *      new task to `code-reviewer` on Review Manager's board.
 *
 * 2. `code-reviewer` (`CODE_REVIEWER_FLOW`):
 *    - Parent review task (`kind: "review"`): inspects the diff and assigns
 *      multiple focused aspect sub-tasks (Security, Code Quality, Anti-Bloat,
 *      Over Engineering, ...) to ITSELF (`assignee: "code-reviewer"`).
 *    - Aspect sub-task (`kind: "aspect"`): runs each aspect review on a coding
 *      harness DIFFERENT from the one that coded the original task, directly
 *      and read-only in that task's own folder (where its change is), trying
 *      the next candidate when one is not ready or fails, and falling back to
 *      a normal non-harness driven model when no alternate harness can run.
 *      It is never a coding task: it gets no checkout, setup, checks, commits
 *      or review gate of its own, so nothing waits on the user.
 *    - Once all aspect sub-tasks settle, the parent Code Reviewer packages the
 *      findings into the review resource and delivers feedback back to the
 *      original coding task via `finalizeAndDeliverReview`.
 */
import { defineFlow, generator, handler, router, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Harness } from "@flow-state-dev/core/harness";
import type { HarnessWorkerFlow, HarnessesInHand } from "@flow-state-dev/harness-manager/kit";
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
  workerTaskEntry,
  type WorkerInstallation,
  type WorkerTaskBlockInput,
} from "@flow-state-dev/workforce";
import { conversationLedgerAt } from "@flow-state-dev/workforce/internal";
import { existsSync } from "node:fs";
import { z } from "zod";
import { createFinalizeAndDeliverTool, createReviewReadTools } from "./capability";
import { inspectTaskCodeDiff, selectAlternateHarnesses } from "./diff";
import {
  CODE_REVIEWER_FLOW,
  CODE_REVIEWER_WORKER,
  INTAKE_REVIEW_ACTION,
  REVIEW_MANAGER_FLOW,
  type IntakeReviewPayload,
} from "./hook";
import {
  findingSeveritySchema,
  type AspectReport,
  type ResolvedCodeReviewerConfig,
  type ReviewFinding,
} from "./schema";
import {
  codeReviewsResources,
  createReviewIfAbsent,
  getReviewRecord,
  listReviewRecords,
  updateReviewRecord,
  upsertAspectReport,
} from "./store";

/** The level an aspect review's harness runs at: it reads the coding task's folder and writes nothing. */
const REVIEW_ACCESS = "read-only" as const;

/** Session state of an aspect sub-task: which review it serves, and the folder its harness reads. */
const aspectRunStateSchema = z.object({
  reviewId: z.string().min(1),
  aspect: z.string().min(1),
  subTaskId: z.string().min(1),
  workspacePath: z.string().nullable(),
});
type AspectRunState = z.infer<typeof aspectRunStateSchema>;

/** What an aspect sub-task runs: its prompt, and the harnesses to try in order (the model comes after). */
const aspectPlanSchema = z.object({
  reviewId: z.string(),
  aspect: z.string(),
  subTaskId: z.string(),
  candidates: z.array(z.string()),
  prompt: z.string(),
});
type AspectPlan = z.infer<typeof aspectPlanSchema>;

/** Extra session state fields carried by `code-reviewer` sessions. */
const codeReviewerSessionShape = {
  reviewSessionRole: z.enum(["orchestrator", "aspect"]).nullable().default(null),
  activeReviewId: z.string().nullable().default(null),
  aspectRun: aspectRunStateSchema.nullable().default(null),
} as const;

const CODE_REVIEWER_SERVER_OWNED = ["reviewSessionRole", "activeReviewId", "aspectRun"] as const;

/** Input schema for the internal `intakeReview` entry on Review Manager. */
const intakeReviewInputSchema = z.object({
  reviewId: z.string().min(1),
  sourceTaskId: z.string().min(1),
  sourceAttempt: z.number().int().nonnegative(),
  sourceRound: z.number().int().nonnegative().default(0),
  sourceTaskTitle: z.string(),
  sourceTaskGoal: z.string(),
  sourceBoardSession: z.string().min(1),
  sourceTaskSession: z.string().nullable(),
  codedHarness: z.string().nullable(),
  branch: z.string().nullable(),
  baseCommit: z.string().nullable(),
  workspacePath: z.string().nullable(),
  changedFiles: z.array(z.string()),
  taskAnswer: z.string().nullable(),
});

/** Worker config schema shared by Review Manager and Code Reviewer (preserves all contract keys unchanged). */
function pluginWorkerConfigSchema() {
  return workerConfigSchema().extend({
    icon: z.string().optional(),
    color: z.string().optional(),
    model: z.string().optional(),
  });
}

/** The longest review-task title the UI shows whole. */
const MAX_TITLE_CHARS = 60;

/**
 * Clip a coding task's title (or goal) to a short title at a word boundary:
 * the fallback when the model can't name the change.
 */
export function clipTitle(text: string, max = MAX_TITLE_CHARS): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (flat.length <= max) return flat;
  const cut = flat.slice(0, max - 1);
  const atWord = cut.lastIndexOf(" ");
  return `${(atWord > max / 2 ? cut.slice(0, atWord) : cut).replace(/[\s.,;:—-]+$/, "")}…`;
}

/**
 * Build the brief handed from Review Manager to Code Reviewer: what the coding
 * task was asked to do (in full), where its change is, and how to run the
 * review. The title stays short; everything a reviewer needs lives here.
 */
function buildReviewTaskGoal(payload: IntakeReviewPayload, config: ResolvedCodeReviewerConfig): string {
  const lines = [
    `Review the change made by coding task ${payload.sourceTaskId} before it is merged.`,
    "",
    "## What the coding task was asked to do",
    ...payload.sourceTaskGoal.trim().split(/\r?\n/).map((line) => `> ${line}`),
    "",
    "## Where the change is",
    `- Coded with harness: ${payload.codedHarness ?? "unknown"}`,
    ...(payload.branch !== null ? [`- Branch: ${payload.branch}`] : []),
    ...(payload.baseCommit !== null ? [`- Base commit: ${payload.baseCommit}`] : []),
    ...(payload.workspacePath !== null
      ? [`- Folder: ${payload.workspacePath} (each aspect reviewer reads it there, read-only)`]
      : ["- Folder: unknown (aspect reviewers get the diff inline)"]),
    `- Review resource: ${payload.reviewId}`,
    `- Changed code files (${payload.changedFiles.length}):`,
    ...payload.changedFiles.map((file) => `  - ${file}`),
    "",
    "## How to run this review",
    `1. File one aspect sub-task per aspect (suggested: ${config.defaultAspects.join(", ")}) with \`createTask\`, assigned to yourself (\`code-reviewer\`) with \`session: "new"\` and \`input.kind = "aspect"\`.`,
    "   Give each a short title (\"<Aspect> review — <a few words naming the change>\") and a goal that says what to check for that aspect in THIS change.",
    "2. Once every aspect sub-task is done, package their findings and call `finalizeAndDeliverReview` to save the review and send it to the coding task.",
  ];
  return lines.join("\n");
}

/** Build the focused read-only prompt sent to an alternate coding harness or fallback model for one aspect. */
function buildAspectPrompt(input: {
  readonly reviewId: string;
  readonly aspect: string;
  readonly changedFiles: readonly string[];
  readonly diffText: string;
  readonly codedHarness: string | null;
  /** The reviewer runs in the coding task's own folder, with the change checked out. */
  readonly inFolder: boolean;
}): string {
  const lines = [
    `You are performing a focused **${input.aspect}** code review (review ID: ${input.reviewId}).`,
    "IMPORTANT: This is a READ-ONLY code review. Do NOT modify, create, or commit any files.",
    ...(input.inFolder
      ? ["Your working folder is the coding task's own checkout, with the change below checked out: read the changed files and their callers there."]
      : []),
    ...(input.codedHarness !== null
      ? [`The original code was written with harness "${input.codedHarness}". Provide an independent ${input.aspect} review.`]
      : []),
    "",
    `Changed code files (${input.changedFiles.length}):`,
    ...input.changedFiles.map((file) => `- ${file}`),
    "",
    "Unified diff of changed code files:",
    "```diff",
    input.diffText.trim() !== "" ? input.diffText : "(diff unavailable — inspect the listed files if present)",
    "```",
    "",
    "Return a concise JSON object (or markdown if needed) with shape:",
    '{"summary": "<1-3 sentence assessment for this aspect>", "findings": [{"severity": "critical|high|medium|low|nit", "file": "<path or null>", "line": <number or null>, "title": "<short title>", "detail": "<concrete issue>", "suggestion": "<fix or null>"}]}',
  ];
  return lines.join("\n");
}

/**
 * Parse an aspect reviewer's output (from either an alternate harness or the
 * fallback model) into a normalized `{ summary, findings }` pair. Accepts
 * strict JSON, fenced JSON, or plain Markdown/text without throwing.
 */
export function parseAspectReviewOutput(
  aspect: string,
  rawText: string,
): { summary: string; findings: ReviewFinding[] } {
  const trimmed = rawText.trim();
  if (trimmed === "") {
    return { summary: `${aspect} review completed with no issues noted.`, findings: [] };
  }

  const candidateJson = extractJsonObject(trimmed);
  if (candidateJson !== null) {
    try {
      const parsed = JSON.parse(candidateJson) as {
        summary?: unknown;
        findings?: unknown;
      };
      const summary =
        typeof parsed.summary === "string" && parsed.summary.trim() !== ""
          ? parsed.summary.trim()
          : `${aspect} review completed.`;
      const findings: ReviewFinding[] = [];
      if (Array.isArray(parsed.findings)) {
        for (let i = 0; i < parsed.findings.length; i += 1) {
          const item = parsed.findings[i] as Record<string, unknown> | null;
          if (typeof item !== "object" || item === null) continue;
          const title = typeof item.title === "string" ? item.title.trim() : "";
          const detail = typeof item.detail === "string" ? item.detail.trim() : "";
          if (title === "" && detail === "") continue;
          const sevParsed = findingSeveritySchema.safeParse(item.severity);
          const severity = sevParsed.success ? sevParsed.data : "medium";
          findings.push({
            id:
              typeof item.id === "string" && item.id.trim() !== ""
                ? item.id.trim()
                : `${aspect.slice(0, 3).toUpperCase()}-${String(i + 1).padStart(2, "0")}`,
            aspect,
            severity,
            file: typeof item.file === "string" && item.file.trim() !== "" ? item.file.trim() : null,
            line:
              typeof item.line === "number" && Number.isInteger(item.line) && item.line > 0
                ? item.line
                : null,
            title: title || detail.slice(0, 80),
            detail: detail || title,
            suggestion:
              typeof item.suggestion === "string" && item.suggestion.trim() !== ""
                ? item.suggestion.trim()
                : null,
          });
        }
      }
      return { summary, findings };
    } catch {
      // Fall through to plain-text summary handling.
    }
  }

  const firstParagraph = trimmed.split(/\n{2,}/)[0]?.trim() ?? trimmed;
  return {
    summary: firstParagraph.slice(0, 500),
    findings: [],
  };
}

function extractJsonObject(text: string): string | null {
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fenced !== null && fenced[1] !== undefined) {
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

/** Format an aspect report as a crisp text summary returned to the parent Code Reviewer task. */
function formatAspectReportText(report: AspectReport): string {
  const via =
    report.reviewerMode === "harness" && report.reviewerHarness !== null
      ? `harness:${report.reviewerHarness}`
      : `model:${report.reviewerModel ?? "default"}`;
  const lines = [
    `Aspect: ${report.aspect} (${report.status}, reviewed via ${via})`,
    `Summary: ${report.summary}`,
  ];
  if (report.findings.length > 0) {
    lines.push("Findings:");
    for (const f of report.findings) {
      const loc = f.file !== null ? (f.line !== null ? ` (${f.file}:${f.line})` : ` (${f.file})`) : "";
      lines.push(`- [${f.severity}] ${f.title}${loc}: ${f.detail}`);
    }
  } else {
    lines.push("Findings: none.");
  }
  return lines.join("\n");
}

/** A trimmed non-empty string, or `null`. */
function nonEmpty(value: unknown): string | null {
  return typeof value === "string" && value.trim() !== "" ? value.trim() : null;
}

/** The folder an aspect sub-task's harness reads: the coding task's own checkout, from session state. */
function reviewFolderOf(ctx: { session: { state: unknown } }): string {
  const run = (ctx.session.state as { aspectRun?: AspectRunState | null }).aspectRun;
  if (run?.workspacePath == null) {
    throw new Error("[code-reviewer] this aspect sub-task has no coding-task folder to review in.");
  }
  return run.workspacePath;
}

/**
 * One aspect review on `harness`, run directly and read-only in the coding
 * task's own folder: no coding task, so no checkout, setup, checks, commits or
 * review gate. Throws (so `stepAny` tries the next chain) when the harness is
 * not a candidate for this review, can't hold a read-only run, isn't ready, or
 * its run fails.
 */
function harnessAspectReview(harness: Harness, inHand: HarnessesInHand) {
  const agent = harness.agent({
    cwd: reviewFolderOf,
    worktree: reviewFolderOf,
    resume: () => null,
    onSession: () => undefined,
    onUsage: () => undefined,
    access: () => REVIEW_ACCESS,
  });

  const eligible = handler({
    name: `code-reviewer-aspect-${harness.id}-eligible`,
    inputSchema: aspectPlanSchema,
    outputSchema: z.object({ prompt: z.string() }),
    execute: async (plan: AspectPlan) => {
      if (!plan.candidates.includes(harness.id)) {
        throw new Error(`[code-reviewer] ${harness.id} is not a reviewer candidate for this change.`);
      }
      if (agent.enforcesAccess?.includes(REVIEW_ACCESS) !== true) {
        throw new Error(`[code-reviewer] ${harness.id} can't hold a read-only run, so it doesn't review.`);
      }
      const refused = await inHand.refusal(harness.id);
      if (refused !== undefined) throw new Error(refused);
      return { prompt: plan.prompt };
    },
  });

  const saveReport = handler({
    name: `code-reviewer-aspect-${harness.id}-save`,
    inputSchema: z.object({ status: z.string(), outcome: z.string().nullable(), finalMessage: z.string().nullable() }).passthrough(),
    outputSchema: z.string(),
    resources: codeReviewsResources,
    execute: async (handle, ctx) => {
      // Only a run that finished counts: an interrupted one (no outcome, no message) would read as "no issues".
      if (handle.status !== "completed" || handle.outcome === "failed" || (handle.finalMessage ?? "").trim() === "") {
        throw new Error(`[code-reviewer] ${harness.id}'s review run didn't finish (${handle.status}, ${handle.outcome ?? "no outcome"}).`);
      }
      const run = (ctx.session.state as { aspectRun?: AspectRunState | null }).aspectRun!;
      const parsed = parseAspectReviewOutput(run.aspect, handle.finalMessage ?? "");
      const report: AspectReport = {
        aspect: run.aspect,
        subTaskId: run.subTaskId,
        status: "completed",
        reviewerMode: "harness",
        reviewerHarness: harness.id,
        reviewerModel: null,
        summary: parsed.summary,
        findings: parsed.findings,
        completedAt: new Date().toISOString(),
      };
      await upsertAspectReport(ctx, run.reviewId, report);
      return formatAspectReportText(report);
    },
  });

  return sequencer({ name: `code-reviewer-aspect-via-${harness.id}`, inputSchema: aspectPlanSchema })
    .step(eligible)
    .step(agent)
    .step(saveReport);
}

/** Merge `installation.session(...)` with board + custom server-owned fields without duplicates. */
function buildWorkerSessionConfig(
  installation: WorkerInstallation,
  stateShape: Record<string, z.ZodTypeAny>,
  extraServerOwned: readonly string[],
) {
  const base = installation.session(stateShape as never);
  return {
    ...base,
    serverOwned: [...new Set([...(base.serverOwned ?? []), ...extraServerOwned])],
  };
}

/** Load and verify the session's worker at the start of every request (including resumed turns). */
function createResolveWorkerHook(installation: WorkerInstallation, flowKind: string) {
  return handler({
    name: `${flowKind}-resolve-worker`,
    inputSchema: z.unknown(),
    outputSchema: z.object({ worker: z.string() }),
    resources: { ...installation.resources },
    execute: async (_input, ctx) => ({
      worker: (await installation.resolveWorker(ctx, flowKind)).id,
    }),
  });
}

/**
 * Build the `review-manager` worker flow contributed to `workforce.slots.workerFlows`.
 */
export function createReviewManagerWorkerFlow(config: ResolvedCodeReviewerConfig) {
  return workerFlow(
    (installation) => {
      const board = defineSessionBoard({
        installation,
        flowKind: REVIEW_MANAGER_FLOW,
        seed: async () => [{ worker: CODE_REVIEWER_WORKER }],
      });
      const { listReviewsTool, getReviewTool, readReviewDiffTool } = createReviewReadTools(config);
      const createTaskBlock = (board.actions as Record<string, { block: any }>).createTask_tasks!.block;

      const managerTurn = generator({
        name: "review-manager-turn",
        model: (_input, ctx) => {
          const configured = workerConfigOf(ctx).model;
          return typeof configured === "string" && configured.trim() !== "" ? configured : config.reviewModel;
        },
        inputSchema: z.object({ message: z.string() }),
        outputSchema: z.string(),
        maxSteps: 16,
        resources: { ...installation.resources, ...board.resources, ...codeReviewsResources },
        uses: [board.tools, board.messages, board.delegateTools, board.questions, board.progress, board.steers],
        tools: [listReviewsTool, getReviewTool, readReviewDiffTool],
        prompt: [
          (_input, ctx) => workerIdentityPrompt(ctx, installation),
          (_input, ctx) => {
            const instructions = workerConfigOf(ctx).instructions;
            return typeof instructions === "string" && instructions.trim() !== ""
              ? instructions
              : "You are the Review Manager. Never review code inline; delegate reviews to `code-reviewer` with `createTask`.";
          },
        ],
        context: [
          async (_input, ctx) => {
            const reviews = await listReviewRecords(ctx);
            if (reviews.length === 0) return "Review Manager log: no code reviews recorded yet.";
            const recent = reviews.slice(0, 8).map((r) => {
              const via =
                r.reviewerMode === "harness" && r.reviewerHarness !== null
                  ? `harness:${r.reviewerHarness}`
                  : r.reviewerMode === "model"
                    ? `model:${r.reviewerModel ?? "default"}`
                    : "pending";
              return `- ${r.id} [${r.status}${r.verdict ? `/${r.verdict}` : ""}] ${r.sourceTaskTitle} (coded: ${r.codedHarness ?? "unknown"}, reviewed: ${via}, delivered: ${r.deliveredToTask})`;
            });
            return `Review Manager log (${reviews.length} total):\n${recent.join("\n")}`;
          },
        ],
        user: (input) => input.message,
        history: true,
      });

      const plannedTurn = board.planned(managerTurn);

      const prepareIntake = handler({
        name: "review-manager-prepare-intake",
        inputSchema: intakeReviewInputSchema,
        outputSchema: z.object({
          skip: z.boolean(),
          reviewId: z.string(),
          taskInput: z.record(z.unknown()).optional(),
          titleInput: z.object({ sourceTaskTitle: z.string(), sourceTaskGoal: z.string(), changedFiles: z.array(z.string()) }).optional(),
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
            changedFiles: input.changedFiles,
          });
          if (!created) {
            return { skip: true, reviewId: input.reviewId };
          }
          return {
            skip: false,
            reviewId: input.reviewId,
            titleInput: {
              sourceTaskTitle: input.sourceTaskTitle,
              sourceTaskGoal: input.sourceTaskGoal,
              changedFiles: [...input.changedFiles],
            },
            taskInput: {
              assignee: CODE_REVIEWER_WORKER,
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
                changedFiles: [...input.changedFiles],
              },
            },
          };
        },
      });

      const skipIntake = handler({
        name: "review-manager-skip-intake",
        inputSchema: z.object({ skip: z.boolean(), reviewId: z.string(), taskInput: z.record(z.unknown()).optional() }).passthrough(),
        outputSchema: z.object({ reviewId: z.string(), queued: z.boolean(), reviewTaskId: z.string().nullable() }),
        execute: (input) => ({ reviewId: input.reviewId, queued: false, reviewTaskId: null }),
      });

      const recordFiledReviewTask = handler({
        name: "review-manager-record-filed-task",
        inputSchema: z.object({
          reviewId: z.string(),
          created: z.unknown(),
        }),
        outputSchema: z.object({ reviewId: z.string(), queued: z.boolean(), reviewTaskId: z.string().nullable() }),
        resources: codeReviewsResources,
        execute: async (input, ctx) => {
          const created = input.created as { ok?: boolean; taskId?: string; task?: { id?: string } } | undefined;
          const reviewTaskId =
            typeof created?.taskId === "string"
              ? created.taskId
              : typeof created?.task?.id === "string"
                ? created.task.id
                : null;
          if (reviewTaskId !== null) {
            await updateReviewRecord(ctx, input.reviewId, (current) => ({
              ...current,
              reviewTaskId,
            }));
          }
          return { reviewId: input.reviewId, queued: created?.ok === true, reviewTaskId };
        },
      });

      // A short title naming the change, from the model; the clipped source title when it can't.
      const titleInputSchema = z.object({ sourceTaskTitle: z.string(), sourceTaskGoal: z.string(), changedFiles: z.array(z.string()) });
      const modelTitle = generator({
        name: "review-manager-short-title",
        model: () => config.reviewModel,
        inputSchema: titleInputSchema,
        outputSchema: z.object({ title: z.string() }),
        prompt:
          "Name a code change for a review task's title: 3 to 6 words, sentence case, no trailing period, " +
          "saying what the change does (for example \"Plugin kit path test\"). Respond with {\"title\": \"...\"}.",
        user: (input) =>
          [`Task title: ${input.sourceTaskTitle}`, "", "Task:", input.sourceTaskGoal, "", `Changed files: ${input.changedFiles.join(", ")}`].join("\n"),
      });
      const checkedTitle = handler({
        name: "review-manager-check-title",
        inputSchema: z.object({ title: z.string() }),
        outputSchema: z.string(),
        execute: (output) => {
          const title = output.title.replace(/\s+/g, " ").replace(/[.\s]+$/, "").trim();
          if (title === "" || title.length > MAX_TITLE_CHARS) throw new Error(`[code-reviewer] unusable review title: "${title}"`);
          return title;
        },
      });
      const clippedTitle = handler({
        name: "review-manager-clipped-title",
        inputSchema: titleInputSchema,
        outputSchema: z.string(),
        execute: (input) => clipTitle(input.sourceTaskTitle.trim() || input.sourceTaskGoal),
      });
      const shortTitle = sequencer({ name: "review-manager-short-title-or-clip", inputSchema: titleInputSchema }).stepAny([
        sequencer({ name: "review-manager-model-title", inputSchema: titleInputSchema }).step(modelTitle).step(checkedTitle),
        clippedTitle,
      ]);

      const fileCodeReviewerTaskSeq = sequencer({
        name: "review-manager-file-code-reviewer",
        inputSchema: z.object({ skip: z.boolean(), reviewId: z.string(), taskInput: z.record(z.unknown()).optional(), titleInput: titleInputSchema.optional() }),
        stateSchema: z.object({
          reviewId: z.string().nullable().default(null),
          taskInput: z.record(z.unknown()).nullable().default(null),
        }),
      })
        .tap(
          handler({
            name: "review-manager-remember-id",
            inputSchema: z.object({ reviewId: z.string(), taskInput: z.record(z.unknown()).optional() }).passthrough(),
            outputSchema: z.void(),
            execute: async (input, ctx) => {
              await ctx.sequencer!.patchState({ reviewId: input.reviewId, taskInput: input.taskInput ?? null });
            },
          }),
        )
        .step((input) => input.titleInput!, shortTitle)
        .step(
          (title: unknown, ctx: BlockContext) => ({
            ...((ctx.sequencer?.state as { taskInput?: Record<string, unknown> | null } | undefined)?.taskInput ?? {}),
            title: `Review: ${String(title)}`,
          }),
          createTaskBlock,
        )
        .step(
          (created, ctx) => ({
            reviewId: String((ctx.sequencer?.state as { reviewId?: string | null } | undefined)?.reviewId ?? ""),
            created,
          }),
          recordFiledReviewTask,
        );

      const intakeRouter = router({
        name: "review-manager-intake-router",
        inputSchema: z.object({ skip: z.boolean(), reviewId: z.string(), taskInput: z.record(z.unknown()).optional() }).passthrough(),
        routes: [skipIntake, fileCodeReviewerTaskSeq],
        execute: (input) => (input.skip ? skipIntake : fileCodeReviewerTaskSeq),
      });

      const intakeBlock = sequencer({
        name: "review-manager-intake",
        inputSchema: intakeReviewInputSchema,
      })
        .step(prepareIntake)
        .step(intakeRouter);

      const door = doorTask(z.object({ message: z.string() }));

      return defineFlow({
        kind: REVIEW_MANAGER_FLOW,
        description: "Review Manager worker flow: coordinates code reviews by delegating to Code Reviewer.",
        configSchema: pluginWorkerConfigSchema(),
        session: buildWorkerSessionConfig(installation, board.sessionStateShape, board.serverOwned),
        request: { hooks: { requestStarted: [createResolveWorkerHook(installation, REVIEW_MANAGER_FLOW)] } },
        resources: { ...installation.resources, ...board.resources, ...codeReviewsResources },
        actions: {
          respond: {
            ...door,
            userMessage: (input: { message: string }) => input.message,
            block: sequencer({ name: "review-manager-respond", inputSchema: door.inputSchema }).step(
              (input: { message: string }) => ({ message: input.message }),
              plannedTurn,
            ),
          },
          ...board.actions,
        },
        views: board.views,
        internal: {
          actions: {
            // Fixed policy: settled Code Reviewer tasks land as a quiet line on Review Manager's session
            // without running review reasoning in Review Manager's main UI conversation.
            ...board.entries(plannedTurn, () => "fixed"),
            [INTAKE_REVIEW_ACTION]: {
              inputSchema: intakeReviewInputSchema,
              block: intakeBlock,
            },
          },
        },
        task: {
          actions: {
            work: workerTaskEntry({
              name: "review-manager-work",
              turn: plannedTurn,
            }),
          },
        },
      });
    },
    { roles: ["contributor", "manager"], showSettings: ["icon", "color", "model"] },
  );
}

/**
 * Build the `code-reviewer` worker flow, contributed through the harnesses
 * kit's `workerFlows` slot so it is built with the app's harnesses in hand.
 */
export function createCodeReviewerWorkerFlow(config: ResolvedCodeReviewerConfig): HarnessWorkerFlow {
  return (inHand) => workerFlow(
    (installation) => {
      const board = defineSessionBoard({
        installation,
        flowKind: CODE_REVIEWER_FLOW,
      });
      const { listReviewsTool, getReviewTool, readReviewDiffTool } = createReviewReadTools(config);
      const finalizeAndDeliverTool = createFinalizeAndDeliverTool({
        installation,
        flowKind: CODE_REVIEWER_FLOW,
        boardResources: board.resources,
      });
      const createTaskBlock = (board.actions as Record<string, { block: any }>).createTask_tasks!.block;

      // ── 1. Parent Code Reviewer orchestrator generator ─────────────────────
      const orchestratorGenerator = generator({
        name: "code-reviewer-orchestrator",
        model: (_input, ctx) => {
          const configured = workerConfigOf(ctx).model;
          return typeof configured === "string" && configured.trim() !== "" ? configured : config.reviewModel;
        },
        inputSchema: z.object({ message: z.string() }),
        outputSchema: z.string(),
        maxSteps: 20,
        resources: { ...installation.resources, ...board.resources, ...codeReviewsResources },
        uses: [board.tools, board.messages, board.delegateTools, board.questions, board.progress, board.steers],
        tools: [listReviewsTool, getReviewTool, readReviewDiffTool, finalizeAndDeliverTool],
        prompt: [
          (_input, ctx) => workerIdentityPrompt(ctx, installation),
          (_input, ctx) => {
            const instructions = workerConfigOf(ctx).instructions;
            return typeof instructions === "string" && instructions.trim() !== ""
              ? instructions
              : "You are the Code Reviewer. Assign multiple focused aspect sub-tasks to yourself (`code-reviewer`) and package them into one review once all sub-tasks finish.";
          },
        ],
        context: [
          async (_input, ctx) => {
            const reviewId = (ctx.session.state as { activeReviewId?: string | null }).activeReviewId;
            if (typeof reviewId !== "string" || reviewId === "") return null;
            const review = await getReviewRecord(ctx, reviewId);
            if (review === null) return null;
            const lines = [
              `Active review resource: ${review.id} (status: ${review.status})`,
              `Source task: ${review.sourceTaskTitle} (${review.sourceTaskId})`,
              `Coded with harness: ${review.codedHarness ?? "unknown"}`,
              `Changed code files: ${review.changedFiles.join(", ") || "none"}`,
              `Default suggested aspects: ${config.defaultAspects.join(", ")}`,
            ];
            if (review.aspectReports.length > 0) {
              lines.push("", `Completed aspect sub-task reports (${review.aspectReports.length}):`);
              for (const report of review.aspectReports) {
                lines.push("---", formatAspectReportText(report));
              }
              lines.push(
                "",
                "All aspect sub-tasks are done. Synthesize them into a single cohesive review and call `finalizeAndDeliverReview` now.",
              );
            } else {
              lines.push(
                "",
                "No aspect sub-tasks have completed yet. Decide which aspects to review and call `createTask` for each with `assignee: \"code-reviewer\"`, `session: \"new\"`, and `input: { kind: \"aspect\", reviewId, aspect, codedHarness, workspacePath, baseCommit, changedFiles }`.",
              );
            }
            return lines.join("\n");
          },
        ],
        user: (input) => input.message,
        history: true,
      });

      const plannedOrchestrator = board.planned(orchestratorGenerator);

      // ── 2. Fallback non-harness driven model generator for aspect sub-tasks ─
      const aspectFallbackModel = generator({
        name: "code-reviewer-aspect-model",
        model: () => config.reviewModel,
        inputSchema: z.object({
          reviewId: z.string(),
          aspect: z.string(),
          subTaskId: z.string(),
          prompt: z.string(),
        }),
        outputSchema: z.string(),
        maxSteps: 4,
        prompt:
          "You are a senior code reviewer performing a focused single-aspect code review. " +
          "Be concrete, cite file paths and lines from the diff, avoid fluff, and respond with the requested JSON object.",
        user: (input) => input.prompt,
      });

      const saveModelAspectReport = handler({
        name: "code-reviewer-save-model-aspect",
        inputSchema: z.object({
          reviewId: z.string(),
          aspect: z.string(),
          subTaskId: z.string(),
          rawText: z.string(),
        }),
        outputSchema: z.string(),
        resources: codeReviewsResources,
        execute: async (input, ctx) => {
          const parsed = parseAspectReviewOutput(input.aspect, input.rawText);
          const report: AspectReport = {
            aspect: input.aspect,
            subTaskId: input.subTaskId,
            status: "completed",
            reviewerMode: "model",
            reviewerHarness: null,
            reviewerModel: config.reviewModel,
            summary: parsed.summary,
            findings: parsed.findings,
            completedAt: new Date().toISOString(),
          };
          await upsertAspectReport(ctx, input.reviewId, report);
          return formatAspectReportText(report);
        },
      });

      const runFallbackModelSeq = sequencer({
        name: "code-reviewer-run-fallback-model",
        inputSchema: z.object({
          reviewId: z.string(),
          aspect: z.string(),
          subTaskId: z.string(),
          prompt: z.string(),
        }),
        stateSchema: z.object({
          reviewId: z.string().default(""),
          aspect: z.string().default(""),
          subTaskId: z.string().default(""),
        }),
      })
        .tap(
          handler({
            name: "code-reviewer-remember-fallback-meta",
            inputSchema: z.object({ reviewId: z.string(), aspect: z.string(), subTaskId: z.string() }).passthrough(),
            outputSchema: z.void(),
            execute: async (input, ctx) => {
              await ctx.sequencer!.patchState({
                reviewId: input.reviewId,
                aspect: input.aspect,
                subTaskId: input.subTaskId,
              });
            },
          }),
        )
        .step(aspectFallbackModel)
        .step(
          (rawText, ctx) => {
            const st = ctx.sequencer!.state as { reviewId: string; aspect: string; subTaskId: string };
            return { reviewId: st.reviewId, aspect: st.aspect, subTaskId: st.subTaskId, rawText };
          },
          saveModelAspectReport,
        );

      // ── 3. One read-only review chain per installed harness ─────────────────
      // Each runs the harness directly in the coding task's own folder (where
      // the change is), read-only, so a review never gets a checkout, setup,
      // checks, commits or a review gate of its own. A chain whose harness is
      // not a candidate, can't hold `read-only`, or isn't ready throws, and
      // `stepAny` moves on to the next one; the model chain comes last.
      // In `preferredHarnesses` order, since `stepAny` takes the first chain that succeeds.
      const harnessChains = selectAlternateHarnesses(Object.keys(inHand.harnesses), null, config.preferredHarnesses).map((id) =>
        harnessAspectReview(inHand.harnesses[id]!, inHand),
      );

      const modelChain = sequencer({
        name: "code-reviewer-aspect-via-model",
        inputSchema: aspectPlanSchema,
      }).step(
        (plan) => ({ reviewId: plan.reviewId, aspect: plan.aspect, subTaskId: plan.subTaskId, prompt: plan.prompt }),
        runFallbackModelSeq,
      );

      // ── 4. `work` entry: route between parent review task & aspect sub-task ─
      const prepareAspectWork = handler({
        name: "code-reviewer-prepare-aspect",
        inputSchema: taskWorkerInputSchema.passthrough(),
        outputSchema: aspectPlanSchema,
        resources: { ...installation.resources, ...codeReviewsResources },
        execute: async (task, ctx) => {
          const raw = (task.input ?? {}) as Record<string, unknown>;
          const reviewId = typeof raw.reviewId === "string" && raw.reviewId.trim() !== "" ? raw.reviewId.trim() : task.taskId;
          const aspect = typeof raw.aspect === "string" && raw.aspect.trim() !== "" ? raw.aspect.trim() : "General";
          const existing = await getReviewRecord(ctx, reviewId);
          // The review record is the source of truth for where the change is; the model's copy is a fallback.
          const codedHarness = existing?.codedHarness ?? nonEmpty(raw.codedHarness);
          const workspacePath = existing?.workspacePath ?? nonEmpty(raw.workspacePath);
          const baseCommit = existing?.baseCommit ?? nonEmpty(raw.baseCommit);
          const changedFiles =
            existing?.changedFiles ??
            (Array.isArray(raw.changedFiles)
              ? raw.changedFiles.filter((f): f is string => typeof f === "string" && f.trim() !== "")
              : []);

          const inspected = await inspectTaskCodeDiff({
            workspacePath,
            baseCommit,
            codeFileExtensions: config.codeFileExtensions,
          });
          const effectiveFiles = inspected.codeFiles.length > 0 ? [...inspected.codeFiles] : changedFiles;

          // A harness reviews in the coding task's folder, so with no folder to read there is none to run.
          const folder = workspacePath !== null && existsSync(workspacePath) ? workspacePath : null;
          const candidates =
            folder === null
              ? []
              : selectAlternateHarnesses(Object.keys(inHand.harnesses), codedHarness, config.preferredHarnesses);

          await upsertAspectReport(ctx, reviewId, {
            aspect,
            subTaskId: task.taskId,
            status: "pending",
            reviewerMode: candidates.length > 0 ? "harness" : "model",
            reviewerHarness: candidates[0] ?? null,
            reviewerModel: candidates.length > 0 ? null : config.reviewModel,
            summary: "",
            findings: [],
            completedAt: null,
          });

          await ctx.session.patchState({
            reviewSessionRole: "aspect",
            activeReviewId: reviewId,
            aspectRun: { reviewId, aspect, subTaskId: task.taskId, workspacePath: folder },
          });

          return {
            reviewId,
            aspect,
            subTaskId: task.taskId,
            candidates,
            prompt: buildAspectPrompt({
              reviewId,
              aspect,
              changedFiles: effectiveFiles,
              diffText: inspected.diff,
              codedHarness,
              inFolder: folder !== null,
            }),
          };
        },
      });

      const aspectWorkSeq = sequencer({
        name: "code-reviewer-aspect-work",
        inputSchema: taskWorkerInputSchema.passthrough(),
      })
        .step(prepareAspectWork)
        .stepAny([...harnessChains, modelChain]);

      const prepareOrchestratorWork = handler({
        name: "code-reviewer-prepare-orchestrator",
        inputSchema: taskWorkerInputSchema.passthrough(),
        outputSchema: z.object({ message: z.string() }),
        resources: codeReviewsResources,
        execute: async (task, ctx) => {
          const raw = (task.input ?? {}) as Record<string, unknown>;
          const reviewId =
            typeof raw.reviewId === "string" && raw.reviewId.trim() !== ""
              ? raw.reviewId.trim()
              : null;
          await ctx.session.patchState({
            reviewSessionRole: "orchestrator",
            activeReviewId: reviewId,
          });
          if (reviewId !== null) {
            await updateReviewRecord(ctx, reviewId, (current) => ({
              ...current,
              status: "in_progress",
              reviewTaskId: task.taskId,
            }));
          }
          const header = task.title ? `${task.title}\n\n${task.goal}` : task.goal;
          return { message: header };
        },
      });

      const orchestratorWorkSeq = sequencer({
        name: "code-reviewer-orchestrator-work",
        inputSchema: taskWorkerInputSchema.passthrough(),
      })
        .step(prepareOrchestratorWork)
        .step(plannedOrchestrator);

      const workRouter = router({
        name: "code-reviewer-work-router",
        inputSchema: taskWorkerInputSchema.passthrough(),
        routes: [aspectWorkSeq, orchestratorWorkSeq],
        execute: (task: WorkerTaskBlockInput) => {
          const raw = (task.input ?? {}) as Record<string, unknown>;
          return raw.kind === "aspect" ? aspectWorkSeq : orchestratorWorkSeq;
        },
      });

      // ── 5. Settled turn: the parent review waits quietly until its aspect sub-tasks are done ─
      const settledDecisionSchema = z.discriminatedUnion("action", [
        z.object({ action: z.literal("done"), text: z.string() }),
        z.object({ action: z.literal("orchestrate"), message: z.string() }),
      ]);

      const decideSettledTurn = handler({
        name: "code-reviewer-decide-settled",
        inputSchema: z.object({ message: z.string() }),
        outputSchema: settledDecisionSchema,
        resources: { ...board.resources, ...codeReviewsResources },
        execute: async (input, ctx) => {
          const state = ctx.session.state as { reviewSessionRole?: "orchestrator" | "aspect" | null };
          if (state.reviewSessionRole === "orchestrator") {
            const ledger = await conversationLedgerAt(ctx);
            const stillOpen = (ledger?.list() ?? []).filter((t) => !isTerminalStatus(t.status));
            if (stillOpen.length > 0) {
              return {
                action: "done" as const,
                text: `Waiting for ${stillOpen.length} remaining aspect sub-task(s) to complete.`,
              };
            }
          }
          return { action: "orchestrate" as const, message: input.message };
        },
      });

      const returnSettledText = handler({
        name: "code-reviewer-return-text",
        inputSchema: z.object({ action: z.literal("done"), text: z.string() }),
        outputSchema: z.string(),
        execute: (input) => input.text,
      });

      const settledRouter = router({
        name: "code-reviewer-settled-router",
        inputSchema: settledDecisionSchema,
        routes: [returnSettledText, plannedOrchestrator],
        execute: (decision) => (decision.action === "done" ? returnSettledText : plannedOrchestrator),
      });

      const settledTurn = sequencer({
        name: "code-reviewer-settled-turn",
        inputSchema: z.object({ message: z.string() }),
      })
        .step(decideSettledTurn)
        .step(settledRouter);

      const door = doorTask(z.object({ message: z.string() }));

      return defineFlow({
        kind: CODE_REVIEWER_FLOW,
        description:
          "Code Reviewer worker flow: fans out aspect sub-tasks to itself on an alternate harness (or fallback model), then packages and delivers review feedback.",
        configSchema: pluginWorkerConfigSchema(),
        session: buildWorkerSessionConfig(
          installation,
          { ...board.sessionStateShape, ...codeReviewerSessionShape },
          [...board.serverOwned, ...CODE_REVIEWER_SERVER_OWNED],
        ),
        request: { hooks: { requestStarted: [createResolveWorkerHook(installation, CODE_REVIEWER_FLOW)] } },
        resources: { ...installation.resources, ...board.resources, ...codeReviewsResources },
        actions: {
          respond: {
            ...door,
            userMessage: (input: { message: string }) => input.message,
            block: sequencer({ name: "code-reviewer-respond", inputSchema: door.inputSchema }).step(
              (input: { message: string }) => ({ message: input.message }),
              plannedOrchestrator,
            ),
          },
          ...board.actions,
        },
        views: board.views,
        internal: {
          actions: {
            ...board.entries(settledTurn, () => "judgment"),
          },
        },
        task: {
          actions: {
            work: workerTaskEntry({
              name: "code-reviewer-work",
              block: workRouter,
            }),
          },
        },
      });
    },
    { roles: ["contributor", "manager"], showSettings: ["icon", "color", "model"] },
  );
}
