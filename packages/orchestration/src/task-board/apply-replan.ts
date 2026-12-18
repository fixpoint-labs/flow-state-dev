/**
 * `applyReplan`: add replanner-produced tasks to a board's collection during a replan iteration.
 * Lives here, below patterns, so `goalSeekLoop` can run it; patterns re-export it.
 *
 * Runs after the replanner, or after a judge that returned `tasks` inline, and returns
 * `{ decision: "continue" }` so the loop re-enters the board. A replanner often re-emits an
 * existing id ("redo task-1"), so colliding ids get a `-replan-N` suffix and within-batch deps
 * are remapped. With a board `mixin`, tasks go through the board's own accessor
 * (`ctx.fns.<name>.tasks()`); without one, the request-backed ref is rebuilt by name.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockDefinition, DefinedMixin } from "@flow-state-dev/core";
import { z, type ZodTypeAny } from "zod";
import {
  getOrCreateTaskCollection,
  TaskFilingRefusedError,
  type Task,
  type TaskCollectionRef,
  type TaskInit,
} from "../tasks";
import type { TaskBoardMixinAccessor } from "./mixin";
import { SKIPPED_LABEL } from "../tasks/collection/cascade";
import { skippedFor } from "../tasks/collection/cascade";
import { generateId } from "../tasks/generate-id";

/**
 * How a task's `context` is filled when the planner didn't supply one: `"goal"` (default) copies
 * the goal in; `false` leaves it empty; a block runs a custom enricher (seed path only; the
 * replan path always uses the goal-fill).
 */
export type TaskContextSupply = "goal" | false | BlockDefinition<any, any>;

export interface ApplyReplanOptions {
  /** Pattern/board name (also the default request collection id). */
  name: string;
  /** Default `maxAttempts` to stamp on tasks that don't carry one. */
  maxAttemptsPerTask: number;
  /**
   * Context supply for replanned tasks, which re-enter the board without the planning-entry
   * enricher. Unless `false`, a task without context gets the goal; a custom block falls back to the
   * goal-fill here. Default `"goal"`.
   */
  taskContext?: TaskContextSupply;
  /**
   * Board mixin for backing-aware resolution: when provided, tasks are read and written
   * through `ctx.fns.<mixin.name>.tasks()`. Omit to rebuild the request-backed ref by name.
   */
  mixin?: DefinedMixin<any, any>;
  /**
   * Sequencer state schema the block declares, so its `ctx.sequencer.state.goal` read is typed
   * against the caller's real container and no field is stripped. Defaults to a passthrough with an
   * optional `goal`.
   */
  sequencerStateSchema?: ZodTypeAny;
}

/** Minimal state shape the block reads: the outer goal for context gap-fill. */
const defaultApplyReplanStateSchema = z
  .object({ goal: z.string().nullable().default(null) })
  .passthrough();

/**
 * Build the apply-replan handler. Its input carries a `tasks: TaskInit[]` array, from the
 * evaluator or the replanner.
 */
export function createApplyReplan(options: ApplyReplanOptions) {
  const {
    name,
    maxAttemptsPerTask,
    taskContext = "goal",
    sequencerStateSchema = defaultApplyReplanStateSchema,
  } = options;
  const mixin: DefinedMixin<string, Pick<TaskBoardMixinAccessor, "tasks">> | undefined =
    options.mixin;
  const collectionId = name;

  return handler({
    name: `${name}-apply-replan`,
    ...(mixin ? { uses: [mixin] } : {}),
    inputSchema: z
      .object({
        tasks: z.array(
          z
            .object({
              id: z.string().optional(),
              goal: z.string(),
              deps: z.array(z.string()).optional(),
              dependencies: z.array(z.string()).optional(),
              priority: z.union([z.number(), z.string()]).optional(),
              maxAttempts: z.number().optional(),
              input: z.unknown().optional(),
            })
            .passthrough(),
        ),
      })
      .passthrough(),
    outputSchema: z.object({
      decision: z.enum(["continue", "replan", "complete"]).default("continue"),
    }),
    sequencerStateSchema,

    execute: async (input, ctx) => {
      // Backing-aware resolution: route through the board's own accessor when a
      // mixin is supplied, else reconstruct the request-backed ref by name.
      const collection =
        mixin !== undefined
          ? await ctx.fns[mixin.name].tasks()
          : await getOrCreateTaskCollection({
              ctx,
              backing: "state",
              collectionId,
            });

      // Ids this batch took, beside the board's own: a durable board reads a finished one by id.
      const taken = new Set<string>();
      const isTaken = async (id: string): Promise<boolean> => {
        if (taken.has(id)) return true;
        await collection.load?.([id]);
        return collection.get(id) !== undefined;
      };

      // One unique final id per task (by index): collisions with existing rows are suffixed, and two
      // batch tasks with the same id stay distinct, or `createTasks` would reject the batch. `idRemap`
      // rewrites deps; for a repeated id the last occurrence wins.
      const finalIds: (string | undefined)[] = [];
      const idRemap = new Map<string, string>();
      for (const t of input.tasks) {
        if (t.id === undefined) {
          finalIds.push(undefined);
          continue;
        }
        let candidate = t.id;
        let suffix = 1;
        while (await isTaken(candidate)) {
          candidate = `${t.id}-replan-${suffix}`;
          suffix++;
        }
        taken.add(candidate);
        finalIds.push(candidate);
        idRemap.set(t.id, candidate);
      }

      // Mirror the planning-entry enricher: a replanned task without context gets the goal.
      const goal =
        (ctx.sequencer?.state as { goal?: string } | undefined)?.goal ?? "";

      const tasks: TaskInit[] = input.tasks.map((t, i) => {
        const remappedId = finalIds[i];
        const rawDeps = t.deps ?? t.dependencies ?? [];
        const remappedDeps = rawDeps.map((d) => idRemap.get(d) ?? d);
        const emittedContext = t.context;
        const context =
          typeof emittedContext === "string" && emittedContext.length > 0
            ? emittedContext
            : taskContext !== false && goal.length > 0
              ? goal
              : undefined;
        // Keep a passthrough `title`, as `createSeedTasksFromPlan` does.
        const emittedTitle = t.title;
        return {
          ...(remappedId !== undefined ? { id: remappedId } : {}),
          goal: t.goal,
          ...(typeof emittedTitle === "string" ? { title: emittedTitle } : {}),
          deps: remappedDeps,
          ...(typeof t.priority === "number" ? { priority: t.priority } : {}),
          ...(context !== undefined ? { context } : {}),
          ...(t.input !== undefined ? { input: t.input } : {}),
          maxAttempts: t.maxAttempts ?? maxAttemptsPerTask,
        };
      });

      if (tasks.length > 0) {
        await addSkippingDeadDeps(collection, tasks);
      }

      return { decision: "continue" as const };
    },
  });
}

/**
 * File a replan's tasks. A replan comes after a failure, which is
 * when a planner is most likely to name the failed task: a task whose
 * dependency has already failed or been cancelled is filed skipped
 * (`cancelled`, labelled `skipped`), as such a dependent always ended, and so
 * is each batch task that depends on it. The rest of the replan is filed, and
 * the evaluator judges again. Every other refusal (a dependency on no task, a
 * loop) still fails the run.
 */
async function addSkippingDeadDeps(collection: TaskCollectionRef, tasks: readonly TaskInit[]): Promise<void> {
  // Every row needs its id first: a refusal names the row it refused by id.
  let batch: TaskInit[] = tasks.map((task) => ({ ...task, id: task.id ?? generateId("task") }));
  for (;;) {
    try {
      await collection.createTasks(batch);
      return;
    } catch (error) {
      if (!(error instanceof TaskFilingRefusedError) || error.rule !== "dependency_ended" || error.taskId === undefined) throw error;
      const skipped = skipWithDependents(batch, error.taskId, (id) => collection.get(id));
      // A refusal naming no row this batch can skip would repeat: fail as before.
      if (skipped === batch) throw error;
      batch = skipped;
    }
  }
}

/**
 * `batch` with `id` and every batch row that depends on it, transitively,
 * filed skipped, each with the `error` and `causedBy` a cascade's cancel
 * writes: the stored dependency that ended, else the batch row skipped first.
 */
function skipWithDependents(batch: TaskInit[], id: string, stored: (id: string) => Pick<Task, "id" | "status"> | undefined): TaskInit[] {
  const skip = new Set<string>([id]);
  for (let grew = true; grew; ) {
    grew = false;
    for (const row of batch) {
      if (row.id !== undefined && !skip.has(row.id) && (row.deps ?? []).some((dep) => skip.has(dep))) {
        skip.add(row.id);
        grew = true;
      }
    }
  }
  if (!batch.some((row) => row.id !== undefined && skip.has(row.id) && row.status !== "cancelled")) return batch;
  const causeOf = (row: TaskInit): Pick<Task, "id" | "status"> | undefined => {
    const deps = row.deps ?? [];
    const ended = deps.map(stored).find((dep) => dep?.status === "failed" || dep?.status === "cancelled");
    if (ended !== undefined) return ended;
    const skippedDep = deps.find((dep) => dep !== row.id && skip.has(dep));
    return skippedDep === undefined ? undefined : { id: skippedDep, status: "cancelled" };
  };
  return batch.map((row) => {
    if (row.id === undefined || !skip.has(row.id) || row.status === "cancelled") return row;
    const cause = causeOf(row);
    return {
      ...row,
      status: "cancelled" as const,
      labels: [...new Set([...(row.labels ?? []), SKIPPED_LABEL])],
      ...(cause !== undefined ? skippedFor(cause) : {}),
    };
  });
}
