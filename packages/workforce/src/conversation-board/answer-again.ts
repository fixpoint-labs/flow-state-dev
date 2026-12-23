// FIX-2159; FIX-3302 D2.
/**
 * The step that answers again after a worker's turn: a flow passes a source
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
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";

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

/** The running request's answer-again loop: the answers given again, and what the source last asked (`null`: nothing). */
const answerAgainStateSchema = z.object({
  answersAgain: z.number().optional(),
  asked: z.string().nullable().optional()
});

/** The loop's state, read from a sequencer's condition or connector. */
const loopOf = (ctx: BlockContext) => ctx.request.state as z.infer<typeof answerAgainStateSchema>;

/** A new loop: nothing answered again yet, nothing asked. */
const startRounds = handler({
  name: "answer-again-start",
  requestStateSchema: answerAgainStateSchema,
  inputSchema: z.unknown(),
  execute: async (_input, ctx) => {
    await ctx.request.patchState({ answersAgain: 0, asked: null });
  }
});

/** Keep what the source asked, counting the answer it asks for; or that it asked nothing. */
const keepMessage = handler({
  name: "answer-again-keep-message",
  requestStateSchema: answerAgainStateSchema,
  inputSchema: z.unknown(),
  execute: async (value, ctx) => {
    const message = (value as { message?: unknown } | null | undefined)?.message;
    const asked = typeof message === "string" && message.trim() !== "";
    await ctx.request.patchState(asked ? { asked: message, answersAgain: (ctx.request.state.answersAgain ?? 0) + 1 } : { asked: null });
  }
});

/**
 * The turn, with its answer-again step: `{ message }` in, the last answer
 * out. Each round hands the source the worker's last answer, and answers
 * again when it asked something. Another round while the last one answered
 * under the cap: at the cap the source doesn't run.
 */
export function answersAgain(turn: BlockDefinition<any, any>, answerAgain: BlockDefinition<any, any>): BlockDefinition<any, any> {
  const source = sequencer({ name: `${turn.name}-answer-again-source`, inputSchema: z.unknown() }).step(answerAgain).tap(keepMessage);
  const round = sequencer({ name: `${turn.name}-answer-again-round`, inputSchema: z.unknown() })
    .tap(source)
    .stepIf((_answer, ctx) => typeof loopOf(ctx).asked === "string", (_answer, ctx) => ({ message: loopOf(ctx).asked as string }), turn);
  return sequencer({ name: `${turn.name}-answers-again`, inputSchema: z.object({ message: z.string() }) })
    .step(turn)
    .tap(startRounds)
    .doWhile((_answer, ctx) => typeof loopOf(ctx).asked === "string" && (loopOf(ctx).answersAgain ?? 0) < MAX_ANSWERS_AGAIN, round);
}
