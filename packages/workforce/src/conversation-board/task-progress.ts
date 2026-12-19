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
import { defineMixin, handler } from "@flow-state-dev/core";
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
 */
export const taskProgress = defineMixin({
  name: "taskProgress",
  resources: { ...conversationLedgerResources },
  presets: {
    tools: { controlTools: async (ctx) => ((await progress.offered(ctx)) ? [progress.tool] : []) },
    default: ["tools"]
  }
});

/**
 * A task turn's activity on its row's `statusNote`, so the task's card says
 * what the turn is doing whether or not the model reports progress
 * (orchestration's `notesActivity`). A `.tap` step before the turn answers;
 * a turn holding no running task notes nothing.
 */
export const taskActivityNotes = handler({
  name: "task-activity-notes",
  resources: { ...conversationLedgerResources },
  execute: async (_input: unknown, ctx) => {
    await progress.notesActivity(ctx);
  }
});
