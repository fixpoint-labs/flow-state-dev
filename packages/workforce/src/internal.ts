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
export { filingSessionIdOf } from "./conversation-board/filing-session";
export { readRosterEntries, rosterResources } from "./workers/roster-view";
// FIX-2878: whether a stored task's input was written by the filing check for a flow's current
// declaration, so a reader trusts a filer-written field only on such a task.
export { stampMatches } from "./task-input/filing-check";
// FIX-3045: the one screenshot command shape, which harness-manager's `ScreenshotCommand` and kit config read.
export { screenshotCommandSchema } from "./projects/collections";
// FIX-2879 D3: the user's conversation a session's work traces to, which the harness kit's
// filler reads the conversation's current pick from, and the field naming a task session's flow.
export { conversationOf, type ConversationTrace } from "./conversation-board/root-conversation";
export { serverFieldOf } from "./conversation-board/held-task";
export { TASK_FLOW_STATE_KEY } from "./workers/keys";
// Three read tools over any read: teammates' Plugin Builder reads the code Teammates runs on through them.
export { sourceReadTools, type SourceRead, type SourceReadWording } from "./projects/project-source";
