/**
 * `@flow-state-dev/workforce/browser` — the names a browser component needs
 * from this package, and nothing that runs a worker.
 *
 * The package root is not safe to bundle for a browser: the conversation
 * board reaches the orchestration task board, which imports `node:async_hooks`. A
 * bundler that drops unused re-exports hides that until a client component
 * asks for one name that sits beside the runtime, and then the page fails to
 * compile. Import from here in a client component instead.
 *
 * `test/browser-subpath-safe.test.ts` walks this entry's import graph, through
 * the workspace packages it reaches, and fails on any Node built-in.
 *
 * `parseWorkstreamEntry` comes from the entry's leaf module: a browser read of
 * a project's entries parses them with the same schema `readProject` does.
 *
 * The coordinator's names come from its leaf keys module: an app tells a
 * coordinator's conversation, its routing records and its own turn apart by them.
 */

export {
  createWorkforceClient,
  type EditWorkerInput,
  type HireWorkerInput,
  type RosterEntry,
  type WorkforceClient,
  type WorkforceClientSource,
  type WorkforceSendOptions
} from "./workers/client";
export { rosterView } from "./workers/roster-view-ref";
export { workerUsageView } from "./workers/worker-usage-ref";
export type { RosterView } from "./workers/roster-view";
export { workerInstructionsView } from "./workers/worker-instructions-view-ref";
export type { WorkerInstructionsView } from "./workers/worker-instructions-view";
export type { WorkerInstructions } from "./workers/worker-instructions";
export { sessionTurnsViewRef, workerSessionsViewRef } from "./workers/session-views-ref";
export type { ListedTurn, SessionTurnsView, ListedWorkerSession, WorkerSessionsView } from "./workers/session-views";
export { workerMessagesViewRef } from "./messages/worker-messages-view-ref";
export type { WorkerMessagesView } from "./messages/worker-messages-view";
export { inboxViewRef } from "./workers/inbox-view-ref";
export type { InboxSuspensionDetail, InboxBoardTask, InboxView, InboxViewValue } from "./workers/inbox-view";
export { conversationBoardViewRef } from "./workers/conversation-board-view-ref";
export type { ConversationBoardView } from "./workers/conversation-board-view";
export { boardTaskOf } from "./conversation-board/board-task";
export type { BoardTask } from "./conversation-board/board-task";
export { TURN_ACTIONS } from "./workers/turn-actions";
export { delegatesViewRef } from "./delegates/delegates-view-ref";
export type { DelegatesView } from "./delegates/worker-delegates";
/**
 * The history summary resource every worker's answer declares (core's, at its default name): what a
 * screen reads with `useResource(historySummaryResource, { sessionId })` to draw the "earlier turns
 * summarized" divider beside the turns view's `historyStart`. From core's browser-safe `types` entry.
 */
export { historySummaryResource } from "@flow-state-dev/core/types";
export {
  deriveWorkerSessionId,
  isDerivedWorkerSessionId,
  type WorkerSessionCriteria
} from "./workers/derive-session-id";
export {
  FILING_SESSION_STATE_KEY,
  PROJECT_STATE_KEY,
  ROSTER_FLOW,
  SET_SESSION_FIELDS_ACTION,
  SET_WORK_PROJECT_ACTION,
  TASK_ID_STATE_KEY,
  WORK_PROJECT_STATE_KEY,
  WORKER_ID_STATE_KEY,
  WORKSTREAM_STATE_KEY
} from "./workers/keys";
export type { SetWorkProjectOutput } from "./projects/work-project";
export { sessionIdOfFiling } from "./conversation-board/filing-session";
export {
  parseProjectRef,
  parseWorkstreamRef,
  PRIVATE_WORKSTREAMS_RESOURCE,
  projectRef,
  workstreamRef,
  WORKSTREAMS_PATTERN,
  WORKSTREAMS_RESOURCE,
  workstreamsAccessor,
  workstreamStorageKey,
  type ProjectAddressRef,
  type WorkstreamAddress
} from "./projects/workstream-ref";
export {
  DONE_STATUS,
  projectProgress,
  STALE_AFTER_MS,
  type ProgressEntry,
  type ProjectProgress
} from "./projects/project-progress";
export {
  parseWorkstreamEntry,
  type ParsedWorkstreamEntry,
  type WorkstreamEntry
} from "./projects/workstream-entry";
export { COORDINATOR_JUDGMENT, COORDINATOR_FLOW, COORDINATOR_ROUTE } from "./coordinator/coordinator-keys";
/** The Error Reporter's flow: an app finds the worker a user tells about a problem by it. */
export { ERROR_REPORTER_FLOW } from "./error-reporter/keys";
export { SEND_MESSAGE_TOOL, RECEIVED_MESSAGE_DATA_TYPE, SENT_MESSAGE_DATA_TYPE, FILED_TASK_DATA_TYPE, TASK_RESULT_DATA_TYPE } from "./messages/keys";
export type {
  FiledTaskValue,
  ReceivedMessageValue,
  SentMessageTarget,
  SentMessageValue,
  SentMessageWait,
  TaskResultValue
} from "./messages/line-values";
export { sentTargetLabel } from "./messages/sent-target";
export { SCHEDULES_PATTERN } from "./schedules/keys";
export { LIST_ROUTINES_ACTION, ROUTINE_VERBS } from "./routines/keys";
export { routinesView } from "./routines/routines-view-ref";
export { workstreamReportView } from "./projects/workstream-report-view-ref";
export { checkRepositoryView } from "./projects/check-repository-view-ref";
export { projectSetupView } from "./projects/project-setup-view-ref";
export type { ProjectSetup, ProjectSetupView } from "./projects/project-coordinator";
export { CONNECTOR_KEYS_PATH, PROJECTS_FLOW, PROJECTS_PATTERN } from "./projects/project-keys";
export type { ConnectorKeyStatus } from "./projects/mcp-credentials";
// FIX-2775: the collections an app reads whole, typed by their client data.
export { privateProjectsResource, projectResourceStateSchema, projectsResource } from "./projects/collections";
export { workerInventoryResource, workerInventoryResourceStateSchema } from "./inventory/collections";
export { workerMessagesResource } from "./messages/message-log";
export {
  listedRoutineSchema,
  routineFollowSchema,
  routineMakerSchema,
  routinesOfView,
  viewedRoutineSchema,
  type ListedRoutine,
  type RoutineFollow,
  type RoutineMaker,
  type ViewedRoutine
} from "./routines/listed-routine";
// FIX-2901: a waiting task's pull-request check line, worded once.
export { PULL_REQUEST_CHECK_TICK_MS, followsOfTask, pullRequestCheck, type PullRequestCheck, type PullRequestCheckStatus } from "./routines/pull-request-check";
export {
  isOpenMessage,
  WORKER_MESSAGES_PATTERN,
  WORKER_MESSAGES_RESOURCE,
  workerMessageResourceStateSchema,
  type WorkerMessageResourceState
} from "./messages/log-row";
export { MAX_RULES, MAX_RULE_CHARS, type StandingRule } from "./standing-rules/rules-list";
export { RULE_TOOLS, STANDING_RULES_ACTION, STANDING_RULES_LINE } from "./standing-rules/keys";
export type { StandingRulesActionInput, StandingRulesActionOutput } from "./standing-rules/rules-action";
// A delegate's answer, as its message item marks it (FIX-2378): tell it from the conversation's own words.
// And a completed task's answer, read off its output by the rule the server lands it by.
export {
  answerTextOf,
  delegateAnswerMetadata,
  delegateAnswerOf,
  type DelegateAnswer
} from "./conversation-board/delegate-answer";
// A task's brief, as its session's `user` line marks it: what the session was handed, not the user's words.
export { taskBriefMetadata, taskBriefOf, type TaskBrief } from "./conversation-board/task-brief";
export { steerLineMetadata, steerLineOf, type SteerLine, type SteerLineSender } from "@flow-state-dev/orchestration/steer-line";
