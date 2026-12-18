// FIX-2131; FIX-3300.
/**
 * The one way a worker's model asks the user: `askUser`, as one mixin a
 * worker turn composes. On a task turn its questions hold the task; with no
 * task it stops the turn for the user; the host, never the model, picks.
 *
 * Orchestration owns the tool and the rule for offering it (`createUserQuestionTool`).
 * This module answers the one thing orchestration can't: where the held row
 * lives. A task session works only the conversation that filed its task, so
 * the row is read on the board of the conversation the session was born for
 * (its readonly `filingSessionId`); orchestration finds the row there that
 * this turn's own request holds.
 */
import { onMessageBoard } from "../messages/message-board";
import { defineMixin } from "@flow-state-dev/core";
import { createUserQuestionTool } from "@flow-state-dev/orchestration/internal";
import { conversationLedgerResources, ledgerFromBirthState } from "./ledger";

// The board this session's task is on: server-set state (`./birth-state-board`).
const ask = createUserQuestionTool({ resolve: ledgerFromBirthState });

/**
 * `askUser`, on a turn only while it is offered, read before each model call.
 * One instance per turn: compose it once, beside the task tools.
 * `controlTools`, so a worker's `tools:` line doesn't fence it out.
 */
export const userWaits = defineMixin({
  name: "userWaits",
  resources: { ...conversationLedgerResources },
  presets: {
    tools: {
      controlTools: async (ctx) => {
        // A turn on a message board asks no one (FIX-3318).
        if (onMessageBoard(ctx)) return [];
        return (await ask.offered(ctx)) ? [ask.tool] : [];
      }
    },
    default: ["tools"]
  }
});
