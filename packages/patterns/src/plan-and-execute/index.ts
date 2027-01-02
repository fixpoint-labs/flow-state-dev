/**
 * Plan-and-Execute pattern: a planner decomposes a goal into tasks, an executor
 * drains them through a `taskBoard`, and an evaluator decides whether to replan
 * and drain again. Built on `goalSeekLoop`, with the output shape
 * `{ goal, status, tasks, completedSteps, totalSteps }`.
 */
import { sequencer, handler, generator, utility } from "@flow-state-dev/core";
import { flowPolicy } from "@flow-state-dev/orchestration/tasks";
import type { TaskInit } from "@flow-state-dev/orchestration/tasks";
import type {
  ItemVisibility,
  GeneratorHistoryConfig,
  GeneratorSearchConfig,
  GeneratorSlot,
  InstructionsSlot,
  ToolsSlot,
  UsesSlot,
  SequencerDefinition,
} from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z, type ZodTypeAny } from "zod";
import {
  taskBoard,
  goalSeekLoop,
  type Verdict,
} from "@flow-state-dev/orchestration/task-board";
import {
  planAndExecuteInputSchema,
  planAndExecuteStateSchema,
  type PlanAndExecuteInput,
  type PlanAndExecuteState,
} from "./schemas";
import { createCaptureAndPlan } from "./blocks/capture-and-plan";
import { resolveGoalSynthesisStep } from "../shared/planning-entry";
import { pickTaskCapOverrides } from "../shared/task-caps";
import { createEvaluateProgress } from "./blocks/evaluate-progress";
import { createSynthesize, planOutputSchema } from "./blocks/synthesize";

export {
  planAndExecuteStateSchema,
  planAndExecuteInputSchema,
  iterationOutputSchema,
  evaluatorVerdictSchema,
} from "./schemas";

export type {
  PlanAndExecuteState,
  PlanAndExecuteInput,
  IterationOutput,
  EvaluatorVerdict,
} from "./schemas";

export {
  createEvaluateProgress as evaluatePlanProgress,
  createTaskEvaluator,
  createLLMEvaluator,
} from "./blocks/evaluate-progress";

export { createCaptureAndPlan } from "./blocks/capture-and-plan";
// Kept on this subpath: part of plan-and-execute's public API.
export { createApplyReplan } from "@flow-state-dev/orchestration/task-board";
export {
  createSynthesize,
  createBuildPlanOutput,
  normalizeOutputStatus,
} from "./blocks/synthesize";

export interface PlanAndExecuteConfig<
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
> {
  /** Name for this plan-and-execute instance. Required. */
  name: string;

  /** Planner block. Default: `utility.decomposer()`. */
  planner?: BlockDefinition<any, any>;

  /** Worker block. Receives `{ stepId, goal, context?, dependencyResults? }`. */
  stepExecutor?: BlockDefinition<any, any>;

  /** Evaluator block. Default: built-in (no-LLM unless `enableReplanning`). */
  evaluator?: BlockDefinition<any, any>;

  /** Replanner block. Invoked when the evaluator returns `decision: "replan"`. */
  replanner?: BlockDefinition<any, any>;

  /** Hard cap on replan-loop iterations. Default: 3. */
  maxIterations?: number;

  /** Whether the LLM evaluator path is active. Default: false. */
  enableReplanning?: boolean;

  /** Final synthesizer. Receives the plan output shape. `false` returns that shape directly. */
  synthesizer?: BlockDefinition<any, any> | false;

  /** Output schema for the final synthesized result (default synthesizer only). */
  outputSchema?: TOutputSchema;

  /** Model id for default planner / executor / replanner / synthesizer. */
  model?: string;

  /** Per-task retry budget stamped onto every seeded task. Default `1`: no retries. */
  maxAttemptsPerTask?: number;

  /** Workers draining the board at once. Default `1`, one step at a time. */
  maxConcurrency?: number;
  /**
   * Creation bounds for the internal board. Defaults 500 total, 100 enqueued; `null` for
   * unbounded on that axis.
   */
  maxTotalTasks?: number | null;
  maxEnqueuedTasks?: number | null;
  /**
   * Cumulative failure retries the internal board may authorize, across every
   * task. Default 50; `null` for unbounded, `0` for no retries. At the bound a
   * failing task settles `failed` and the board reports `terminationReason:
   * "retry-budget-exhausted"`. Binds only when `maxAttemptsPerTask` is above 1.
   */
  maxTotalRetries?: number | null;

  /**
   * How a task's `context` is filled when the planner supplied none. `"goal"`
   * (default): copy the goal in. `false`: leave it empty. A `BlockDefinition`:
   * run once over `{ goal, tasks }`; it owns the returned contexts, so it must
   * preserve planner-emitted ones itself.
   */
  taskContext?: "goal" | false | BlockDefinition<any, any>;

  /**
   * Synthesize a self-contained goal from conversation before planning. `false`
   * (default): use the input goal verbatim. `true`: a built-in history-aware
   * synthesizer. A `BlockDefinition`: a custom one.
   */
  synthesizeGoal?: boolean | BlockDefinition<any, any>;

  /** Overall instructions for the pipeline. Composes with executionInstructions / synthesizeInstructions. */
  instructions?: InstructionsSlot<PlanAndExecuteInput>;
  /** Context slot applied to all default blocks. */
  context?: GeneratorSlot<any, any>;
  /** History slot applied to default planner and synthesizer. */
  history?: GeneratorHistoryConfig<any, any>;
  /** Tools assigned to default blocks. */
  tools?: ToolsSlot;
  /** Web search applied to default executor. */
  search?: boolean | GeneratorSearchConfig;
  /** Instructions appended to the default executor's prompt. */
  executionInstructions?: string;
  /** Instructions appended to the default synthesizer's prompt. */
  synthesizeInstructions?: string;

  /** Mixins to install on default blocks. */
  uses?: UsesSlot;
  /** Item visibility for default executor. Default: `{ client: true, history: false }`. */
  stepExecutorVisibility?: ItemVisibility;
  /** Item visibility for default synthesizer. Default: `{ client: true, history: true }`. */
  synthesizerVisibility?: ItemVisibility;
  /** Resources declared on the default executor. */
  resources?: Record<string, any>;
}

/** Output schema for the default replanner generator: the new tasks to add. */
export const replannerOutputSchema = z.object({
  tasks: z.array(
    z.object({
      id: z.string(),
      goal: z.string(),
      deps: z.array(z.string()).default([]),
    }),
  ),
});

function createDefaultReplanner(config: {
  name: string;
  model?: string;
  context?: GeneratorSlot<any, any>;
  history?: GeneratorHistoryConfig<any, any>;
  tools?: ToolsSlot;
  uses?: UsesSlot;
}) {
  return generator({
    name: `${config.name}-replanner`,
    activeStatusMessage: "Adjusting the plan",
    model: config.model ?? "openai/gpt-6-luna",
    ...(config.context !== undefined ? { context: config.context } : {}),
    ...(config.history !== undefined ? { history: config.history } : {}),
    ...(config.tools !== undefined ? { tools: config.tools } : {}),
    ...(config.uses ? { uses: config.uses } : {}),
    outputSchema: replannerOutputSchema,
    sequencerStateSchema: planAndExecuteStateSchema,
    search: true,
    prompt: [
      "You are a plan replanner.",
      "Given the current plan state with completed, failed, and pending tasks,",
      "generate an updated list of remaining tasks to achieve the original goal.",
      "Each task must have a unique id and clear goal.",
      "Only output the NEW tasks that should be added; do not repeat completed work.",
    ].join("\n"),
    user: (_input: unknown, ctx) => {
      return JSON.stringify(
        { goal: ctx.sequencer!.state.goal },
        null,
        2,
      );
    },
  });
}

/** Output schema for the default executor generator. */
export const executorOutputSchema = z.object({
  summary: z.string(),
  success: z.boolean(),
  reason: z.string().default(""),
  sources: z
    .array(
      z.object({
        title: z.string().default(""),
        url: z.string(),
      }),
    )
    .default([]),
});

/** Build the default executor. Its input is what {@link wrapWorkerForLegacyContract} adapts to. */
function createDefaultExecutor(config: PlanAndExecuteConfig<any>) {
  const basePrompt = [
    "You are a focused task executor completing one step of a larger plan.",
    "Produce the complete result this step requires. Match the depth to the task: show full working for calculations or logic, give the full text for a draft, critique, or spec, list every item for an enumeration. Be concise only when the step is genuinely simple.",
    "Most steps — reasoning, math, critique, planning, writing — are answered directly from your own knowledge. When a step needs external or current facts and web search is available to you, use it and record the sources; otherwise answer directly and leave sources empty.",
    "If prior task results are provided, build directly on them — reuse their conclusions and sources rather than redoing upstream work.",
    "Return a JSON object with:",
    "- summary: the complete result of this step — the actual answer or work, not a description of it",
    "- success: true if you completed the step, false only if it genuinely could not be done",
    "- reason: (only if success is false) a brief explanation",
    "- sources: an array of { title?, url } objects, one entry per web source you actually relied on. Leave it an empty array for steps answered without external lookup — never invent sources.",
  ].join("\n");

  return generator({
    name: `${config.name}-executor`,
    model: config.model ?? "intent/synthesize",
    inputSchema: z.object({
      stepId: z.string(),
      goal: z.string(),
      context: z.string().optional(),
      dependencyResults: z.record(z.unknown()).optional(),
    }),
    outputSchema: executorOutputSchema,
    ...(config.context !== undefined ? { context: config.context } : {}),
    ...(config.tools !== undefined ? { tools: config.tools } : {}),
    ...(config.uses ? { uses: config.uses } : {}),
    ...(config.search !== undefined ? { search: config.search } : {}),
    ...(config.resources !== undefined ? { resources: config.resources } : {}),
    prompt: [config.instructions, basePrompt, config.executionInstructions],
    user: (input) => {
      const parts = [`Task: ${input.goal}`];
      if (typeof input.context === "string" && input.context.length > 0) {
        parts.push(`Context: ${input.context}`);
      }
      if (
        input.dependencyResults &&
        Object.keys(input.dependencyResults).length > 0
      ) {
        const sections = Object.entries(input.dependencyResults).map(
          ([depId, r]) => formatDependencyContext(depId, r),
        );
        parts.push(
          `\nContext from prior tasks:\n${sections.join("\n\n---\n\n")}`,
        );
      }
      return parts.join("\n");
    },
    itemVisibility: config.stepExecutorVisibility ?? { client: true, history: false },
  });
}

/**
 * Format a dep's output for the prompt: summary, then its sources, so workers can cite
 * them again.
 */
function formatDependencyContext(depId: string, value: unknown): string {
  if (value === null || value === undefined) {
    return `From ${depId}: (no output)`;
  }
  if (typeof value === "string") {
    return `From ${depId}:\n${value}`;
  }
  if (typeof value !== "object") {
    return `From ${depId}: ${String(value)}`;
  }
  const obj = value as Record<string, unknown>;
  const summary =
    "summary" in obj && typeof obj.summary === "string"
      ? obj.summary
      : JSON.stringify(value);
  const sources = Array.isArray(obj.sources)
    ? (obj.sources as Array<{ title?: string; url: string }>).filter(
        (s) => typeof s?.url === "string" && s.url.length > 0,
      )
    : [];
  const sourceLines = sources
    .map((s) => `- ${s.title ? `${s.title}: ` : ""}${s.url}`)
    .join("\n");
  const sourcesPart =
    sourceLines.length > 0
      ? `\nSources used in this task:\n${sourceLines}`
      : "";
  return `From ${depId}:\n${summary}${sourcesPart}`;
}

/**
 * Adapt a worker taking `{ stepId, goal, context?, dependencyResults? }` to the
 * substrate's `TaskWorkerInput`, and throw on `success: false` so the substrate
 * marks the task failed and cancels its dependents.
 */
function wrapWorkerForLegacyContract(
  name: string,
  worker: BlockDefinition<any, any>,
): SequencerDefinition<any, any> {
  const adapted = worker.connectInput<unknown>((input: unknown) => {
    const obj = input as {
      taskId?: string;
      goal?: string;
      context?: string;
      deps?: Record<string, unknown>;
    };
    return {
      stepId: obj.taskId ?? "",
      goal: obj.goal ?? "",
      ...(obj.context !== undefined ? { context: obj.context } : {}),
      ...(obj.deps && Object.keys(obj.deps).length > 0
        ? { dependencyResults: obj.deps }
        : {}),
    };
  });

  const checkSoftFailure = handler({
    name: `${name}-check-soft-failure`,
    inputSchema: z.unknown(),
    execute: (output) => {
      const obj = output as { success?: unknown; reason?: unknown } | null;
      if (
        obj !== null &&
        typeof obj === "object" &&
        obj.success === false
      ) {
        const reason =
          typeof obj.reason === "string"
            ? obj.reason
            : "Task did not produce a result";
        throw new Error(reason);
      }
    },
  });

  return sequencer({
    name: `${name}-worker-adapted`,
  })
    .step(adapted)
    .tap(checkSoftFailure);
}

export interface SynthesizerPromptInput {
  goal: string;
  completedSteps: number;
  tasks: Array<{ goal: string; status: string; result?: unknown; error?: string }>;
}

/**
 * Build the default synthesizer's user prompt from completed task results, for reuse by a
 * custom synthesizer.
 */
export function buildSynthesizerUserPrompt(input: SynthesizerPromptInput): string {
  if (input.completedSteps === 0) {
    const failed = input.tasks.filter((t) => t.status === "failed");
    const firstError = failed[0]?.error ?? "unknown error";
    return [
      `Goal: ${input.goal}`,
      ``,
      `The planned steps did not complete (first error: ${firstError}).`,
      `Answer the goal directly and completely from your own knowledge instead. Produce the full deliverable it asks for — do not mention the failed plan or ask for more input.`,
    ].join("\n");
  }

  const allSources: Array<{ title?: string; url: string }> = [];
  const findings = input.tasks
    .filter((t) => t.status === "completed")
    .map((t, i) => {
      const r = t.result as Record<string, unknown> | null | undefined;
      const summary =
        r && typeof r === "object" && "summary" in r
          ? String(r.summary)
          : JSON.stringify(t.result);
      if (r && typeof r === "object" && Array.isArray(r.sources)) {
        allSources.push(
          ...(r.sources as Array<{ title?: string; url: string }>),
        );
      }
      return `${i + 1}. ${t.goal}\n   ${summary}`;
    })
    .join("\n\n");

  const seen = new Set<string>();
  const uniqueSources = allSources.filter((s) => {
    if (seen.has(s.url)) return false;
    seen.add(s.url);
    return true;
  });
  const sourcesSection =
    uniqueSources.length > 0
      ? `\n\nSources:\n${uniqueSources
          .map((s) => `- ${s.title ? `${s.title}: ` : ""}${s.url}`)
          .join("\n")}`
      : "";

  return `Goal: ${input.goal}\n\nStep results:\n\n${findings}${sourcesSection}`;
}

function createDefaultSynthesizer(config: {
  name: string;
  model?: string;
  context?: GeneratorSlot<any, any>;
  history?: GeneratorHistoryConfig<any, any>;
  tools?: ToolsSlot;
  uses?: UsesSlot;
  instructions?: InstructionsSlot<any>;
  synthesizeInstructions?: string;
  itemVisibility?: ItemVisibility;
}) {
  const basePrompt = [
    "You are producing the final answer to the original goal from the results of a multi-step plan.",
    "Write the complete deliverable the goal asks for, in full: if it asks to solve a problem, give the full solution with its reasoning; if it asks for a plan, recommendation, critique, or spec, produce exactly that, completely.",
    "Integrate the step results into one coherent answer — do not just list or summarize each step.",
    "Preserve the substance the steps produced: keep the actual computations, assignments, arguments, and items rather than abstracting them away.",
    "Only when the steps drew on external sources: cite them inline as Markdown links and end with a 'Sources' section listing just the URLs you relied on, each as '- [Title](URL)'. If the answer used no external sources — as most reasoning, critique, and planning goals do — include no Sources section.",
    "Always produce the best complete answer you can from the available step results. Never say the work could not be completed, and never ask for more input.",
  ].join("\n");

  return generator({
    name: `${config.name}-synthesizer`,
    activeStatusMessage: "Putting it all together",
    model: config.model ?? "openai/gpt-6-luna",
    ...(config.context !== undefined ? { context: config.context } : {}),
    ...(config.history !== undefined ? { history: config.history } : {}),
    ...(config.tools !== undefined ? { tools: config.tools } : {}),
    ...(config.uses ? { uses: config.uses } : {}),
    inputSchema: planOutputSchema,
    outputSchema: z.string(),
    prompt: [config.instructions, basePrompt, config.synthesizeInstructions],
    user: buildSynthesizerUserPrompt,
    itemVisibility: config.itemVisibility ?? { client: true, history: true },
  });
}

/**
 * Build a `planAndExecute` block: a sequencer that plans, drains the tasks,
 * replans while the evaluator asks for it, then synthesizes the result.
 */
export function planAndExecute<
  TOutputSchema extends ZodTypeAny = ZodTypeAny,
>(config: PlanAndExecuteConfig<TOutputSchema>): SequencerDefinition<any, any> {
  const {
    name,
    maxIterations = 3,
    enableReplanning = false,
    maxAttemptsPerTask = 1,
    maxConcurrency = 1,
  } = config;

  const stepExecutor = config.stepExecutor ?? createDefaultExecutor(config);
  const adaptedWorker = wrapWorkerForLegacyContract(name, stepExecutor);

  const plannerContext: GeneratorSlot<any, any> | undefined =
    config.instructions && !config.planner
      ? [
          ...(config.context
            ? Array.isArray(config.context)
              ? config.context
              : [config.context]
            : []),
          async (_input: any, ctx: any) => {
            const resolved =
              typeof config.instructions! === "function"
                ? await config.instructions!(_input, ctx)
                : config.instructions!;
            return resolved
              ? `Overall instructions for this workflow:\n${resolved}`
              : null;
          },
        ]
      : config.context;

  const planner =
    config.planner ??
    utility.decomposer({
      name: `${name}-planner`,
      model: config.model,
      context: plannerContext,
      history: config.history,
    });

  const evaluator =
    config.evaluator ??
    createEvaluateProgress({
      name,
      enableReplanning,
      maxIterations,
      model: config.model,
    });

  const replanner =
    config.replanner ??
    createDefaultReplanner({
      name,
      model: config.model,
      context: config.context,
      history: config.history,
      tools: config.tools,
      uses: config.uses,
    });

  const synthesizer =
    config.synthesizer === false
      ? false
      : (config.synthesizer ??
        createDefaultSynthesizer({
          name,
          model: config.model,
          context: config.context,
          history: config.history,
          tools: config.tools,
          uses: config.uses,
          instructions: config.instructions,
          synthesizeInstructions: config.synthesizeInstructions,
          itemVisibility: config.synthesizerVisibility,
        }));

  // Composed before `stampOuterGoal`, so the synthesized goal reaches both the
  // outer state (replanner, synthesizer) and the planner.
  const synthesizeGoalStep = resolveGoalSynthesisStep(config.synthesizeGoal, {
    name,
    inputSchema: planAndExecuteInputSchema,
    model: config.model,
  });

  // One uniform worker: planner and replanner tasks carry no `assignee` to route by.
  const board = taskBoard({
    name: `${name}-board`,
    collection: { collectionId: name },
    ...pickTaskCapOverrides(config),
    workers: adaptedWorker,
    concurrency: maxConcurrency,
    claimOrder: "fifo",
    onError: "skip",
    // Lets a later step see a search an earlier one already ran, not just its
    // declared deps.
    flowPolicy: flowPolicy.recentTrajectory({ n: 8 }),
  });

  const captureAndPlan = createCaptureAndPlan({
    name,
    planner,
    maxAttemptsPerTask,
    ...(config.taskContext !== undefined ? { taskContext: config.taskContext } : {}),
    // The seed writes through its own ref, which enforces only the caps it is given.
    caps: board.caps,
  });

  const synthesize = createSynthesize({ name, synthesizer });

  // `captureAndPlan` stamps `goal` on its own inner state, which the evaluator
  // and synthesizer can't read, so mirror it onto the loop's state.
  const stampOuterGoal = handler({
    name: `${name}-stamp-outer-goal`,
    inputSchema: planAndExecuteInputSchema,
    sequencerStateSchema: planAndExecuteStateSchema,
    execute: async (input, ctx) => {
      await ctx.sequencer!.patchState({ goal: input.goal });
    },
  });

  // No `stateSchema` here, so the inner blocks resolve `ctx.sequencer` up to the
  // loop-owner container (where `goal` lives).
  let seed: any = sequencer({
    name: `${name}-plan`,
    inputSchema: planAndExecuteInputSchema,
  });
  if (synthesizeGoalStep !== undefined) seed = seed.step(synthesizeGoalStep);
  seed = seed.tap(stampOuterGoal).step(captureAndPlan);

  // The replanner runs here rather than in `goalSeekLoop`'s slot because its
  // input is the evaluator's full output, which a `Verdict` would drop. Both
  // evaluators patch `iteration`, so a `complete` at the cap reports
  // `max-iterations` and an earlier one `converged`.
  const judgeAdapter = sequencer({ name: `${name}-judge`, inputSchema: z.unknown() })
    .step(evaluator)
    .stepIf(
      (d: unknown) =>
        (d as { decision?: string }).decision === "replan" &&
        !Array.isArray((d as { tasks?: unknown }).tasks),
      replanner,
    )
    .map((out: unknown, ctx): Verdict => {
      const iteration =
        (ctx.sequencer?.state as { iteration?: number } | undefined)?.iteration ?? 0;
      const o = out as { decision?: string; reasoning?: string; tasks?: unknown };
      // The replanner ran — its output is `{ tasks }` with no `decision`.
      if (o.decision === undefined && Array.isArray(o.tasks)) {
        return { decision: "replan", reason: "replan", tasks: o.tasks as TaskInit[] };
      }
      if (o.decision === "complete") {
        return {
          decision: "done",
          reason: iteration >= maxIterations ? "max-iterations" : "converged",
        };
      }
      if (o.decision === "replan") {
        return Array.isArray(o.tasks)
          ? { decision: "replan", reason: "replan", tasks: o.tasks as TaskInit[] }
          : { decision: "replan", reason: "replan" };
      }
      return { decision: "continue", reason: o.reasoning ?? "continue" };
    });

  return goalSeekLoop({
    name,
    inputSchema: planAndExecuteInputSchema,
    stateSchema: planAndExecuteStateSchema,
    board,
    seed,
    judge: judgeAdapter,
    maxAttemptsPerTask,
    ...(config.taskContext !== undefined ? { taskContext: config.taskContext } : {}),
    maxIterations,
    finalize: synthesize,
    // An evaluator throw propagates as a request error.
    onError: "fail",
  }) as SequencerDefinition<any, any>;
}
