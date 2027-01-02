/**
 * Debate pattern: debaters with assigned stances argue over several rounds, and a
 * judge runs once at the end.
 *
 * Without a `moderator`, every debater speaks every round in declared order. With
 * one, the moderator opens each round: it picks who speaks, may give a `briefing`
 * and a `newAngle`, and may set `done: true` to make the round the last.
 */
import { sequencer, handler, utility } from "@flow-state-dev/core";
import type {
  ItemVisibility,
  GeneratorSlot,
  InstructionsSlot,
  SequencerDefinition,
  ToolsSlot,
  UsesSlot,
} from "@flow-state-dev/core";
import type {
  BlockContext,
  BlockDefinition,
  DefinedResource,
  ResourceRef,
} from "@flow-state-dev/core/types";
import { z, type ZodTypeAny } from "zod";
import {
  debateInputSchema,
  debateStateSchema,
  createDebateTranscript,
  type DebateInput,
  type DebateModeratorOutput,
  type DebateRawOutput,
  type DebateTranscriptState,
  type DebateVerdict,
} from "./schemas";
import { createInitTranscript } from "./blocks/init-transcript";
import { createRecordArgument } from "./blocks/record-argument";
import { createDebater } from "./blocks/default-debater";
import { createJudge } from "./blocks/default-judge";
import { createSynthesize } from "./blocks/default-synthesizer";

export {
  debateInputSchema,
  debateStateSchema,
  debateContributionEntrySchema,
  debateVerdictSchema,
  debateTranscriptStateSchema,
  debateModeratorOutputSchema,
  debateModeratorDecisionSchema,
  createDebateTranscript,
} from "./schemas";
export type {
  DebateInput,
  DebateState,
  DebateContributionEntry,
  DebateVerdict,
  DebateTranscriptState,
  DebateRawOutput,
  DebateModeratorOutput,
  DebateModeratorDecision,
} from "./schemas";
export { createDebater } from "./blocks/default-debater";
export { createJudge, formatTranscriptForJudge } from "./blocks/default-judge";
export { createSynthesize } from "./blocks/default-synthesizer";
export { createModerator } from "./blocks/default-moderator";
export { createInitTranscript } from "./blocks/init-transcript";
export { createRecordArgument } from "./blocks/record-argument";

/** A single debater worker. */
export interface DebaterConfig {
  /**
   * Used for attribution and as the audit task's `assignee`. Must be unique within the
   * debaters.
   */
  name: string;
  /** The position the debater argues. */
  stance: string;
  /**
   * Persona for the default debater's prompt (e.g. "skeptical engineer"). Ignored if
   * `block` is provided.
   */
  role?: string;
  /**
   * Replaces the default LLM debater. Must produce a string or `{ text: string }`;
   * other shapes are coerced via `String()` with a one-time warning.
   */
  block?: BlockDefinition<any, any>;
}

export interface DebateConfig<TOutputSchema extends ZodTypeAny = ZodTypeAny> {
  name: string;
  /** At least 2 entries required; each `name` must be unique. */
  debaters: DebaterConfig[];
  /** Default 2. >4 emits a one-time warning about diminishing returns. */
  maxRounds?: number;
  /**
   * Judge override. Receives `{ question }` (and reads the transcript resource)
   * and must produce `{ verdict: string, winner: string | null, reasoning: string }`.
   * Cannot be `false`.
   */
  judge?: BlockDefinition<any, any>;
  /** Optional final synthesizer. Pass `false` to return the raw shape. */
  synthesizer?: BlockDefinition<any, any> | false;
  /**
   * Opens each round: picks the speakers, may supply a `briefing` and `newAngle`
   * they see, and may set `done: true` to make this the last round (it still
   * runs). Sees the transcript of prior rounds only. Cannot be `false`.
   */
  moderator?: BlockDefinition<any, any>;
  /**
   * Shared transcript resource. Default: an internal `createDebateTranscript()`.
   * Pass one when a custom `moderator`, `judge`, or `synthesizer` declares the
   * transcript on its own `resources:` slot: two `defineResource()` instances
   * under one key are rejected.
   */
  transcript?: DefinedResource;
  /**
   * Evaluated after each round; return true to exit before `maxRounds`. Should be
   * pure and total: a throw surfaces as a loop runtime error.
   */
  terminateWhen?: (ctx: BlockContext) => boolean;
  outputSchema?: TOutputSchema;
  /** Pattern-level instructions injected into default blocks only. */
  instructions?: InstructionsSlot<DebateInput>;
  /** Default model for internal generators. */
  model?: string;
  uses?: UsesSlot;
  tools?: ToolsSlot;
  context?: GeneratorSlot<any, any>;
  judgeVisibility?: ItemVisibility;
  synthesizerVisibility?: ItemVisibility;
  debaterVisibility?: ItemVisibility;
  /**
   * Strip debater names (not stances) from the judge's view of the transcript.
   * Default `true`. Mitigates self-bias when the judge and a debater share a model.
   */
  anonymizeTranscript?: boolean;
  /**
   * Shuffle argument order within each round for the judge. Default `true`. Mitigates
   * position bias.
   */
  shuffleForJudge?: boolean;
  /** Stable id for the audit `TaskCollection`. Defaults to `name`. */
  collectionId?: string;
}

/**
 * Build a Debate coordination pattern. Returns a sequencer block that takes
 * `{ question: string }` and returns the synthesizer's output (or
 * `DebateRawOutput` if `synthesizer: false`).
 *
 * @throws On fewer than 2 debaters, a missing name or stance, a duplicate name,
 *   a `maxRounds` of 0 or less, or an `outputSchema` with `synthesizer: false`.
 */
export function debate<TOutputSchema extends ZodTypeAny = ZodTypeAny>(
  config: DebateConfig<TOutputSchema>,
): SequencerDefinition<any, any> {
  const {
    name,
    debaters,
    maxRounds = 2,
    instructions,
    model,
    uses,
    tools,
    context,
    judgeVisibility,
    synthesizerVisibility,
    debaterVisibility,
    anonymizeTranscript = true,
    shuffleForJudge = true,
    outputSchema,
    terminateWhen,
  } = config;

  if (!Array.isArray(debaters) || debaters.length < 2) {
    throw new Error(`[debate] debaters must contain at least 2 entries in "${name}"`);
  }
  const seen = new Set<string>();
  for (const entry of debaters) {
    if (!entry.name || typeof entry.name !== "string") {
      throw new Error(`[debate] every debater needs a non-empty name in "${name}"`);
    }
    if (!entry.stance || typeof entry.stance !== "string") {
      throw new Error(
        `[debate] debater "${entry.name}" needs a non-empty stance in "${name}"`,
      );
    }
    if (seen.has(entry.name)) {
      throw new Error(
        `[debate] duplicate debater name "${entry.name}" in "${name}"`,
      );
    }
    seen.add(entry.name);
  }
  if (maxRounds <= 0) {
    throw new Error(`[debate] maxRounds must be > 0 in "${name}"`);
  }
  if (maxRounds > 4) {
    // eslint-disable-next-line no-console
    console.warn(
      `[debate] maxRounds=${maxRounds} in "${name}" is unusually high; ` +
        `debates beyond ~3 rounds risk sycophantic convergence and rapid token growth.`,
    );
  }
  if (config.synthesizer === false && outputSchema !== undefined) {
    throw new Error(
      `[debate] cannot set outputSchema when synthesizer: false in "${name}"`,
    );
  }
  if ((config.moderator as unknown) === false) {
    throw new Error(
      `[debate] moderator cannot be set to false in "${name}" — use undefined to opt out`,
    );
  }
  if (config.judge === undefined && anonymizeTranscript === false && model !== undefined) {
    // eslint-disable-next-line no-console
    console.warn(
      `[debate] anonymizeTranscript: false in "${name}" — if the judge model ` +
        `matches a debater model, identity-driven self-bias may inflate the verdict.`,
    );
  }

  const collectionId = config.collectionId ?? name;
  const transcript = config.transcript ?? createDebateTranscript();
  const warnedAgents = new Set<string>();
  const stances = debaters.map((d) => d.stance);

  const initTranscript = createInitTranscript({
    name,
    transcript,
    collectionId,
  });

  const stampQuestion = handler({
    name: `${name}-stamp-question`,
    inputSchema: debateInputSchema,
    sequencerStateSchema: debateStateSchema,
    execute: async (input, ctx) => {
      await ctx.sequencer!.patchState({ question: input.question });
    },
  });

  // Debaters ignore this output and read question + round from the outer sequencer state.
  const incrementRound = handler({
    name: `${name}-increment-round`,
    inputSchema: z.any(),
    outputSchema: z.object({ round: z.number() }),
    sequencerStateSchema: debateStateSchema,
    execute: async (_input, ctx) => {
      const state = ctx.sequencer!.state;
      const next = state.round + 1;
      await ctx.sequencer!.patchState({ round: next });
      return { round: next };
    },
  });

  const judgeBlock =
    config.judge ??
    createJudge({
      name,
      transcript,
      stances,
      anonymizeTranscript,
      shuffleForJudge,
      ...(model !== undefined ? { model } : {}),
      ...(context !== undefined ? { context } : {}),
      ...(uses !== undefined ? { uses } : {}),
      ...(tools !== undefined ? { tools } : {}),
      ...(instructions !== undefined ? { instructions } : {}),
      ...(judgeVisibility !== undefined ? { itemVisibility: judgeVisibility } : {}),
    });

  /**
   * Live-progress hint emitted before each debater starts. Persisted, not
   * transient, so React clients with `includeTransient: false` receive it; the
   * renderer hides it once the matching `debate-turn` lands.
   */
  const makePendingTurnTap = (agentName: string, stance: string) =>
    handler({
      name: `${name}-pending-${agentName}`,
      inputSchema: z.any(),
      sequencerStateSchema: debateStateSchema,
      execute: (_input, ctx) => {
        const state = ctx.sequencer!.state;
        ctx.emit.data(
          "debate-turn-pending",
          { round: state.round, agentName, stance },
          { itemVisibility: { client: true, history: false } },
        );
      },
    });

  // Emitted before the synthesizer, so the closing card streams as soon as the judge is done.
  const emitVerdictTap = handler({
    name: `${name}-emit-verdict`,
    inputSchema: z.any(),
    execute: (input, ctx) => {
      const verdict = input as DebateVerdict;
      ctx.emit.data(
        "debate-verdict",
        {
          verdict: verdict.verdict,
          winner: verdict.winner,
          reasoning: verdict.reasoning,
        },
        { key: "verdict", itemVisibility: { client: true, history: false } },
      );
    },
  });

  const finalize = (
    pipeline: SequencerDefinition<DebateInput, unknown, typeof debateStateSchema>,
    judge: BlockDefinition<any, any>,
  ): SequencerDefinition<any, any> => {
    const withJudge = pipeline
      .step(judge)
      .tap(emitVerdictTap)
      .map((verdict, ctx): DebateRawOutput => {
        const { round, question, moderatorDecisions } = ctx.sequencer!.state;
        const transcript = ctx.resources.transcript as ResourceRef<DebateTranscriptState> | undefined;
        return {
          rounds: round,
          question,
          transcript: transcript?.state.entries ?? [],
          verdict,
          moderatorDecisions: moderatorDecisions ?? [],
        };
      });
    if (config.synthesizer === false) {
      return withJudge as SequencerDefinition<any, any>;
    }
    const synth =
      config.synthesizer ??
      createSynthesize({
        name,
        ...(outputSchema !== undefined ? { outputSchema } : {}),
        ...(context !== undefined ? { context } : {}),
        ...(uses !== undefined ? { uses } : {}),
        ...(tools !== undefined ? { tools } : {}),
        ...(instructions !== undefined ? { instructions } : {}),
        ...(model !== undefined ? { model } : {}),
        ...(synthesizerVisibility !== undefined
          ? { itemVisibility: synthesizerVisibility }
          : {}),
      });
    return withJudge.step(synth) as SequencerDefinition<any, any>;
  };

  const start = sequencer({
    name,
    inputSchema: debateInputSchema,
    stateSchema: debateStateSchema,
    container: { component: "debate" },
  })
    .tap(initTranscript)
    .tap(stampQuestion)
    .step(incrementRound);

  // No moderator: every debater, every round.
  if (config.moderator === undefined) {
    let pipeline = start;
    for (const entry of debaters) {
      const debaterBlock =
        entry.block ??
        createDebater({
          name,
          agentName: entry.name,
          stance: entry.stance,
          ...(entry.role !== undefined ? { role: entry.role } : {}),
          maxRounds,
          transcript,
          ...(model !== undefined ? { model } : {}),
          ...(context !== undefined ? { context } : {}),
          ...(uses !== undefined ? { uses } : {}),
          ...(tools !== undefined ? { tools } : {}),
          ...(instructions !== undefined ? { instructions } : {}),
          ...(debaterVisibility !== undefined
            ? { itemVisibility: debaterVisibility }
            : {}),
        });
      const recordTap = createRecordArgument({
        name,
        agentName: entry.name,
        stance: entry.stance,
        transcript,
        collectionId,
        warnedAgents,
      });
      pipeline = pipeline
        .tap(makePendingTurnTap(entry.name, entry.stance))
        .step(debaterBlock)
        .tap(recordTap);
    }

    pipeline = pipeline.loopBack(incrementRound.name, {
      when: (_out, ctx) => {
        const state = ctx.sequencer!.state;
        if (state.round >= maxRounds) return false;
        if (
          terminateWhen !== undefined &&
          terminateWhen(ctx)
        ) {
          return false;
        }
        return true;
      },
      maxIterations: Math.max(0, maxRounds - 1),
    });

    return finalize(pipeline, judgeBlock);
  }

  // With a moderator: one sub-sequencer per debater, dispatched by name.
  //
  // The sub-sequencer must not declare a `stateSchema`: with one, `recordTap`'s
  // `ctx.sequencer` would resolve to it instead of the outer debate sequencer,
  // where `round` and the task collection live.
  const speakerBlocks: Record<string, BlockDefinition<any, any>> = {};
  for (const entry of debaters) {
    const debaterBlock =
      entry.block ??
      createDebater({
        name,
        agentName: entry.name,
        stance: entry.stance,
        ...(entry.role !== undefined ? { role: entry.role } : {}),
        maxRounds,
        transcript,
        ...(model !== undefined ? { model } : {}),
        ...(context !== undefined ? { context } : {}),
        ...(uses !== undefined ? { uses } : {}),
        ...(tools !== undefined ? { tools } : {}),
        ...(instructions !== undefined ? { instructions } : {}),
        ...(debaterVisibility !== undefined
          ? { itemVisibility: debaterVisibility }
          : {}),
      });
    const recordTap = createRecordArgument({
      name,
      agentName: entry.name,
      stance: entry.stance,
      transcript,
      collectionId,
      warnedAgents,
    });
    const speakerStep = sequencer({
      name: `${name}-speaker-${entry.name}`,
      inputSchema: z.any(),
    })
      .tap(makePendingTurnTap(entry.name, entry.stance))
      .step(debaterBlock)
      .tap(recordTap);
    speakerBlocks[entry.name] = speakerStep as BlockDefinition<any, any>;
  }

  const stashModeratorDecision = handler({
    name: `${name}-stash-moderator`,
    inputSchema: z.any(),
    sequencerStateSchema: debateStateSchema,
    execute: async (input, ctx) => {
      const out = input as DebateModeratorOutput;
      const state = ctx.sequencer!.state;
      const decision = {
        round: state.round,
        nextSpeakers: out.nextSpeakers,
        briefing: out.briefing,
        newAngle: out.newAngle,
        done: out.done,
      };
      await ctx.sequencer!.patchState({
        // A restored checkpoint can explicitly carry null over the schema default.
        moderatorDecisions: [...(state.moderatorDecisions ?? []), decision],
      });

      // The renderer shows this as the opener of the round.
      ctx.emit.data("debate-decision", decision, {
        key: `decision-${state.round}`,
        itemVisibility: { client: true, history: false },
      });
    },
  });

  // Throws, listing the registered names, if the moderator returned an unknown debater.
  const dispatchByName = utility.keyedRouter({
    name: `${name}-dispatch-speaker`,
    blocks: speakerBlocks,
    select: (speakerName: string) => speakerName,
  });

  const pipeline = start
    .step(config.moderator)
    .tap(stashModeratorDecision)
    // Sequential, so later speakers see the entries earlier ones just recorded.
    .forEach(
      (decision: DebateModeratorOutput) => decision.nextSpeakers ?? debaters.map((d) => d.name),
      dispatchByName,
      { maxConcurrency: 1 },
    )
    .loopBack(incrementRound.name, {
      when: (_out, ctx) => {
        const state = ctx.sequencer!.state;
        if (state.round >= maxRounds) return false;
        if (state.moderatorDecisions?.at(-1)?.done) return false;
        if (
          terminateWhen !== undefined &&
          terminateWhen(ctx)
        ) {
          return false;
        }
        return true;
      },
      maxIterations: Math.max(0, maxRounds - 1),
    });

  return finalize(pipeline, judgeBlock);
}
