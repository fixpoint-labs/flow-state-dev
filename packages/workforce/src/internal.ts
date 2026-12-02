// FIX-2535.
/**
 * Workforce's internal subpath: names other FSD packages, goals and scripts
 * share with workforce, not an adopter's surface.
 */
export * from "./routines/internal";
export * from "./subscriptions/internal";
export * from "./service-flows/internal";
// FIX-2725 D2: what a view on another kit's flow reads a conversation's board
// and the roster through: one conversation's board read across the user's
// sessions, and the worker collections.
export { CONVERSATION_LEDGER_ID, boardTasksIn, conversationLedgerAt, conversationLedgerResources } from "./conversation-board/ledger";
// FIX-3022: a coding step claimed from a plan is reviewed too, so the review's landing check reads the plan's board.
export { PLAN_LEDGER_ID, planLedgerAt, planLedgerResources } from "./conversation-board/plan";
export { filingSessionIdOf } from "./conversation-board/filing-session";
export { readRosterEntries, rosterResources } from "./workers/roster-view";
// FIX-2878: whether a stored task's input was written by the filing check for a flow's current
// declaration, so a reader trusts a filer-written field only on such a task.
export { stampMatches } from "./task-input/filing-check";
// FIX-3045: the one screenshot command shape, which harness-manager's `ScreenshotCommand` and kit config read.
export { screenshotCommandSchema } from "./projects/collections";
