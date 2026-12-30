// FIX-2081 D3.
/**
 * `reportProgress` on a worker's task turn: the worker's one
 * task tool, as one mixin a worker turn composes beside the question park.
 *
 * Orchestration owns the tool and the rule for offering it
 * (`createReportProgress`): a task turn holding a running row. This module
 * answers the one thing orchestration can't: where the held row lives. A
 * dispatched task, a worker's own step among them, is on the board of the
 * conversation the task session was born for, its readonly
 * `filingSessionId`: server-set state, never input.
 */
import { defineMixin } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { createReportProgress } from "@flow-state-dev/orchestration";
import { conversationLedgerResources, ledgerFromBirthState } from "./ledger";

const progress = createReportProgress({
  // The board this session's task is on (`./birth-state-board`).
  resolve: (ctx: BlockContext) => ledgerFromBirthState(ctx)
});

/**
 * `reportProgress`, on a turn only while it is offered, read before each
 * model call. One instance per turn: compose it once, beside the task tools.
 * `controlTools`, so a worker's `tools:` line doesn't fence it out.
 *
 * The same read starts the turn's activity notes (`notesActivity`), so the
 * task's card says what the turn is doing whether or not the model reports
 * progress. Before each model call rather than once as the turn starts: a turn
 * that suspends stops hearing, and the call after it resumes starts again.
 */
export const taskProgress = defineMixin({
  name: "taskProgress",
  resources: { ...conversationLedgerResources },
  presets: {
    tools: {
      controlTools: async (ctx) => {
        if (!(await progress.offered(ctx))) return [];
        await progress.notesActivity(ctx);
        return [progress.tool];
      }
    },
    default: ["tools"]
  }
});

