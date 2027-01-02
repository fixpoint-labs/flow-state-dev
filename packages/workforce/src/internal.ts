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
// FIX-3543: the stamp itself, so a flow can tell a row it filled under an earlier declaration from one it never filled.
export { filledForOf, stampMatches } from "./task-input/filing-check";
// FIX-3482: the links a user typed on a task, and what they typed this turn, for the GitHub package's replies and reviewers' tool.
export { operatorLinked, parseCommentLink, prKey, type CommentLink } from "./conversation-board/operator-links";
export { typedMessageOf } from "./standing-rules/user-turn-read";
export { MAX_JUDGED_MESSAGE, ownWordQuestions, quotedMessage, whyNotTheirWord } from "./standing-rules/own-word";
// The one digest derived ids use, for a kit that derives a session id of its own.
export { sha256Hex } from "./sha256-hex";
// FIX-3536: a hired worker's task filed for something that outlives the filing, such as a work item,
// and a message to a worker from a flow that runs none.
export { fileForOwner, ownersAnswerSchema, type ForOwner } from "./conversation-board/task-for-owner";
// FIX-3538: what the app itself has to say to a session that follows something.
export { messageWorkerAsService, sendServiceMessage } from "./messages/send-message";
export { newMessageId, workerMessagesResources } from "./messages/message-log";
