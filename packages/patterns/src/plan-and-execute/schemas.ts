// FIX-447.
/**
 * Schemas for the plan-and-execute pattern.
 *
 * After the migration onto the taskBoard substrate, the pattern's
 * own state is intentionally minimal — task storage lives on the request-
 * scoped TaskCollection (see `getOrCreateTaskCollection({ backing: "state" })` with no `state`)
 * and the outer sequencer only tracks the original goal, an optional
 * pattern-specific status, and the iteration counter consumed by the
 * replan loop.
 */
import { z } from "zod";

// ---------------------------------------------------------------------------
// Sequencer state (post-migration: minimal)
// ---------------------------------------------------------------------------

/**
 * Outer sequencer state for plan-and-execute.
 *
 * Tasks themselves live on the request-scoped TaskCollection — they are
 * NOT stored here. `iteration` is owned by the replan loop and bumped
 * by `evaluatePlanProgress`; `status` is a pattern-level status used
 * for the `task-board-meta` extensions (`planning | executing |
 * replanning | synthesizing`).
 */
export const planAndExecuteStateSchema = z.object({
  goal: z.string().default(""),
  status: z
    .enum([
      "planning",
      "executing",
      "replanning",
      "synthesizing",
      "completed",
      "failed",
    ])
    .optional(),
  iteration: z.number().default(0),
});

export type PlanAndExecuteState = z.infer<typeof planAndExecuteStateSchema>;

// ---------------------------------------------------------------------------
// Input / iteration output
// ---------------------------------------------------------------------------

export const planAndExecuteInputSchema = z.object({
  goal: z.string().describe("The goal to plan and execute"),
});

export type PlanAndExecuteInput = z.infer<typeof planAndExecuteInputSchema>;

/**
 * Output of each iteration in the replan loop. The `loopBack` predicate
 * exits when `decision === "complete"`.
 */
export const iterationOutputSchema = z.object({
  decision: z.enum(["continue", "replan", "complete"]),
});

export type IterationOutput = z.infer<typeof iterationOutputSchema>;

// ---------------------------------------------------------------------------
// Evaluator verdict (extended shape)
// ---------------------------------------------------------------------------

/**
 * Evaluator output. Custom evaluators may return `score` / `feedback` /
 * `reasoning` for richer telemetry, and may pre-bake `tasks` to skip the
 * replanner step when `decision === "replan"`.
 */
export const evaluatorVerdictSchema = z.object({
  decision: z.enum(["continue", "complete", "replan"]),
  score: z.number().optional(),
  feedback: z.string().optional(),
  reasoning: z.string().optional(),
  tasks: z.array(z.unknown()).optional(),
});

export type EvaluatorVerdict = z.infer<typeof evaluatorVerdictSchema>;
