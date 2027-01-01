/**
 * `@flow-state-dev/orchestration/internal` — what only FSD's own packages read.
 *
 * Not for apps. Published, so a sibling package's installed tarball resolves
 * it, but outside semver: a name here can change between minors, and the
 * packages that read it (workforce, harness-manager, patterns, our goals)
 * move with it under exact pins. A name an app, example, lab or docs page
 * imports belongs on a public entry instead; the export check's import census
 * holds that line.
 *
 * Node-only, like the root: several of these modules reach `node:` built-ins.
 *
 * @internal
 */

// Collection backings, behind `defineTaskCollection` / `getOrCreateTaskCollection`.
export { createResourceBackedTaskCollection, type ResourceBackedOptions } from "./tasks/collection/resource-backed";
export { createStateBackedTaskCollection, type StateBackedOptions } from "./tasks/collection/state-backed";
export { taskLedgerResources, hasFrozenLedgerAssignee } from "./tasks/collection/define-task-collection";
export { readCommittedTask } from "./tasks/collection/read-committed";
export { resolveTaskCapDefaults, RETRY_BUDGET_NOT_APPLICABLE } from "./tasks/collection/task-caps";
export { CASCADE_DUE_MS, DEFAULT_LEASE_DURATION_MS } from "./tasks/collection/internal";
// `TaskChangeKind` is public on `./tasks`.
export { type TaskChangeEvent, SERVER_ONLY_TASK_FIELDS } from "./tasks/collection/change-event";
export type { TaskClaimIdentity } from "./tasks/schema/task";
export type { TaskWorkerRegistry } from "./tasks/workers/types";
export { taskClaimTicketSchema } from "./tasks/claim-ticket";
export { requestSpendView } from "./tasks/spend";

// Filing, holds and steers: what a wrapped board (workforce's conversation
// board) re-runs before it writes.
export {
  assertDepsFileable,
  assertFilingCallerContext,
  assertFilingSettings,
  assertFollowUpHasRun,
  assertIdsFree,
  assertUniqueIds,
  loadFilingTasks,
  parentCancelledRefusal,
  type TaskFilingCallerContext,
} from "./tasks/collection/filing";
export { hasStarted } from "./tasks/collection/field-rules";
export { endsFiledWork } from "./tasks/collection/cascade";
export { answerOf, attemptOpen, boardHoldOf, hasOpenHold, isBoardHold, isOwnHold, isSuspensionHold, newBoardHold, nextHoldDue, openOwnHolds } from "./tasks/collection/holds";
export { MAX_QUESTION_PROMPT } from "./tasks/schema/hold";
export { hasSteer, MAX_STEERS } from "./tasks/schema/steer";
export {
  untakenSteers,
  steersTakenIn,
  steerWrite,
  steerFromLine,
  shownSteer,
  LINE_STEER_REFUSALS,
  type ShownSteer,
  type LineSteerRefusal,
} from "./tasks/steers";
export { keepsFilerOpen } from "./tasks/helpers/filed-work";
export { TASK_FOLLOW_UP_INDEX, TASK_PARENT_INDEX, TASK_PHASE_INDEX, TASK_RUN_SESSION_INDEX } from "./tasks/collection/define-task-collection";
export { decideTake, hasEnded, type TakeRule } from "./tasks/helpers/request-states";
export { tasksInSession } from "./tasks/helpers/session-rows";
export { readEveryTask } from "./tasks/helpers/every-task";
export { cancelAndResume, releaseUserStop } from "./tasks/helpers/user-stop";
// `askUser`, the one tool a worker asks the user with, and the rule for offering it (workforce's `userWaits`).
export { createUserQuestionTool } from "./skills/task-tools-mixin";
// The one-wait-per-turn rule `askUser` and workforce's `askSession` share, keyed by the running request.
export { releaseTurnWait, takeTurnWait } from "./task-board/turn-wait";
export { checkWaitable, toolCallOf, type WaitableOptions, type WaitableRefusal } from "./tasks/helpers/wait-on-task";

// A delegated row's ending: its delivery, its notice, and the pass a filer runs itself.
export { TASK_SETTLED_ENTRY, undeliverableRecord } from "./tasks/notice/delivery";
export {
  owedNotices,
  owesAnyNotice,
  clearNotice,
  noticeKey,
  withoutNoticeMarkers,
  NOTICE_DUE_MS,
  nextResendAt,
  noticeDueAt,
  resendNowPatch,
} from "./tasks/notice/task-notice";
// The `orchestration.taskSettled` point and its value: framework packages
// declare and fill it; an app fills it through a kit's hooks slot, by its key.
export { takeOwedNotice } from "./tasks/notice/task-settled-entry";
// The ending's points and their value, and the two a ledger carries (FIX-3143).
export {
  midwayQuestionAskedHook,
  taskSettledHook,
  taskSettledValue,
  taskUndeliverableHook,
  type TaskSettledValue
} from "./tasks/notice/points";
export { payBoardDebts, settlePassWake, type BoardDebts, type PayBoardDebtsOptions } from "./tasks/notice/pass";

// The lease-renewal async-context seam (Node-only: `node:async_hooks`).
export {
  withLeaseRenewalScope,
  stampLeaseRenewal,
  currentLeaseRenewal,
} from "./tasks/lease-renewal-scope";
export { RENEWAL_DIVISOR } from "./tasks/lease-renewal";

// The task board's own blocks and markers.
export { taskBoardStateSchema } from "./task-board/schemas";
export { packWorkerInput } from "./task-board/blocks/worker-step";
export { TASK_BOARD_META_DATA_TYPE } from "@flow-state-dev/contracts/items/task-attribution";
export { GOAL_SEEK_LOOP_TERMINATION_DATA_TYPE } from "./task-board/goal-seek-loop";
export { assertDispatchEntrySupported } from "./task-board/dispatch-assignee";
export { afterTaskCheck, parkedOn, STEER_TURN_DUE_MS } from "./task-board/task-request";
export { TASK_SESSION_TASK_KEY } from "./task-board/task-turn";

// The task tools' and skills' pieces a worker flow composes itself.
export { taskToolsForTurn, readTaskView, readable, READ_OUTPUT_LIMIT } from "./skills/task-tools-mixin";
export { PROGRESS_NOTE_MS, STATUS_NOTE_LIMIT, progressNoteOf, throttledNotes, toolCallDetail, type ProgressNotes } from "./skills/progress-note";
export { taskToolViews } from "./skills/views/task-list-view";
export { taskToolSuffix } from "./skills/task-tool-suffix";
export {
  createSteerContext,
  renderSteers,
  runningTaskOf,
  showTakenSteers,
  takeRunningSteers,
  STEERED_WHILE_RUNNING,
  type RunningTask,
  type SteerContextOptions,
} from "./skills/steer-context";
export { pushActiveSkill, type ActiveSkillEntry } from "./skills/active-skill-state";
export { formatAllowedToolsIntentNote } from "./skills/render-skill-body";
// The skills listing itself, so workforce's default layer can print its line only beside it.
export { buildLoadCatalogContext } from "./skills/load-tool";
// Where a skill's manifest sits in its collection, and the run's own partition of it, so workforce reads a
// held copy's seed time before refreshing it.
export { skillManifestKey } from "./skills/collection";
export { resolveSkillsCollection } from "./skills/partition";

// The frontmatter dialect `SKILL.md` and workforce's `WORKER.md` share.
export { splitFrontmatter, parseFrontmatterYaml, parseInlineMapping } from "./shared/frontmatter";
// The board's own list code, for a view another package serves
// over a board it reads (the coding board).
export { taskListEntriesOfBoard } from "./skills/task-tools-mixin";
export { listedTaskSchema } from "./skills/task-listing";
// One skill from its folder's files, for a kit slot reader handed them one at a time (workforce's skills slot).
export { SKILL_MD, skillFromFiles } from "./skills/read-directory";
