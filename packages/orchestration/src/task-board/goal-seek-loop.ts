/**
 * `goalSeekLoop`: a config-driven, judge-gated loop over a task board's drain. Hand out work,
 * drain it, ask a judge "are we done?", and repeat, bounded so it terminates; one three-way
 * `Verdict` covers both the drain-empty and LLM-verdict termination styles.
 *
 *   [seed?] → drainPass (board.drain → noteWaiting, again while a turn is owed) →
 *   incrementDrainCount → [afterDrain?] →
 *   stashDrainProjection → judgeStep (judge + validation, judge-scoped rescue) →
 *   coerceAtCap → [replanner?] → applyReplanTasks → normalize →
 *   loopBack(drainPass, when: decision !== "done") →
 *   emitTermination → projectBoard → [finalize?]
 *
 * A drain that leaves a task waiting on a person ends the pass without judging (the judge would
 * rule on unfinished work), spending no iteration, with reason `"waiting-on-a-user"`
 * (`"waiting-on-an-event"` for an external wait only). Run the loop again once it is answered.
 * An answer that lands after the drain stops owes a turn, so the pass drains again (at most
 * `maxIterations` times, uncounted, without re-seeding); if a turn is still owed, it ends as a
 * wait does.
 *
 * Rejected at construction: a non-positive or non-integer `maxIterations`; a sequencer- or
 * factory-backed board (`projectBoard` re-reads through the board mixin); and idless
 * `initialTasks` with `maxIterations > 1` (they re-seed every drain).
 */
import { sequencer, handler } from "@flow-state-dev/core";
import type {
  BlockDefinition,
  SequencerDefinition,
  DefinedMixin,
} from "@flow-state-dev/core";
import { isZodObject } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z, type ZodTypeAny } from "zod";
import type { TaskCollectionRef, TaskInit } from "../tasks";
import { owesTurn, holdActorOf } from "../tasks/collection/holds";
import type { TaskBoardHandle } from "./index";
import { createApplyReplan, type TaskContextSupply } from "./apply-replan";
import { setNextDrainUnseeded } from "./blocks/seed-collection";
import { readEveryTask } from "../tasks/helpers/every-task";

// ---------------------------------------------------------------------------
// Public contract
// ---------------------------------------------------------------------------

/**
 * A judge's verdict after one drain. Three-way because `continue` re-drains existing work while
 * `replan` adds work (inline `tasks`, or the `replanner`); collapsing them would misfire the
 * replanner.
 */
export type Verdict =
  | { decision: "done"; reason: string }
  | { decision: "continue"; reason: string }
  | { decision: "replan"; reason: string; tasks?: TaskInit[] };

/**
 * Input to an inline-fn judge: the resolved ref plus the raw drain result, built inside the judge
 * wrapper because a live ref would not survive a step boundary. A block judge gets the raw drain
 * result and reads the board from `ctx`.
 */
export interface JudgeInput {
  collection: TaskCollectionRef;
  drainResult: unknown;
}

/**
 * The judge slot: a block or sub-sequencer whose output maps to a `Verdict`, or an inline fn
 * returning a complete one.
 */
export type JudgeSlot =
  | BlockDefinition<any, any>
  | SequencerDefinition<any, any>
  | ((input: JudgeInput, ctx: BlockContext) => Verdict | Promise<Verdict>);

export interface GoalSeekLoopConfig {
  /** Name for the loop's outer sequencer and its internal block-name prefix. */
  name: string;
  /**
   * Input schema forwarded to the outer sequencer verbatim, so a re-expressed pattern keeps its
   * public block metadata. Omit for `z.unknown()`.
   */
  inputSchema?: ZodTypeAny;
  /** Forwarded to the outer sequencer so a re-expressed pattern keeps its status emission. */
  activeStatusMessage?: string;
  /** The drain substrate, mounted as the loop target. Must be request- or resource-backed. */
  board: TaskBoardHandle<any, any, any>;
  /**
   * Extra state fields merged into the loop-owner state container, so re-expressed blocks can read
   * and patch their own fields. The loop's own fields are `goalSeekLoop`-prefixed.
   */
  stateSchema?: ZodTypeAny;
  /**
   * Produces the initial tasks before the drain (so it needs request/resource backing). Optional
   * when tasks are pre-seeded.
   */
  seed?: BlockDefinition<any, any> | SequencerDefinition<any, any>;
  /** Runs as a `.tap` after each drain, before the judge. */
  afterDrain?: BlockDefinition<any, any>;
  /** Evaluated after `afterDrain` → `Verdict`. MANDATORY. */
  judge: JudgeSlot;
  /**
   * Runs on a `replan` verdict with no inline `tasks`; its `{ tasks }` flow through the add step,
   * validated and rescue-wrapped like the judge.
   */
  replanner?: BlockDefinition<any, any>;
  /** Forwarded to the lifted `createApplyReplan` for replanned-task defaults. */
  maxAttemptsPerTask?: number;
  /** Forwarded to the lifted `createApplyReplan` for replanned-task context. */
  taskContext?: TaskContextSupply;
  /** Hard backstop: total drains, a finite positive integer (`maxIterations - 1` loop-back jumps). */
  maxIterations: number;
  /**
   * Synthesizer over the settled-board projection (`goalSeekLoop` projects the
   * board before invoking it). Omit to return that projection raw.
   */
  finalize?: BlockDefinition<any, any> | SequencerDefinition<any, any>;
  /**
   * Judge-error posture. `"skip"` (default) lands a judge throw or malformed verdict as
   * `{ done, "judge-error" }`; `"fail"` propagates it. Covers only the judge and replanner; a seed
   * or drain failure always propagates.
   */
  onError?: "skip" | "fail";
}

/**
 * Data type of the loop's terminal record (reason + drain count), distinct from
 * `task-board-meta`. Stamped `{ client: false, history: false }`.
 */
export const GOAL_SEEK_LOOP_TERMINATION_DATA_TYPE = "goal-seek-loop-termination";

// ---------------------------------------------------------------------------
// mapToVerdict
// ---------------------------------------------------------------------------

/**
 * Mapping from a bring-your-own decision shape to a `Verdict`. A default reason is injected when
 * `reason` is omitted, so a decision-only source is not malformed.
 */
export interface VerdictMapping<TSource> {
  decision: (source: TSource) => Verdict["decision"];
  reason?: (source: TSource) => string;
  tasks?: (source: TSource) => TaskInit[] | undefined;
}

const DEFAULT_REASON: Record<Verdict["decision"], string> = {
  done: "converged",
  continue: "continue",
  replan: "replan",
};

/**
 * Adapt an existing decision shape to a `Verdict`, injecting a default reason when the source
 * omits one.
 */
export function mapToVerdict<TSource>(
  source: TSource,
  mapping: VerdictMapping<TSource>,
): Verdict {
  const decision = mapping.decision(source);
  const reason = mapping.reason?.(source) ?? DEFAULT_REASON[decision];
  if (decision === "replan") {
    const tasks = mapping.tasks?.(source);
    return tasks !== undefined
      ? { decision, reason, tasks }
      : { decision, reason };
  }
  return { decision, reason };
}

// ---------------------------------------------------------------------------
// State + verdict validation schemas
// ---------------------------------------------------------------------------

/** Verdict validation — requires `reason` (mapped sources get a default via
 *  `mapToVerdict`; an inline judge must return a complete `Verdict`). */
const verdictSchema = z.discriminatedUnion("decision", [
  z.object({ decision: z.literal("done"), reason: z.string() }).passthrough(),
  z.object({ decision: z.literal("continue"), reason: z.string() }).passthrough(),
  z
    .object({
      decision: z.literal("replan"),
      reason: z.string(),
      tasks: z.array(z.unknown()).optional(),
    })
    .passthrough(),
]);

/** The loop's own bookkeeping, `goalSeekLoop`-prefixed to avoid caller collision. */
const goalSeekLoopStateSchema = z.object({
  goalSeekLoopDrains: z.number().default(0),
  // Keep the verdict summary across drains. Inline tasks travel to applyReplan on the chain.
  goalSeekLoopVerdict: z.object({
    decision: z.enum(["done", "continue", "replan"]),
    reason: z.string(),
  }).nullable().default(null),
  goalSeekLoopDrainResult: z.unknown().nullable().default(null),
  /** Whether the last drain left a task waiting on a person: the pass ends without a judge. */
  goalSeekLoopWaiting: z.boolean().default(false),
  /** Who the waiting task waits on: a person, or only an event outside the board. `null` when none waits. */
  goalSeekLoopWaitingOn: z.enum(["user", "system"]).nullable().default(null),
  /** Whether the last drain left a task owing a turn, and none waiting on a person: the pass drains again. */
  goalSeekLoopOwed: z.boolean().default(false),
});

/** The termination reason of a pass a task waiting on a person ended. */
const WAITING_ON_A_USER = "waiting-on-a-user";
/** The termination reason of a pass a task waiting on an event outside the board ended, with none waiting on a person. */
const WAITING_ON_AN_EVENT = "waiting-on-an-event";

/** Transparent drain steps read these flags from their nearest stateful loop. */
const owedNow = (_input: unknown, ctx: BlockContext): boolean =>
  ctx.sequencer?.state.goalSeekLoopOwed === true;

const unfinishedNow = (_input: unknown, ctx: BlockContext): boolean =>
  ctx.sequencer?.state.goalSeekLoopWaiting === true || ctx.sequencer?.state.goalSeekLoopOwed === true;

function mergeStateSchema(extra: ZodTypeAny | undefined, name: string): ZodTypeAny {
  if (extra === undefined) return goalSeekLoopStateSchema;
  // Only a ZodObject merges field-wise; dropping a caller's non-object schema silently would lose its
  // fields, so fail fast.
  if (isZodObject(extra)) {
    return goalSeekLoopStateSchema.merge(extra);
  }
  throw new Error(
    `[goalSeekLoop] "${name}" stateSchema must be a ZodObject so its fields can merge ` +
      `into the loop-owner state (got ${(extra as { constructor?: { name?: string } }).constructor?.name ?? typeof extra}). ` +
      `Wrap your fields in z.object({ ... }).`,
  );
}

// ---------------------------------------------------------------------------
// Factory
// ---------------------------------------------------------------------------

/**
 * Build a `goalSeekLoop` sequencer. See the module doc for the assembly and
 * preconditions.
 */
export function goalSeekLoop(config: GoalSeekLoopConfig): SequencerDefinition<any, any> {
  const {
    name,
    inputSchema = z.unknown(),
    activeStatusMessage,
    board,
    stateSchema,
    seed,
    afterDrain,
    judge,
    replanner,
    maxAttemptsPerTask = 1,
    taskContext,
    maxIterations,
    finalize,
    onError = "skip",
  } = config;

  // ---- Construction-time guards (fail fast) --------------------------------

  if (!Number.isSafeInteger(maxIterations) || maxIterations <= 0) {
    throw new Error(
      `[goalSeekLoop] "${name}" maxIterations must be a finite positive integer (got ${maxIterations})`,
    );
  }
  if (board.backing === "sequencer" || board.backing === "factory") {
    throw new Error(
      `[goalSeekLoop] "${name}" requires a request- or resource-backed board; ` +
        `"${board.backing}" backing is unsupported (it cannot be re-drained/projected). ` +
        `Use the default request backing or a defineTaskCollection resource.`,
    );
  }
  // The judge rules on the board as the drain left it, but a delegation board's drain can return
  // with a row still running.
  if (board.mode === "delegation") {
    throw new Error(
      `[goalSeekLoop] "${name}" can't loop over "${board.mixin.name}", a delegation board: ` +
        `its drain returns while the tasks it handed to other sessions still run, so the judge ` +
        `would rule on unfinished work. Loop over a plan board, whose drain waits on every task.`,
    );
  }
  if (maxIterations > 1 && board.hasIdlessInitialTasks) {
    throw new Error(
      `[goalSeekLoop] "${name}" cannot loop (maxIterations > 1) over a board whose ` +
        `initialTasks carry no stable id — they re-seed on every drain. Give each ` +
        `initialTask an id, or seed via the loop's own seed slot.`,
    );
  }

  const boardMixinName = board.mixin.name;
  const merged = mergeStateSchema(stateSchema, name);

  // ---- Small state-touching helpers (read/patch the loop-owner container) --

  // After each drain: does a task wait on a person, or (none waiting) owe a turn from an answer
  // that landed after the drain stopped?
  const noteWaiting = handler({
    name: `${name}-gsl-note-waiting`,
    inputSchema: z.unknown(),
    uses: [board.mixin],
    sequencerStateSchema: goalSeekLoopStateSchema,
    execute: async (_input, ctx) => {
      const ref = await ctx.fns[boardMixinName].tasks();
      const rows = ref.list();
      const on = rows.map((row) => holdActorOf(row));
      const waitingOnWho = on.includes("user") ? "user" : on.includes("system") ? "system" : null;
      const waiting = waitingOnWho !== null;
      await ctx.sequencer!.patchState({
        goalSeekLoopWaiting: waiting,
        goalSeekLoopWaitingOn: waitingOnWho,
        goalSeekLoopOwed: !waiting && rows.some(owesTurn),
      });
    },
  });

  // A pass a task waiting on a person (or owing a turn) ended judges nothing, so it spends no iteration.
  const waitingVerdict = handler({
    name: `${name}-gsl-waiting-verdict`,
    inputSchema: z.unknown(),
    sequencerStateSchema: goalSeekLoopStateSchema,
    execute: (_input, ctx): Verdict => ({
      decision: "done",
      reason:
        ctx.sequencer!.state.goalSeekLoopWaitingOn === "system"
          ? WAITING_ON_AN_EVENT
          : WAITING_ON_A_USER,
    }),
  });

  const incrementDrainCount = handler({
    name: `${name}-gsl-increment-drains`,
    inputSchema: z.unknown(),
    sequencerStateSchema: goalSeekLoopStateSchema,
    execute: async (_input, ctx) => {
      if (unfinishedNow(undefined, ctx)) return;
      const next = ctx.sequencer!.state.goalSeekLoopDrains + 1;
      await ctx.sequencer!.patchState({ goalSeekLoopDrains: next });
    },
  });

  // Re-read after `afterDrain` (post-cascade): the drain's carried value is not a projection.
  const stashDrainProjection = handler({
    name: `${name}-gsl-stash-projection`,
    inputSchema: z.unknown(),
    uses: [board.mixin],
    sequencerStateSchema: goalSeekLoopStateSchema,
    execute: async (_input, ctx) => {
      const ref = await ctx.fns[boardMixinName].tasks();
      const projection = await projectCollection(ref);
      await ctx.sequencer!.patchState({ goalSeekLoopDrainResult: projection });
    },
  });

  // ---- judgeStep: run judge → validate, judge-scoped rescue
  // The live ref never goes on the chain (a step boundary would reject it); an inline judge's
  // `JudgeInput` is built inside the wrapper.

  const judgeBlock: BlockDefinition<any, any> =
    typeof judge === "function"
      ? handler({
          name: `${name}-gsl-judge`,
          inputSchema: z.unknown(),
          uses: [board.mixin],
          execute: async (drainResult, ctx) => {
            const collection = await ctx.fns[boardMixinName].tasks();
            return judge({ collection, drainResult }, ctx);
          },
        })
      : (judge as BlockDefinition<any, any>);

  const validateVerdictBlock = handler({
    name: `${name}-gsl-validate-verdict`,
    inputSchema: z.unknown(),
    execute: (raw) => {
      const parsed = verdictSchema.safeParse(raw);
      if (!parsed.success) {
        throw new Error(
          `[goalSeekLoop] "${name}" judge returned a malformed verdict: ${parsed.error.message}`,
        );
      }
      const v = parsed.data as Verdict;
      // A `replan` with no non-empty inline tasks and no replanner would re-drain the settled board to
      // the cap, so it is a judge-error.
      const replanTasks = (v as { tasks?: unknown }).tasks;
      const hasInlineWork = Array.isArray(replanTasks) && replanTasks.length > 0;
      if (v.decision === "replan" && !hasInlineWork && !replanner) {
        throw new Error(
          `[goalSeekLoop] "${name}" judge returned "replan" with no tasks and no replanner configured`,
        );
      }
      return v;
    },
  });

  // Maps a judge/validation throw to a judge-error verdict and re-stamps the stashed verdict.
  const judgeErrorRescue = handler({
    name: `${name}-gsl-judge-error`,
    inputSchema: z.unknown(),
    sequencerStateSchema: goalSeekLoopStateSchema,
    execute: async (_error, ctx) => {
      const verdict: Verdict = { decision: "done", reason: "judge-error" };
      await ctx.sequencer!.patchState({ goalSeekLoopVerdict: verdict });
      return verdict;
    },
  });

  // No stateSchema, so inner blocks' `ctx.sequencer` resolves to the loop-owner container. The
  // rescue covers only the judge, never an earlier seed or drain failure.
  let judgeStep = sequencer({ name: `${name}-gsl-judge-step`, inputSchema: z.unknown() })
    .step(judgeBlock)
    .step(validateVerdictBlock);
  if (onError === "skip") {
    judgeStep = judgeStep.rescue([{ block: judgeErrorRescue }]);
  }

  // At the last drain, coerce only a non-done verdict to `{ done, "max-iterations" }`, before
  // replan so a final replan adds no un-drainable work.
  const coerceAtCap = handler({
    name: `${name}-gsl-coerce-cap`,
    inputSchema: z.unknown(),
    sequencerStateSchema: goalSeekLoopStateSchema,
    execute: async (input, ctx) => {
      const verdict = input as Verdict;
      const drains = ctx.sequencer!.state.goalSeekLoopDrains;
      const coerced: Verdict =
        drains >= maxIterations && verdict.decision !== "done"
          ? { decision: "done", reason: "max-iterations" }
          : verdict;
      await ctx.sequencer!.patchState({
        goalSeekLoopVerdict: { decision: coerced.decision, reason: coerced.reason },
      });
      return coerced;
    },
  });

  // Validated and rescue-scoped like the judge, so a no-task payload lands via `onError`.
  const wrappedReplanner = replanner
    ? buildWrappedReplanner({ name, replanner, onError, judgeErrorRescue })
    : undefined;

  const applyReplanTasks = createApplyReplan({
    name,
    maxAttemptsPerTask,
    ...(taskContext !== undefined ? { taskContext } : {}),
    mixin: board.mixin,
    sequencerStateSchema: merged,
  });

  // ---- Terminal + projection blocks ----------------------------------------

  const emitTermination = handler({
    name: `${name}-gsl-emit-termination`,
    inputSchema: z.unknown(),
    sequencerStateSchema: goalSeekLoopStateSchema,
    execute: async (_input, ctx) => {
      const { goalSeekLoopDrains: iterations, goalSeekLoopVerdict } = ctx.sequencer!.state;
      const reason = goalSeekLoopVerdict?.reason ?? "converged";
      // An observability record for tooling and tests; it reaches no client and no model.
      ctx.emit.data(
        GOAL_SEEK_LOOP_TERMINATION_DATA_TYPE,
        { collectionId: board.collectionId, reason, iterations },
        { key: `${board.collectionId}:goalSeekLoop-termination`, itemVisibility: { client: false, history: false } },
      );
    },
  });

  const projectBoard = handler({
    name: `${name}-gsl-project`,
    inputSchema: z.unknown(),
    sequencerStateSchema: goalSeekLoopStateSchema,
    execute: (_input, ctx) => ctx.sequencer!.state.goalSeekLoopDrainResult,
  });

  // ---- Assemble the pipeline ----------------------------------------------

  let pipeline: any = sequencer({
    name,
    inputSchema,
    stateSchema: merged,
    uses: [board.mixin],
    ...(activeStatusMessage ? { activeStatusMessage } : {}),
  });

  if (seed !== undefined) pipeline = pipeline.step(seed);

  // One pass's drain: drain, read the board, and drain again while a task owes a turn and none
  // waits on a person. No state schema, so it shares the loop's state. A re-drain does not re-seed
  // (an id-less initial task would be added twice).
  const drainPass = sequencer({ name: `${name}-gsl-drain-pass`, inputSchema: z.unknown(), uses: [board.mixin] })
    .step((input: unknown, ctx: BlockContext) => {
      if (board.hasIdlessInitialTasks) setNextDrainUnseeded(ctx, board.collectionId, owedNow(input, ctx));
      return input;
    }, board.drain)
    .tap(noteWaiting)
    .loopBack(board.drain.name, { when: owedNow, maxIterations });

  pipeline = pipeline
    .step(drainPass)
    .tap(incrementDrainCount);
  if (afterDrain !== undefined) pipeline = pipeline.tap(afterDrain);
  pipeline = pipeline
    .tap(stashDrainProjection)
    .stepIf(unfinishedNow, waitingVerdict)
    .stepIf((input: unknown, ctx: BlockContext) => !unfinishedNow(input, ctx), judgeStep)
    .step(coerceAtCap);
  if (wrappedReplanner !== undefined) {
    pipeline = pipeline.stepIf(
      // Fire the replanner on a `replan` with no non-empty inline tasks.
      (v: Verdict) => {
        const tasks = (v as { tasks?: unknown }).tasks;
        return v.decision === "replan" && !(Array.isArray(tasks) && tasks.length > 0);
      },
      wrappedReplanner,
    );
  }
  pipeline = pipeline
    .stepIf(
      // Add tasks only on a non-`done` verdict carrying an array, so a stray `tasks` on a `done` is not
      // applied as a replan.
      (v: unknown) =>
        (v as { decision?: string }).decision !== "done" &&
        Array.isArray((v as { tasks?: unknown }).tasks),
      applyReplanTasks,
    )
    .map((v: unknown) => ({
      decision: (v as { decision?: string }).decision ?? "continue",
    }))
    .loopBack(drainPass.name, {
      when: (v: unknown) => (v as { decision?: string }).decision !== "done",
      maxIterations: maxIterations - 1,
    })
    .tap(emitTermination)
    .step(projectBoard);

  // Nothing is final while a task waits on a person or owes a turn.
  if (finalize !== undefined) pipeline = pipeline.stepIf((input: unknown, ctx: BlockContext) => !unfinishedNow(input, ctx), finalize);

  return pipeline as SequencerDefinition<any, any>;
}

// ---------------------------------------------------------------------------
// Internals
// ---------------------------------------------------------------------------

/** Build the settled-board projection `finalize`/omitted-`finalize` return. */
async function projectCollection(ref: TaskCollectionRef): Promise<{
  tasks: Array<{ id: string; goal: string; status: string; output: unknown; error?: string }>;
  results: unknown[];
}> {
  // The judge reads every result: on a durable board, every page of its history too.
  const tasks = await readEveryTask(ref);
  return {
    tasks: tasks.map((t) => ({
      id: t.id,
      goal: t.goal,
      status: t.status,
      output: t.output,
      ...(t.error !== undefined ? { error: t.error } : {}),
    })),
    results: tasks
      .filter((t) => t.status === "done")
      .map((t) => t.output)
      .filter((o): o is unknown => o !== undefined),
  };
}

/**
 * Wrap a configured replanner so its output (`{ tasks }`, non-empty) is validated inside a rescue
 * scoped like the judge's.
 */
function buildWrappedReplanner(opts: {
  name: string;
  replanner: BlockDefinition<any, any>;
  onError: "skip" | "fail";
  judgeErrorRescue: BlockDefinition<any, any>;
}): SequencerDefinition<any, any> {
  const { name, replanner, onError, judgeErrorRescue } = opts;
  const validateReplannerOutput = handler({
    name: `${name}-gsl-validate-replan`,
    inputSchema: z.unknown(),
    execute: (raw) => {
      const parsed = z.object({ tasks: z.array(z.unknown()) }).safeParse(raw);
      if (!parsed.success || parsed.data.tasks.length === 0) {
        throw new Error(
          `[goalSeekLoop] "${name}" replanner emitted no tasks on a "replan" verdict`,
        );
      }
      return raw;
    },
  });

  let seq: any = sequencer({ name: `${name}-gsl-replanner`, inputSchema: z.unknown() })
    .step(replanner)
    .step(validateReplannerOutput);
  if (onError === "skip") {
    seq = seq.rescue([{ block: judgeErrorRescue }]);
  }
  return seq as SequencerDefinition<any, any>;
}
