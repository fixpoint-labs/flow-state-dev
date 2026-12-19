// FIX-2131.
/**
 * The two ways a worker's model waits on the user: `holdTaskForUser`,
 * which holds its task on a question, and `suspendForUser`, which stops the turn
 * for the user's approval, review or (on a turn with no task) input, as
 * one mixin a worker turn composes.
 *
 * Orchestration owns the tools and the rules for offering them
 * (`createHoldTaskForUser`, `createSuspendForUserTool`): `holdTaskForUser` on a task turn
 * holding a running row, `suspendForUser` on a host that can stop a request for
 * the user. This module answers the one thing orchestration can't: where the
 * held row lives. A task session works only the conversation that filed its
 * task, so the row is read on the board of the conversation the session was
 * born for (its readonly `filingSessionId`); orchestration finds the
 * row there that this turn's own request holds.
 */
import { onMessageBoard } from "../messages/message-board";
import { defineMixin } from "@flow-state-dev/core";
import { createHoldTaskForUser, createSuspendForUserTool } from "@flow-state-dev/orchestration";
import { conversationLedgerResources, ledgerFromBirthState } from "./ledger";

// The board this session's task is on: server-set state (`./birth-state-board`).
const ask = createHoldTaskForUser({ resolve: ledgerFromBirthState });
const wait = createSuspendForUserTool({ resolve: ledgerFromBirthState });

/**
 * `holdTaskForUser` and `suspendForUser`, each on a turn only while it is offered,
 * read before each model call. One instance per turn: compose it once, beside
 * the task tools. `controlTools`, so a worker's `tools:` line doesn't fence
 * them out.
 */
export const userWaits = defineMixin({
  name: "userWaits",
  resources: { ...conversationLedgerResources },
  presets: {
    tools: {
      controlTools: async (ctx) => {
        // A turn on a message board asks no one (FIX-3318).
        if (onMessageBoard(ctx)) return [];
        const [asks, waits] = await Promise.all([ask.offered(ctx), wait.offered(ctx)]);
        return [...(asks ? [ask.tool] : []), ...(waits ? [wait.tool] : [])];
      }
    },
    default: ["tools"]
  }
});
