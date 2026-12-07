// FIX-1945 S3, D2.
/**
 * The mark on a turn a user's own message started: only
 * a marked turn is offered the rule tools, and a rule tool refuses on any
 * other.
 *
 * An allowlist, set on each worker flow's door (`respond`) by Workforce's
 * `requestStarted` fill ({@link markUserTurnFill}). Every
 * other entry point (a task turn, a coordinator's post to a delegate, a
 * delegate's answer reaching a coordinator, a task-ended notice, a
 * workstream's open) never sets it, so an entry point added later is safe by
 * default. Kept in request state, which only the server writes and a resumed
 * request keeps.
 */
import { handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { messageTurnStateSchema, newChainId, sessionUserLinesOf, startTurnAtHop, turnStarted, USER_LINES_STATE } from "../messages/hop";
import { isWorkerDoor } from "../worker-door";
import { FILING_SESSION_STATE_KEY, TASK_ID_STATE_KEY } from "../workers/keys";
import { USER_TURN_STATE } from "./user-turn-read";

/** The request state the mark is kept in. */
export const userTurnStateSchema = z.object({ [USER_TURN_STATE]: z.boolean().optional() }).merge(messageTurnStateSchema);

// FIX-1989 D2; FIX-2106; FIX-2238.
/**
 * Mark this request as a user's turn. Skips a task session and a
 * conversation's delegate session: that message is task input. A user's
 * turn also starts the worker-message hop count again, at 0 in a new chain,
 * and counts one more user's line on the session.
 *
 * Once the task and every follow-up in its session have ended, a user's line
 * there is still no user's turn (no rule tools), but it is one a user typed:
 * it starts a fresh budget all the same.
 */
export async function markUserTurn(ctx: BlockContext): Promise<void> {
  const { state } = ctx.session;
  const taskId = state[TASK_ID_STATE_KEY];
  let mark: Record<string, unknown> = { [USER_TURN_STATE]: true };
  if (typeof taskId === "string") {
    // The same read that sends the line to the task as a steer while it is open.
    // Loaded here, not at the top: its module graph reaches back to this one.
    const { sessionTaskChainEnded } = await import("../conversation-board/steer");
    if (!(await sessionTaskChainEnded(ctx))) return;
    mark = {};
  } else if (typeof state[FILING_SESSION_STATE_KEY] === "string") {
    return;
  }
  await startTurnAtHop(ctx, 0, newChainId(), mark, (current) => ({
    [USER_LINES_STATE]: sessionUserLinesOf(current) + 1
  }));
}

/**
 * {@link markUserTurn} on every worker flow's door: Workforce's
 * `requestStarted` fill, which the kit puts on every flow that spreads
 * `installation.session()`. It marks a request whose action is the flow's
 * door under the worker-door contract (`respond`, taking a user's message:
 * the test hire checks), so no door can be missed and no internal entry is
 * marked. A request that resumes keeps the mark it was given and is not
 * counted again.
 */
export const markUserTurnFill = handler({
  name: "workforce-mark-user-turn",
  inputSchema: z.object({ actionName: z.string() }).passthrough(),
  outputSchema: z.object({}),
  requestStateSchema: userTurnStateSchema,
  execute: async ({ actionName }, ctx) => {
    const actions = (ctx as { readonly flow?: { readonly actions?: Readonly<Record<string, unknown>> } }).flow?.actions ?? {};
    if (!isWorkerDoor(actionName, actions)) return {};
    // Started at its hop already: this request was marked before it resumed.
    if (turnStarted(ctx)) return {};
    await markUserTurn(ctx);
    return {};
  }
});
