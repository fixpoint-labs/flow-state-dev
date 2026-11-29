// FIX-2086.
/**
 * `@flow-state-dev/harness-manager` — a task-board row becomes a supervised
 * coding run.
 *
 * One dispatched worker on a board:
 *
 *   open the run row → build the prompt & take the checkout → run the harness
 *   → read the verdict → settle or fail
 *
 * The **harness is a slot**, not a dependency. This package imports no coding
 * agent and reads no vendor field: the host hands it a factory, the manager
 * calls that factory once with the four feeds the harness contract declares
 * (`@flow-state-dev/core`), and a Codex run and a Claude Code run settle
 * identically because the verdict is read off the neutral handle.
 *
 * ## The export surface has two halves, and the difference matters
 *
 * **Supported host API** — what you need to stand a manager up, and what this
 * package versions:
 *
 * - {@link harnessManager} and its options, including the `harness` slot.
 * - `goalJudge`, a ready-made `judge`: an evaluation model reads a run's
 *   answer and commits against its task's goal.
 * - `harnessSessionDoor`, the door a coding flow declares for a line typed
 *   in a run's session: a steer while its task is open, talk once it has
 *   finished. `harnessTalkTurn` is its talk half, which a coder also runs for
 *   a message about a finished task.
 * - `harnessSessionFlow`, a coding harness as one long-lived session a
 *   person talks to: the host says where sessions work and which harness
 *   runs. `harnessStub`, a scripted harness for the slot, for checks that run
 *   no model.
 * - `upgradeKeptTurns`, the upgrade's one-off step that writes a line the
 *   coding door kept before lines became steers onto its task as a steer.
 * - `runOwnerClaimOrder`, for a board kept per organization: a run belongs to
 *   the member who started it, and another member's drain leaves it alone.
 * - `followUpChainClaimOrder`, for any other board a manager drains: a task
 *   waits, unclaimed, while another task of its follow-up chain runs.
 * - `ModeSpec` (a mode: its name, instructions and done check) and the run-context types its hooks are handed: the
 *   shared base, plus the prompt side and the completion side.
 * - The construction-time guards a host should run at
 *   its own door (`assertDistinctRepository`, `assertBaseRefExists`,
 *   `assertCheckoutRootUsable`, `assertPositiveInt`).
 * - `harnessDrainBudgetMs` and `resolveOwnership`, because a host sizing its
 *   own shutdown needs the same numbers the manager enforces.
 * - The run record collection, so a host can build a status surface. A run's
 *   question holds its task on the board, so a host reads questions there.
 * - `harnessReadiness`, which harnesses can run on this machine, read once
 *   at start and again on request, with its user-scope view, its action, its coordinator context
 *   capability and its formatter.
 * - `harnessUsageFlow`, the flow a host registers to serve how much of each
 *   harness's subscription a person has used: its view and its Re-check, and
 *   the collection behind them.
 * - `harnessRunChangesView`, the session view of what a run's commits changed:
 *   each file and its lines, or one file's patch. A run review's data carries
 *   the same files; `harnessSessionFlow` declares the same view per turn.
 *
 * **Checkout internals are NOT here.** They live behind
 * `@flow-state-dev/harness-manager/checkout`, a separate entry point, because
 * semver binds what this file exports regardless of what a header says about
 * it. They are git-worktree-specific; adopt `harnessManager({ harness })` and
 * let it own the checkout.
 */

// ── A ready-made judge ──────────────────────────────────────────────────────
export {
  goalJudge,
  GOAL_JUDGE_MODEL,
  GOAL_JUDGE_FLOOR,
  GOAL_JUDGE_QUESTION,
  GOAL_JUDGE_WHY_QUESTION,
  type GoalJudgeOptions,
} from "./goal-judge";

// ── The manager ─────────────────────────────────────────────────────────────
export {
  harnessManager,
  harnessDrainBudgetMs,
  DONE_STOP_GRACE_MS,
  resolveOwnership,
  requestTenant,
  describeTenant,
  withDeadline,
  harnessTaskInputSchema,
  harnessClaimSchema,
  harnessManagerInputSchema,
  harnessJudgeInputSchema,
  harnessJudgeVerdictSchema,
  harnessReviewAnswerSchema,
  MAX_ANSWER_CHARS,
  HarnessAttemptFailed,
  HarnessAttemptSuperseded,
  HarnessRunRefused,
  RUNS,
  STEER_POLL_MS,
  type ManagerOptions,
  type HarnessLedgers,
  type HarnessJudge,
  type HarnessJudgeInput,
  type HarnessJudgeVerdict,
  type HarnessReviewAnswer,
  type HarnessSlot,
  type ModeSpec,
  type ModeDone,
  type ModeRunContext,
  type PromptRunContext,
  type CompletionRunContext,
  type ModeDoneVerdict,
  type AnsweredQuestion,
  type RequestIdentityContext,
} from "./manager";
export { PROGRESS_NOTE_MS, progressNoteOf } from "./progress-note";

// ── A task waiting on its pull requests (`awaitPullRequests`) ───────────────
export { CLOSED_WITHOUT_MERGING } from "./await-pull-requests";
export {
  PULL_REQUEST_EVENT,
  pullRequestWait,
  readSessionPullRequests,
  type PullRequestRecordResourceState,
  type PullRequestWait,
  type PullRequestWaitInput,
  type SessionPullRequest,
  type WaitedPullRequest,
} from "./pull-request-wait";

// ── A coding run's brief: the task, the app's parts, the report it owes ─────
export { codingBrief, type CodingBriefParts } from "./coding-brief";
export { RUN_REPORT_HEADINGS, runReport, type RunReport, type RunReportCheck, type RunReportCheckStatus } from "./run-report";

// ── Checks: the project's commands, before a run is done ────────────────────
export {
  commandCheck,
  commandCheckResultSchema,
  commandChecksFailure,
  commandChecksPassed,
  commandChecksSummary,
  type CommandCheckCommands,
  type CommandCheckOptions,
  type CommandCheckResult,
} from "./command-check";

// ── A line typed in a run's session: a steer, or talk once finished ─────────
export {
  harnessSessionDoor,
  harnessTalkTurn,
  harnessTalkInputSchema,
  harnessTalkOutputSchema,
  sessionDoorInputSchema,
  sessionDoorOutputSchema,
  SessionDoorRefused,
  type HarnessSessionDoorOptions,
  type HarnessTalkTurnOptions,
  type SessionDoorBoard,
  type SessionDoorRefusalReason,
} from "./session-door";

// ── A coding harness as a long-lived session a person talks to ────────────
export {
  harnessSessionFlow,
  harnessSessionFeeds,
  harnessSessionTitle,
  harnessSessionStartSchema,
  harnessSessionStateSchema,
  harnessSessionWorkspaceRecordSchema,
  harnessTurnRecordSchema,
  resolveHarnessSessionStart,
  HARNESS_SESSION_FAILED_OUTCOME,
  HARNESS_SESSION_MODEL_REQUIRED,
  HARNESS_SESSION_APPROVALS_NEED_DURABLE,
  HARNESS_SESSION_TURN_WAITS_ON_APPROVAL,
  HARNESS_SESSION_ISSUE_REFUSED,
  HARNESS_SESSION_REMOVE_UNSUPPORTED,
  HARNESS_SESSION_REMOVE_NOT_OWNER,
  HARNESS_SESSION_ATTACH_MISSING,
  HARNESS_SESSION_ATTACH_NOT_YOURS,
  HARNESS_SESSION_ATTACH_NOT_PROVISIONED,
  HARNESS_SESSION_ATTACHED_BRANCH_CHANGED,
  harnessSessionAttachedTo,
  HARNESS_SESSION_START_INVALID,
  type HarnessSessionFlowOptions,
  type HarnessSessionPlace,
  type HarnessSessionProvisioned,
  type HarnessSessionAttached,
  type HarnessSessionProvisionRequest,
  type HarnessSessionStart,
  type HarnessSessionState,
  type HarnessSessionWorkspace,
  type HarnessSessionWorkspaceRecord,
  type ResolvedHarnessSessionStart,
  type HarnessTurnRecord,
  harnessTurnChangesInputSchema,
} from "./session-flow";

// ── What a run changed: its files and lines, or one file's patch ────────────
export {
  harnessRunChangesView,
  harnessRunChangesInputSchema,
  harnessRunChangesOutputSchema,
  HarnessRunChangesRefused,
  type HarnessRunChangesViewOptions,
} from "./run-changes";
export {
  MAX_DIFF_FILES,
  MAX_PATCH_CHARS,
  MAX_COUNTED_FILES,
  runCommitEntrySchema,
  type RunCommitEntry,
  RunFileNotChanged,
  runChangesSchema,
  runDiffSchema,
  runFilePatchSchema,
  type RunChanges,
  type RunDiff,
  type RunDiffFile,
  type RunFilePatch,
} from "./commits";

// ── The issue a coding run is for, and its spec brief ───────────────────
export {
  defaultIssueSpecPath,
  isTrackerIssue,
  ISSUE_SPEC_MAX_BYTES,
  readIssueSpecSection,
  TRACKER_ISSUE_REFUSED,
  type IssueSpecOption,
  type IssueSpecOptions,
} from "./issue-spec";
// ── A scripted harness for model-free checks ────────────────────────────────
export {
  harnessStub,
  type HarnessStub,
  type HarnessStubMcpTools,
  type HarnessStubOptions,
  type StubRun,
  type StubToolCall,
  type StubToolCallRecord,
} from "./harness-stub";
export { commitScriptedWork, scriptedHarness, type ScriptedHarnessOptions } from "./scripted-harness";
// ── A run's tool calls, approved by a person (`approveTools`) ───────────────
// Exported for a flow other than the manager to compose the same wait.
export {
  ALLOW_FOR_RUN,
  MAX_APPROVAL_STEPS,
  grantMatches,
  heldToolCallOf,
  heldToolCallSchema,
  heldToolDecision,
  toolApprovalOutcome,
  toolApprovalStop,
  toolApprovalYesSchema,
  toolGrantSchema,
  type HeldToolCall,
  type ToolApprovalOutcome,
  type ToolGrant,
} from "./tool-approval";
// ── The upgrade's one-off step for lines the coding door kept ───────────────
export { upgradeKeptTurns, type KeptTurnUpgradeOptions, type KeptTurnUpgradeStores } from "./upgrade-kept-turns";

// ── Whose run a row is, on a board kept per organization ────────────────────
export {
  runOwnerClaimOrder,
  HARNESS_RUN_OWNER_KEY,
  runOwnerOf,
  type RunOwner,
} from "./run-owner";

// ── One task of a follow-up chain runs at a time ────────────────────────────
export { followUpChainClaimOrder } from "./follow-up-chain";

// ── The run record ──────────────────────────────────────────────────────────
//
// **Read, not write.** `openRunRecord`, `writeRunRecord` and `collectionRef` are the
// manager's own — every one of them writes through the attempt fence, and a
// caller outside a claimed attempt either gets refused or corrupts a ledger the
// board is the authority on. A host builds its status surface from
// `readRunRecord` and the collection; the writes stay internal.
export {
  readModeRunRecord,
  readRunRecord,
  runRecordCollection,
  runRecordStateSchema,
  heldSchema,
  placeStatusSchema,
  runTopic,
  runTopicPrefix,
  type RunRecordState,
  type HeldRecord,
  type PlaceStatus,
  type CollectionHoldingContext,
} from "./run-record";
/**
 * The board segment of a run's identity: the ledger id, plus its partition on
 * a board read from the claim. `runTopic(runBoardSegment(ledgerId, partition),
 * issue, mode)` is that run's record key; `readModeRunRecord` also finds a run stored under its mode's former name.
 */
export { runBoardSegment } from "./workspace";
/**
 * The issue a task's own id stands in for, on a board that mints its ids.
 */
export { taskIssueSegment } from "./workspace";
/**
 * The issue a task's run is keyed by on a board that mints its ids: its
 * follow-up root's id, encoded. A session door's `runOf` keys a task's run
 * with it, as the manager does, so a follow-up reads its root's run.
 */
export { runIssueSegment } from "./workspace";
/**
 * The directory a run writes its question into, which no repository may
 * commit: what every provision hands the workspace host. A host asks the same
 * rule of a repository before any run, through `checkRepository`:
 * `workspace.checkRepository(repository, { ignored: ASK_MARKER_IGNORED })`.
 */
export { ASK_MARKER_IGNORED } from "./workspace";

// ── Subscription usage left, per person and harness ─────────────────────────
//
// A host registers `harnessUsageFlow({ readers })`: its view is the read path
// and its Re-check the client's write. `recordHarnessUsage` is the
// collection's one writer, for a harness that reports usage during a run.
export {
  HARNESS_USAGE,
  HARNESS_USAGE_FLOW,
  USAGE_READ_TIMEOUT_MS,
  USAGE_REFRESH_EVERY_MS,
  harnessUsageCollection,
  harnessUsageFlow,
  harnessUsageStateSchema,
  readHarnessUsage,
  recordHarnessUsage,
  type HarnessUsageFlowOptions,
  type HarnessUsageViewDefinition,
  type HarnessUsageView,
  type HarnessUsageState,
  type HarnessUsageWindowView,
  type UsageWrite,
} from "./harness-usage";

// ── Which harnesses can run on this machine ─────────────────────────────────
export {
  harnessReadiness,
  harnessReadinessCapability,
  harnessReadinessView,
  harnessReadinessViewSchema,
  formatHarnessReadiness,
  READINESS_CHECK_TIMEOUT_MS,
  READINESS_GUIDANCE,
  type HarnessReadinessOptions,
  type HarnessReadinessRead,
  type HarnessReadinessView,
  type HarnessReadinessViewDefinition,
  type HarnessReadinessSlot,
  type ReadReadinessOptions,
} from "./readiness";

// ── The ask marker ──────────────────────────────────────────────────────────
export { ASK_MARKER_DIR, ASK_MARKER_IGNORE_RULE, askMarkerPath, readAskMarker } from "./ask";
export type { ReplyDraft, ReviewReplyPoster } from "./replies";

// ── Construction-time guards a host runs at its own door ─────────────────────
export {
  MAX_TIMER_MS,
  assertBaseRefExists,
  assertCheckoutRootUsable,
  assertDistinctRepository,
  assertPositiveInt,
  repositoryIdentity,
} from "./guards";

// ── What a host configures the workspace with ───────────────────────────────
//
// The TYPES a host needs to write `workspace:` and `ownership:`. The functions
// that act on them are `@flow-state-dev/harness-manager/checkout` — see that
// module for why the split is an entry point rather than a comment.
export type { OwnershipBounds } from "./workspace";

// Where a run's work went, from a task's output or a worktree row. Browser-safe; FIX-2385's `./browser` entry re-exports it.
export { shellWord, workPlace, type WorkPlace, type WorkPlaceCommands, type WorkPlaceViewer } from "./work-place";
