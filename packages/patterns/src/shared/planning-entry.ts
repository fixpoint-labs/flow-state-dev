/** Shared factories for patterns that plan, then seed a task board from the plan. */
import { sequencer, handler, generator } from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import {
  getOrCreateTaskCollection,
  type TaskInit,
  type TaskCapOptions,
} from "@flow-state-dev/orchestration/tasks";
import {
  type TaskContextSupply,
} from "@flow-state-dev/orchestration/task-board";
import { TASK_BOARD_META_DATA_TYPE } from "@flow-state-dev/orchestration/internal";

export interface PlanningEntryStateShape {
  goal?: string;
  status?: string;
  iteration?: number;
}

/**
 * Whether to synthesize a self-contained goal from conversation before
 * planning. `false` (default) uses the input goal verbatim; `true` runs a
 * built-in history-aware synthesizer. A `BlockDefinition` supplies a custom one,
 * which must return `{ ...input, goal }` and handle its own failures.
 */
export type GoalSynthesisConfig = boolean | BlockDefinition<any, any>;

export interface SeedTasksFromPlanOptions<TState = unknown> {
  name: string;
  collectionId: string;
  /**
   * The owning board's resolved creation caps: pass `board.caps`. This block
   * resolves the ledger into its own ref, which enforces only the caps it is
   * given, so without them the seed inserts past the board's bounds.
   */
  caps?: TaskCapOptions;
  /** Per-task retry budget. Omit to fall back to substrate default. */
  maxAttemptsPerTask?: number;
  /** `"goal"` maps each task's goal into its `input`. Default `"none"`. */
  inputDefault?: "goal" | "none";
  /** Auto-id prefix. Default `"task"`. */
  idPrefix?: string;
  /** When present, `patchState({ status: "executing" })` after seeding. */
  stateSchema?: z.ZodType<TState>;
}

const seedTaskInputSchema = z.object({
  tasks: z.array(
    z.object({
      id: z.string().optional(),
      goal: z.string(),
      title: z.string().nullable().optional(),
      assignee: z.string().optional(),
      deps: z.array(z.string()).optional(),
      dependencies: z.array(z.string()).optional(),
      priority: z.union([z.number(), z.string()]).optional(),
      input: z.unknown().optional(),
      context: z.string().nullable().optional(),
      maxAttempts: z.number().optional(),
    }).passthrough(),
  ),
});

/**
 * Build a `.tap()`-shaped handler that seeds tasks from planner output into the
 * request-backed TaskCollection.
 */
export function createSeedTasksFromPlan<TState>(
  options: SeedTasksFromPlanOptions<TState>,
) {
  const {
    name,
    collectionId,
    caps,
    maxAttemptsPerTask,
    inputDefault = "none",
    idPrefix = "task",
    stateSchema,
  } = options;

  return handler({
    name: `${name}-seed-tasks`,
    inputSchema: seedTaskInputSchema,
    ...(stateSchema ? { sequencerStateSchema: stateSchema } : {}),
    execute: async (planOutput, ctx) => {
      const collection = await getOrCreateTaskCollection({
        ctx,
        backing: "state",
        collectionId,
        ...caps,
      });

      const tasks: TaskInit[] = planOutput.tasks.map((t, i) => {
        const resolvedInput = t.input ?? (inputDefault === "goal" ? t.goal : undefined);

        return {
          id: t.id ?? `${idPrefix}-${i + 1}`,
          goal: t.goal,
          // Treat `null` as absent (decomposer emits nullable title/context).
          ...(typeof t.title === "string" ? { title: t.title } : {}),
          ...(typeof t.context === "string" ? { context: t.context } : {}),
          deps: t.deps ?? t.dependencies ?? [],
          ...(t.assignee !== undefined ? { assignee: t.assignee } : {}),
          ...(typeof t.priority === "number" ? { priority: t.priority } : {}),
          ...(resolvedInput !== undefined ? { input: resolvedInput } : {}),
          ...(maxAttemptsPerTask !== undefined
            ? { maxAttempts: t.maxAttempts ?? maxAttemptsPerTask }
            : t.maxAttempts !== undefined
              ? { maxAttempts: t.maxAttempts }
              : {}),
        };
      });

      if (tasks.length > 0) {
        await collection.createTasks(tasks);
      }

      if (stateSchema && ctx.sequencer) {
        await ctx.sequencer.patchState({ status: "executing" } as any);
      }
    },
  });
}

export interface PlanningEntryOptions<
  TInput extends { goal: string },
  TState extends PlanningEntryStateShape,
> {
  name: string;
  inputSchema: z.ZodType<TInput>;
  stateSchema: z.ZodType<TState>;
  planner: BlockDefinition<any, any>;
  maxAttemptsPerTask: number;
  activeStatusMessage?: string;
  /** Auto-id prefix. Default `"task"`. */
  idPrefix?: string;
  /**
   * Per-task context supply. Default `"goal"`: copy the goal into every task the planner
   * left without context.
   */
  taskContext?: TaskContextSupply;
  /** The owning board's resolved creation caps: pass `board.caps`. */
  caps?: TaskCapOptions;
}

/**
 * Build the default context enricher: a `.step()` that fills `task.context` from
 * the sequencer's stored goal for every task the planner left without one.
 */
function createGoalContextEnricher<TState extends PlanningEntryStateShape>(
  name: string,
  stateSchema: z.ZodType<TState>,
) {
  return handler({
    name: `${name}-task-context`,
    inputSchema: seedTaskInputSchema,
    outputSchema: seedTaskInputSchema,
    sequencerStateSchema: stateSchema,
    execute: async (planOutput, ctx) => {
      const goal = ctx.sequencer?.state.goal ?? "";
      return {
        tasks: planOutput.tasks.map((t) => {
          const hasContext = typeof t.context === "string" && t.context.length > 0;
          // Never write an empty-string `context`.
          if (hasContext || goal.length === 0) return t;
          return { ...t, context: goal };
        }),
      };
    },
  });
}

/**
 * Build the default goal synthesizer, a sub-sequencer that rewrites a possibly
 * context-dependent goal into a self-contained one. On a model failure it
 * returns the original goal, so synthesis never aborts planning.
 */
function createDefaultGoalSynthesizer<TInput extends { goal: string }>(
  name: string,
  inputSchema: z.ZodType<TInput>,
  model?: string,
) {
  const goalGen = generator({
    name: `${name}-synthesize-goal`,
    inputSchema,
    outputSchema: z.object({ goal: z.string() }),
    model: model ?? "openai/gpt-6-luna",
    history: { limit: 8 },
    itemVisibility: { client: false, history: false },
    prompt: [
      "You rewrite a possibly context-dependent request into a single, self-contained goal.",
      "Use the conversation history to resolve references like 'that', 'those', or 'all of them' into concrete terms.",
      "Preserve every concrete fact, value, and constraint from the original request — do not drop or summarize specifics.",
      "If the request is already self-contained, return it unchanged.",
      "Return only the rewritten goal.",
    ].join("\n"),
    user: (input: { goal: string }) => `Original request: ${input.goal}`,
  });

  // The rescue runs as a sibling step of `goalGen`, so `parent.input` is this
  // sub-sequencer's `{ goal }` input.
  const fallback = handler({
    name: `${name}-synthesize-goal-fallback`,
    inputSchema: z.unknown(),
    outputSchema: z.object({ goal: z.string() }),
    parentInputSchema: inputSchema,
    execute: async (_error, ctx) => ({
      goal: ctx.parent?.input.goal ?? "",
    }),
  });

  return sequencer({
    name: `${name}-synthesize`,
    inputSchema,
  })
    .step(goalGen)
    .rescue([{ block: fallback }]);
}

/**
 * Resolve the optional goal-synthesis step, or `undefined` when it is disabled.
 * Compose it as the first `.step()` of the pattern pipeline, not inside the
 * planning entry: the entry's state is isolated from the outer state the
 * replanner and synthesizer read.
 */
export function resolveGoalSynthesisStep<TInput extends { goal: string }>(
  synthesizeGoal: GoalSynthesisConfig | undefined,
  opts: { name: string; inputSchema: z.ZodType<TInput>; model?: string },
): BlockDefinition<any, any> | undefined {
  if (synthesizeGoal === undefined || synthesizeGoal === false) return undefined;
  if (synthesizeGoal === true) {
    return createDefaultGoalSynthesizer(opts.name, opts.inputSchema, opts.model);
  }
  return synthesizeGoal;
}

/**
 * Build the entry sequencer: set the initial state, emit the planning meta, run
 * the planner, fill missing task context (on by default), and seed the tasks.
 */
export function createPlanningEntry<
  TInput extends { goal: string },
  TState extends PlanningEntryStateShape,
>(options: PlanningEntryOptions<TInput, TState>): BlockDefinition<any, any> {
  const {
    name,
    inputSchema,
    stateSchema,
    planner,
    maxAttemptsPerTask,
    activeStatusMessage,
    idPrefix,
    taskContext = "goal",
    caps,
  } = options;
  const collectionId = name;

  const setInitialState = handler({
    name: `${name}-set-initial-state`,
    inputSchema,
    sequencerStateSchema: stateSchema,
    execute: async (input, ctx) => {
      await ctx.sequencer!.patchState({
        goal: input.goal,
        status: "planning",
        iteration: 0,
      } as any);
    },
  });

  const emitPlanningMeta = handler({
    name: `${name}-meta-planning`,
    inputSchema: z.unknown(),
    execute: async (_input, ctx) => {
      ctx.emit.data(
        TASK_BOARD_META_DATA_TYPE,
        { collectionId, status: "planning" },
        { key: collectionId, itemVisibility: { client: true, history: false } },
      );
    },
  });

  const seedTasks = createSeedTasksFromPlan({
    name,
    collectionId,
    maxAttemptsPerTask,
    stateSchema,
    ...(idPrefix ? { idPrefix } : {}),
    ...(caps ? { caps } : {}),
  });

  const enricherBlock =
    taskContext === false
      ? undefined
      : taskContext === "goal"
        ? createGoalContextEnricher(name, stateSchema)
        : taskContext.connectInput<{ tasks: unknown[] }>(({ tasks }, ctx) => {
            const goal = ctx.sequencer?.state.goal;
            return { goal: typeof goal === "string" ? goal : "", tasks };
          });

  const planned = sequencer({
    name: `${name}-capture-and-plan`,
    inputSchema,
    stateSchema,
    ...(activeStatusMessage ? { activeStatusMessage } : {}),
  })
    .tap(setInitialState)
    .tap(emitPlanningMeta)
    .step(planner);
  const enriched = enricherBlock === undefined ? planned : planned.step(enricherBlock);
  return enriched.tap(seedTasks);
}
