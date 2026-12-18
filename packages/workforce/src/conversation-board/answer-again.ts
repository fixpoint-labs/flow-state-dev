// FIX-2159; FIX-3302 D2.
/**
 * The step that answers again after a worker's turn: a flow may pass a source
 * (`planned(turn, answerAgain)`), a block whose `{ message }` the worker
 * answers again about in the same request: the agent flow's `answerAgain`,
 * which hears the tasks that finished while the worker answered. After each
 * answer the step asks its source again, and answers while it asks
 * something, at most {@link MAX_ANSWERS_AGAIN} times in a request. After the
 * last, the source doesn't run.
 *
 * A worker's own steps are tasks for `"self"` on its board, run by the
 * board's dispatcher like any task (`./board`): their ending wakes the turn
 * that answers with them, and that cap holds there too, counted on the
 * session ({@link SELF_WAKES_STATE}).
 */
import { handler, sequencer } from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";

/** The running request's answer-again loop. */
const answerAgainStateSchema = z.object({
  answersAgain: z.number().optional(),
  answerRoundMessages: z.array(z.string()).optional()
});

// FIX-2159.
/**
 * The most times a worker answers again in a row: in one request, each
 * answer a source asked for; and across a session, each turn its own steps'
 * endings woke that files more for itself. So a source that always has a
 * message, or a worker that always files another step, can't loop a turn
 * forever. Apart from core's `maxSteps`, which counts model calls in one
 * answer, and the board's pass rounds, which count drains.
 */
export const MAX_ANSWERS_AGAIN = 3;

/**
 * Session state: how many turns in a row its own steps' endings woke, each
 * of which filed more for itself. The wake counts it, a filing for
 * `"self"` on a turn no step woke clears it, and a filing past
 * {@link MAX_ANSWERS_AGAIN} is refused.
 */
export const SELF_WAKES_STATE = "selfStepWakes";

/** The session state a worker's own steps keep. */
export const selfWakesSessionState = z.object({ [SELF_WAKES_STATE]: z.number().optional() });

/** A flow's answer-again step: wrap a turn so it answers again while its source asks. */
export interface AnswerAgain {
  /**
   * The turn, with its answer-again step: `{ message }` in, the answer out.
   * Wrapping the same turn twice (with the same source) returns the same
   * block. With no source, the turn as it is.
   */
  planned(turn: BlockDefinition<any, any>, answerAgain?: BlockDefinition<any, any>): BlockDefinition<any, any>;
}

/** Build one flow's answer-again step. */
export function defineAnswerAgain(): AnswerAgain {
  const byTurn = new WeakMap<object, Map<object, BlockDefinition<any, any>>>();

  /** Keep what the source asked the worker to answer about, when it asked anything. */
  const keepMessage = handler({
    name: "answer-again-keep-message",
    requestStateSchema: answerAgainStateSchema,
    inputSchema: z.unknown(),
    execute: async (value, ctx) => {
      const message = (value as { message?: unknown } | null | undefined)?.message;
      if (typeof message !== "string" || message.trim() === "") return;
      const kept = ctx.request.state.answerRoundMessages ?? [];
      await ctx.request.patchState({ answerRoundMessages: [...kept, message] });
    }
  });

  const startRounds = handler({
    name: "answer-again-start",
    requestStateSchema: answerAgainStateSchema,
    inputSchema: z.unknown(),
    execute: async (_input, ctx) => {
      await ctx.request.patchState({ answersAgain: 0, answerRoundMessages: [] });
    }
  });

  const roundSchema = z.object({ answer: z.unknown(), again: z.boolean().optional() });
  const roundEndSchema = z.object({ answer: z.unknown(), again: z.boolean(), message: z.string().optional() });

  /** The round's source has run: when it asked something, count the answer, and brief it. */
  const briefRound = handler({
    name: "answer-again-brief",
    requestStateSchema: answerAgainStateSchema,
    inputSchema: roundSchema,
    outputSchema: roundEndSchema,
    execute: async (value, ctx): Promise<z.infer<typeof roundEndSchema>> => {
      const state = ctx.request.state;
      const messages = state.answerRoundMessages ?? [];
      if (messages.length === 0) return { answer: value.answer, again: false };
      // Consumed, so the next round does not ask these again.
      await ctx.request.patchState({ answersAgain: (state.answersAgain ?? 0) + 1, answerRoundMessages: [] });
      return { answer: value.answer, again: true, message: messages.join("\n\n") };
    }
  });

  /** The round's answer, and whether to look again. At the cap, no: a further round would run the source. */
  const answeredAgain = handler({
    name: "answer-again-answered",
    requestStateSchema: answerAgainStateSchema,
    inputSchema: z.unknown(),
    outputSchema: roundEndSchema,
    execute: (answer, ctx): z.infer<typeof roundEndSchema> => ({ answer, again: (ctx.request.state.answersAgain ?? 0) < MAX_ANSWERS_AGAIN })
  });

  /** The request's answer: the last one the worker gave. */
  const lastAnswer = handler({
    name: "answer-again-last",
    inputSchema: roundSchema,
    outputSchema: z.unknown(),
    execute: (value) => value.answer
  });

  const planned = (turn: BlockDefinition<any, any>, answerAgain?: BlockDefinition<any, any>): BlockDefinition<any, any> => {
    if (answerAgain === undefined) return turn;
    const known = byTurn.get(turn)?.get(answerAgain);
    if (known !== undefined) return known;
    // Handed the worker's last answer.
    const source = sequencer({ name: `${turn.name}-answer-again-source`, inputSchema: z.unknown() })
      .step(answerAgain)
      .tap(keepMessage);
    const answering = sequencer({ name: `${turn.name}-answer-again-turn`, inputSchema: z.object({ message: z.string() }) })
      .step(turn)
      .step(answeredAgain);
    // One round: the source, then one answer about what it asked.
    const round = sequencer({ name: `${turn.name}-answer-again-round`, inputSchema: roundSchema })
      .tap((value: { answer?: unknown }) => value.answer, source)
      .step(briefRound)
      .stepIf((value: { again: boolean }) => value.again, (value: { message?: string }) => ({ message: value.message ?? "" }), answering);
    // Another round while the last one answered under the cap. At the cap `again` is false, so the source doesn't run.
    const again = sequencer({ name: `${turn.name}-answer-again`, inputSchema: roundSchema })
      .doWhile((value: { again?: boolean }) => value.again === true, round)
      .step(lastAnswer);
    const block = sequencer({ name: `${turn.name}-answers-again`, inputSchema: z.object({ message: z.string() }) })
      .step(turn)
      .tap(startRounds)
      .step((answer: unknown) => ({ answer }), again);
    const forTurn = byTurn.get(turn) ?? new Map<object, BlockDefinition<any, any>>();
    forTurn.set(answerAgain, block);
    byTurn.set(turn, forTurn);
    return block;
  };

  return { planned };
}
