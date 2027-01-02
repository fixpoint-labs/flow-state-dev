/**
 * The manager: a task becomes a watched, settled coding run.
 *
 *   open the run row → build the prompt & take the checkout → run the harness
 *   → read the verdict → settle or fail
 *
 * The checkout is the run's OWN, and **one step decides the verdict** before
 * the row is settled, so a run that produced nothing never closes as done.
 *
 * **Where the throws go.** `decide` is the only place that DECIDES, and the
 * chain-level rescue the only place that RECORDS a failure. Anything that fails
 * before the verdict is written to the row and re-thrown, so the board's own
 * fenced failure recorder routes it (back to `pending` with the reason as
 * `feedback`, or to `errored` once the retry budget is spent). The manager adds
 * no settlement path of its own.
 */
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { setTimeout as sleepFor } from "node:timers/promises";
import {
  SuspensionTimeoutError,
  defineMixin,
  handler,
  sequencer,
  type DefinedMixin,
  type PresetDef,
  type UsesSlot,
} from "@flow-state-dev/core";
import {
  OBSERVED_PULL_REQUESTS,
  observedPullRequestsCollection,
  followRecordedPullRequests,
  PULL_REQUEST_EVENT,
  pullRequestKey,
  pullRequestRecordedOf,
  pullRequestRefFromUrl,
  writePullRequests,
  type FollowingRun,
  type HarnessAccess,
  type HarnessBlock,
  type HarnessFeeds,
  type HarnessModel,
  type HarnessRunInput,
  type HarnessRunOutcome,
  type HarnessSteer,
  type HarnessToolApprovalHook,
  type PullRequestCollection,
  type PullRequestFollower,
  harnessModelSchema,
  harnessRunInputSchema,
  narrowestAccess,
  pullRequestNumberOfKey,
  refuseUnacceptedAttachments,
} from "@flow-state-dev/core/harness";
import { withTimeout, errorText } from "@flow-state-dev/core/helpers";
import type { BlockContext, BlockDefinition, DeclaredResourceEntry, StateRef } from "@flow-state-dev/core/types";
import {
  currentLeaseRenewal,
  renderSteers,
  showTakenSteers,
  STEERED_WHILE_RUNNING,
  answerOf,
  attemptOpen,
  hasFrozenLedgerAssignee,
  isOwnHold,
  MAX_STEERS,
  readCommittedTask,
  shownSteer,
  steersTakenIn,
  taskClaimTicketSchema,
  untakenSteers,
  progressNoteOf,
  throttledNotes,
  type ProgressNotes,
  type ShownSteer,
} from "@flow-state-dev/orchestration/internal";
import { TaskEndsForGoodError, cancelFromTurn, currentWorkerClaim, taskWorkerInputSchema, waitExternally } from "@flow-state-dev/orchestration/task-board";
import {
  getOrCreateTaskCollection,
  isExternalHold,
  resolveResourceCollection,
  ticketForClaim,
  type DefinedTaskCollection,
  type Task,
  type TaskClaimTicket,
  type OwnHold,
  type TaskCollectionRef,
  type TaskSteer,
  type TaskWorker,
} from "@flow-state-dev/orchestration/tasks";
import { z } from "zod";
import { notHeldNote } from "./access-held";
import {
  mergedBaseOf,
  headInBase,
  CHECKOUT_CLEANUP_TIMEOUT_MS,
  checkoutGitDirs,
  checkedOutBranch,
  GIT_TIMEOUT_MS,
  HeldWorkMismatchError,
  WorkspaceRefusedError,
  commitTurn,
  readPullRequest,
  recordBranchPullRequests,
  WORKTREES,
  worktreeKey,
  worktreesCollection,
  type HeldWork,
  type ExistingPullRequest,
  type Landed,
  type RecordedPlace,
  type RunSourceAnswer,
  type WorkspaceHost,
  type WorkspacePlace,
} from "@flow-state-dev/workspace";
import { branchHead, commitInPullRequestHead, switchedBranch, uncommittedFiles } from "@flow-state-dev/workspace/internal";
import { landOnSchema } from "./work-destination";
import { NETWORK_CALL_TIMEOUT_MS } from "./timeouts";
import { MAX_TIMER_MS, assertPositiveInt } from "./guards";
import { DEFAULT_IDLE_TIMEOUT_MS, resolveRunCap, runStops } from "./run-stops";
import {
  RUNS,
  assertPlaceAndHeld,
  heldSchema,
  placeStatusSchema,
  openRunRecord,
  frozenRunSettingsOf,
  chainRootOf,
  frozenRunSettingsSchema,
  readConfirmedSession,
  readRunRecord,
  runRecordCollection,
  startedPullRequestSchema,
  runTopic,
  writeRunRecord,
  type AttemptIdentity,
  type CollectionHoldingContext,
  type HeldRecord,
  type PlaceStatus,
  type RunRecordWrite,
} from "./run-record";
import { baseNameOf, stillLandedOn, workLandedSince, workOnBase } from "./work-on-base";
import {
  failedHeldRecord,
  heldPromptSection,
  heldRecordOf,
  mismatchQuestion,
  recordedHoldOf,
  withHoldRetries,
} from "./held";
import { askMarkerPath, readAskMarker } from "./ask";
import { declinedQuestion } from "./declined";
import { flowStateChangeProblem, RUN_FILES_EXCLUDE_RULE } from "./run-files";
import { planRunWrote } from "./plan-postcheck";
import { readReplyDrafts, replyFolderPath, type ReviewReplyPoster } from "./replies";
import { HeldOnQuestion, askStep } from "./ask-step";
import {
  CLOSED_WITHOUT_MERGING,
  pullRequestsVerdict,
  pullRequestWaitPrompt,
  readPullRequestStates,
  sessionPullRequestsToFollow,
  taskPullRequests,
  waitedPullRequests,
  type PullRequestRead,
  type TaskPullRequest,
} from "./await-pull-requests";
import { withSettledState } from "./landed-work";
import { harnessUsageCollection, recordHarnessUsage } from "./harness-usage";
import { HARNESS_USAGE } from "./usage-keys";
import { effectiveCut, headCommit, readRunCommits, readRunDiff, runCommitEntrySchema, runDiffSchema, type RunCommits, type RunDiff } from "@flow-state-dev/workspace";
import { commandCheckResultSchema, commandChecksSummary, readVerdict, type CommandCheckResult } from "./command-check";
import { pullRequestText, readPullRequestTemplate } from "./pull-request-text";
import { discardScreenshots, screenshotCaptureSchema, type ScreenshotCapture } from "./screenshots";
import type { ReviewDetail, ReviewPullRequest, ReviewWorkPullRequest } from "./review-detail";
import { dropEndedTasksScreenshots, dropTaskScreenshots, keepTaskResult, TASK_RESULTS, taskResultCollection, type TaskResultAt } from "./task-result";
import {
  MAX_APPROVAL_STEPS,
  grantMatches,
  heldToolCallOf,
  heldToolDecision,
  toolApprovalOutcome,
  toolApprovalStop,
  toolApprovalStateSchema,
  heldStopOf,
  heldStopFrom,
  type HeldToolCall,
} from "./tool-approval";
import {
  HARNESS_RUN_OWNER_KEY,
  foreignRunMessage,
  isRunOwner,
  runOwnerFor,
  runOwnerOf,
  runPrincipal,
  type RequestIdentityContext,
} from "./run-owner";
import { chainTaskRunning } from "./follow-up-chain";

export type { RequestIdentityContext } from "./run-owner";
import { issueSpecOptions, readIssueSpecSection, type IssueSpecOption } from "./issue-spec";
import {
  assertDerivedIdentity,
  assertSafeSegment,
  harnessTaskId,
  sameSegment,
  ASK_MARKER_IGNORED,
  acquireCheckout,
  assertBranchPrefix,
  branchFor,
  checkoutLeaseFromState,
  worktreesOf,
  freeRunLocation,
  locationFor,
  placeFor,
  refreshCheckout,
  refuseUnusablePlace,
  releaseCheckout,
  holdsCheckout,
  type CheckoutLease,
  runTaskBoardSegment,
  runIdentityKey,
  runName,
  taskIssueSegment,
  followUpRootId,
  type RunLocation,
  type RunPrincipal,
  type OwnershipBounds,
} from "./workspace";
import { requestHostOf } from "@flow-state-dev/core/internal";

/** What a mode's instructions and done check are handed. */
export interface ModeRunContext {
  /** The board's discriminator: see `RunLocation.epic`. */
  epic: string;
  issue: string;
  /** The segment the run is keyed by: its mode's name. */
  mode: string;
  /**
   * The tracker issue the task names (`ENG-142`), or `null`. On a fixed board
   * it is {@link issue}; on a board read from the claim, what the host's
   * `trackerIssueOf` reads off the row.
   */
  trackerIssue: string | null;
  /** The open pull request the run was started on, whose branch its work lands on; absent for a run with a branch of its own. */
  pullRequest?: { readonly number: number; readonly url: string; readonly branch: string; readonly baseRef: string };
  /** Which attempt this is, as the board counted it. */
  attempt: number;
  /** The run's own checkout, or its folder. */
  workspacePath: string;
  /** `""` for a run in a folder, which has none. */
  branch: string;
  /**
   * Set for a run that works in an empty folder of its own (`workIn: "temp-folder"`),
   * which changes no code. `project`: the repository on this machine it may read, when its source names one.
   */
  folder?: { readonly project: string | null };
  /** What this mode's {@link ModeDone.validate} returned for this manager; absent without one. */
  validated?: unknown;
  /**
   * Why the last attempt stopped, as the board captured it on `fail()`. The
   * carry-forward, not the run record: without it a deterministic failure
   * replays and burns the retry budget.
   */
  feedback?: string;
  /** The block context, so a builder can read its mode's collections. */
  ctx: BlockContext;
}

/** One answered question, as the prompt fold receives it. */
export interface AnsweredQuestion {
  /** What was asked: the run's own words, or the question the task was filed with. */
  question: string;
  /** What the person answered. */
  answer: string;
}

/**
 * What a prompt builder gets on top of {@link ModeRunContext}: the task it was
 * claimed for, and the two things the ask adds. Separate fields, never
 * optional ones, so a builder can tell "no answers" from "nobody read them".
 */
export interface PromptRunContext extends ModeRunContext {
  /**
   * The task this attempt was claimed for, as the board packed it; a field the
   * row lacks is an absent key, and it is the same on every attempt. Build the
   * prompt from this, not from {@link ModeRunContext.issue}. `metadata` is left out.
   */
  task: Pick<
    z.infer<typeof taskWorkerInputSchema>,
    "goal" | "title" | "context" | "input" | "deps" | "priorWork"
  >;
  /**
   * The task's answered questions, from its row, oldest first: those it was
   * filed with and those its runs asked. One closed unanswered at a deadline is
   * not here; its message reaches the run with the task's others.
   */
  answers: readonly AnsweredQuestion[];
  /** Where THIS run must write a question if it has one: a new path for every run. */
  askMarkerPath: string;
  /**
   * Where THIS run writes its replies to review comments, one file each
   * (`./replies`): set only when the manager has a poster (`replies`).
   */
  replyFolder?: string;
  /**
   * Set when the manager's follower delivers a failed check on the run's pull
   * request to its task (`PullRequestFollower.wakesOnFailedCheck`), so the run
   * need not wait on CI. Absent for a run in a folder.
   */
  wakesOnFailedCheck?: true;
}

/**
 * What a done-condition gets on top of {@link ModeRunContext}: how this run
 * said it stopped. `feedback` (the attempt before) is prompt-side only;
 * `stopReport` (this attempt) is completion-side only.
 */
export interface CompletionRunContext extends ModeRunContext {
  /**
   * How the run said it stopped (`finished`, `stopped-at-limit`, `failed`), on
   * a clean verdict only. Not the run record's `outcome`. `string` widens it so
   * a harness reporting another word is seen; `null` means no terminal result,
   * not `"finished"`. The manager settles nothing on it.
   */
  stopReport: HarnessRunOutcome | (string & {}) | null;
  /**
   * The run's final message, as it reported it; `null` when it reported
   * none. A phase whose work is an answer rather than a change reads it: a
   * run that ended with nothing to say has not answered.
   */
  answer: string | null;
  /**
   * The commit the run's branch was cut at, from its record, never the
   * checkout, whose refs the run can move. `null` with no recorded base or no
   * repository.
   */
  baseCommit?: string | null;
  /**
   * Aborted when the completion check's time is up, or the request is
   * cancelled. A check that starts work of its own (`commandCheck`'s
   * commands) stops it and starts no more, because the manager lets the
   * checkout go soon after.
   */
  signal?: AbortSignal;
}

/**
 * What a mode's done check may answer instead of a boolean: whether the job is
 * done, why not, and the checks it ran (`commandCheck`). `reason` joins the
 * not-done message the next attempt gets as `feedback`; `checks` goes on the
 * run record, and on the review's `data` when the run is done.
 */
export interface ModeDoneVerdict {
  done: boolean;
  /** Why it isn't done, in words the next attempt can act on. Read only when `done` is false. */
  reason?: string;
  /** The checks the mode ran, in order. */
  checks?: CommandCheckResult[];
  /** The screenshots `commandCheck` took of a done run, before and after; on the review's `data`. Absent when none were taken. */
  screenshots?: ScreenshotCapture;
}

/**
 * When a mode's run counts as done: the server-side check, how long it may
 * take, and what it needs from the workspace, checked at construction.
 */
export interface ModeDone {
  /**
   * Has the job actually been done? Consulted only after a successful verdict,
   * never as another route to completion. A run that hit its budget ends clean
   * but reports `stopped-at-limit`; reading that is the mode's call.
   */
  check(run: CompletionRunContext): boolean | ModeDoneVerdict | Promise<boolean | ModeDoneVerdict>;
  /**
   * How long {@link check} may take, in milliseconds; a minute
   * (`NETWORK_CALL_TIMEOUT_MS`) when unset. `commandCheck` sets it to cover its
   * commands. Pass the same number to `harnessDrainBudgetMs({ doneTimeoutMs })`,
   * or a shutdown can stop a check before it ends.
   */
  timeoutMs?: number;
  /**
   * What this mode needs from the workspace, checked at startup (throw to
   * refuse) rather than after a paid run on every retry. Its return is handed
   * to `check` and `instructions` as {@link ModeRunContext.validated}, once per
   * manager; closing over it fails when one `ModeSpec` serves two managers.
   */
  validate?(workspace: WorkspaceHost): unknown;
}

/**
 * One mode: a name for how a coding run is told what to do and when it counts
 * as done. A manager runs one.
 */
export interface ModeSpec {
  /** The mode's name: the last segment of its runs' keys (`<epic>/<issue>/<name>`), their branches and checkouts. */
  name: string;
  /** The run's prompt, rebuilt on every wake from current state, never computed when the row was filed. */
  instructions(run: PromptRunContext): string | Promise<string>;
  /** When the run counts as done. */
  doneWhen: ModeDone;
}

/**
 * Finds the board a task's claim names, or `undefined` for one this manager
 * may not read. Typed as orchestration's `taskLedgers` resolver. Resolve
 * against `ctx` at the running user's scope, never a process-wide map: the
 * ids arrive on the manager's input.
 */
export type HarnessLedgers = (
  ledgerId: string,
  ctx: BlockContext,
  session: string | undefined,
) => Promise<TaskCollectionRef | undefined>;

/** How the manager is wired to its board and its host. */
export interface ManagerOptions {
  /**
   * The board's ledger collection id: the fence reads the live claim from it,
   * and each run's checkout, branch and run record derive from it. An id a git
   * branch cannot carry is refused at construction. Give it with
   * {@link boardCollection}, or give {@link ledgers}, or both.
   */
  boardCollectionId?: string;
  /**
   * The board's ledger declaration, read by the attempt fence (the live claim)
   * and the ask step (to hold the task through the board's own write).
   */
  boardCollection?: DefinedTaskCollection;
  /**
   * Read each run's board from its claim, for a worker that takes tasks from
   * many boards; every read and write still goes through the attempt fence. A
   * claim naming {@link boardCollectionId} with no board session runs as the
   * fixed board; on any other, a refused run fails the row for good instead of
   * cancelling it. Called on every fenced read and write, so keep it cheap.
   */
  ledgers?: HarnessLedgers;
  /**
   * Hold a passed run with commits over its base for a person's review
   * (`suspendForUser({ kind: "review" })`) before its task completes. Off by
   * default. `accepted` completes the task; `revise` goes on in the same coding
   * session and comes back. At the host's deadline the task completes with
   * `review: "deadline"`, never read as accepted. Needs durable execution.
   *
   * With `awaitPullRequests`, a run whose commits are all on its task's open
   * pull request is not asked about: the task waits for that pull request.
   */
  reviewChanges?: boolean;
  /**
   * How many times an accept that names a way to land tries it before the
   * review is asked again. Default 3. A failure no run can fix is asked of the
   * person at once.
   */
  landAttempts?: number;
  /**
   * Keep a task whose run opened a pull request open until it merges or
   * closes. Off by default. Any still open, or unreadable, holds the task on
   * one external wait. A wake reads them first: merged completes the task,
   * all closed unmerged cancels it, any open runs the wake's words as one more
   * step. Only a host that can wake a waiting task should turn it on.
   */
  awaitPullRequests?: boolean;
  /**
   * Act on each pull request a run records for the first time, in the request
   * that records it. `@flow-state-dev/github`'s `followPullRequest({ providers })` subscribes
   * the run's session, so reviews, comments and CI reach it from then on.
   * Unset, nothing follows. A follower that throws is a status note.
   */
  onPullRequestRecorded?: PullRequestFollower;
  /**
   * The host's poster for a run's replies to review comments. Set, a run's
   * brief names its reply folder, and at its turn's end the drafts there are
   * handed to it; each ends as a line in the session: its link, or why it
   * wasn't posted.
   */
  replies?: ReviewReplyPoster;
  /**
   * Open the brief of a task that names an issue with the issue's spec, read
   * from the run's checkout once it is provisioned (`./issue-spec`). Off by
   * default: the brief is the phase's prompt alone.
   */
  issueSpec?: IssueSpecOption;
  /**
   * On a board read from the claim: the tracker issue a task's `input` names
   * (`ENG-142`), or `undefined`. A task naming one works on that issue's
   * branch, in this manager's mode.
   */
  trackerIssueOf?: (input: unknown) => string | undefined;
  /**
   * The open pull request a task's `input` says to work on, by number, or
   * `undefined`. Its run's branch is cut from that pull request's head, and
   * its accepted work is pushed there, never to a second one. Needs a
   * workspace host with `pullRequestStart`; without one the run is refused.
   */
  pullRequestOf?: (input: unknown) => number | undefined;
  /**
   * Ask a person (`suspendForUser({ kind: "approval" })`) before each tool call
   * the harness hasn't pre-allowed. Off by default. A yes grants the call once,
   * or for the try with `{ scope: "run" }`; a no, or the deadline, tells the
   * session it may not. Needs durable execution, a harness that asks per call,
   * and one whose stop waits for its process (`stopsOnAbort`).
   */
  approveTools?: boolean;
  /** The tenant this conductor serves, as partitions the board's identity. Every request must resolve to it. */
  tenant: string | undefined;
  /** How each run is told what to do, when it counts as done, and the segment its key ends in. */
  mode: ModeSpec;
  /** Where each run's files come from and where it works: a `@flow-state-dev/workspace` host. */
  workspace: WorkspaceHost;
  /** How long the harness may send nothing, in ms, before its run is stopped and the attempt fails. Default 20 minutes. */
  idleTimeoutMs?: number;
  /**
   * A cap on the run's wall-clock time, in ms, however busy it is, so a run
   * that loops while sending events can't spend forever. Default 4 hours; `0`
   * turns it off.
   */
  runTimeoutMs?: number;
  /** The harness's name in a person's words, for a silent run's error. Default `"the harness"`. */
  harnessLabel?: string;
  /**
   * The harness's own level (`Harness.access`): every run is narrowed to at
   * most it, never widened. `read-only` makes it a plan harness, whose turns
   * are checked for what they wrote (`./plan-postcheck`).
   */
  harnessAccess?: HarnessAccess;
  /**
   * What each run's branch starts with, so a branch says which app cut it
   * (`workstation/`): lower-case letters and digits with single `-` or `_`,
   * ending in `/`. Default `fsd/`. A run already on a branch keeps it.
   */
  branchPrefix?: string;
  /**
   * How checkout contention is bounded. Defaults derive from the longest a live
   * attempt holds the lock unmarked: its silence window plus the provisioning
   * budget.
   */
  ownership?: Partial<OwnershipBounds>;
  /**
   * **The slot.** How this manager is pointed at a coding harness: called once,
   * at construction, with the harness contract's feeds. A factory, not a block,
   * because the feeds read and write this manager's run state. The harness must
   * be `detached: true`, or `defineFlow` refuses it.
   *
   * ```ts
   * harness: ({ cwd, resume, onSession, onUsage, onSteerable }) =>
   *   cursorAgent({ cwd, resume, onSession, onUsage, onSteerable }),
   * ```
   */
  harness: HarnessSlot;
  /**
   * Stop a running step for a steer only when the harness's abort waits for
   * its process to exit; otherwise two processes could share one checkout. Off:
   * the steer waits for the step's end. Absent: the harness block's own
   * `stopsOnAbort`.
   */
  stopsOnAbort?: boolean;
  /**
   * Mixins installed on the blocks a mode's hooks run inside. One
   * claiming `runs`, the usage record or the board's accessor is refused at
   * construction.
   */
  uses?: UsesSlot;
  name?: string;
}

/** The `harness` option: a factory the manager calls once with {@link HarnessFeeds}. */
export type HarnessSlot = (feeds: HarnessFeeds) => HarnessBlock;

/** The typed payload a conductor task carries. Not model-writable — see `./workspace`. */
export const harnessTaskInputSchema = z.object({
  /** The Linear issue this row drives. */
  issue: z.string(),
  /** Which phase of it. */
  phase: z.string(),
});

/**
 * The board a task was claimed on, as the entry adapter copies it from the
 * gate's ticket. **Never trusted by itself**: the manager resolves it through
 * `ledgers` at the user's scope and requires the row there to be this task,
 * on this attempt, still running, before every write.
 */
export const harnessClaimSchema = z.object({
  collectionId: z.string().min(1),
  session: z.string().min(1).optional(),
  incarnationId: z.string().optional(),
});

/** The manager's input: the board's worker input, plus the claim a board read from the claim names. */
export const harnessManagerInputSchema = taskWorkerInputSchema.extend({
  claim: harnessClaimSchema.optional(),
  /**
   * The run settings the host resolved for this task: its record's frozen ones
   * or, on its first claim, its own. An attempt whose record froze none writes
   * these and resumes no earlier session. Absent: nothing is frozen.
   */
  runSettings: frozenRunSettingsSchema.optional(),
});

/** A board read from the claim, as the manager records it on its state. */
const stateClaimSchema = z.object({
  collectionId: z.string(),
  session: z.string().nullable(),
  incarnationId: z.string().nullable(),
});
type StateClaim = z.infer<typeof stateClaimSchema>;

/** Where an accepted run's work landed, as the workspace host's `land` reports it. */
const landedSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pull-request"),
    url: z.string(),
    number: z.number().int(),
    branch: z.string(),
    base: z.string(),
    remote: z.string(),
    /** `true` when the pull request was already open from the branch, which was pushed to it. Absent on one an accept opened. */
    existing: z.boolean().optional(),
    /** What became of it, stamped by the settle that ended the task on it: absent while open, or unread. */
    state: z.enum(["merged", "closed"]).optional(),
    /** The run's base, gone from the remote, when the pull request went into the default branch instead. */
    baseGone: z.string().optional(),
  }),
  z.object({ kind: z.literal("merge"), branch: z.string(), commit: z.string(), checkout: z.string(), from: z.string() }),
  /** The run's commits were on its base already, put there outside the review: `commit` is the run's head. */
  z.object({ kind: z.literal("in-base"), base: z.string(), commit: z.string() }),
]);

/** A review that found the run's work already on its base. */
type InBase = Extract<z.infer<typeof landedSchema>, { kind: "in-base" }>;


/** How an accept asks a run's work to land. */
type LandHow = "pull-request" | "merge";

/** The manager's own result. Two outcomes; there is deliberately no third. */
const managerOutputSchema = z.object({
  issue: z.string(),
  phase: z.string(),
  sessionId: z.string().nullable(),
  /**
   * The run's final message, whole: a reader that has to shorten it cuts its
   * own copy (`getTask` pages it; a card keeps its report). `null` when it reported none.
   */
  answer: z.string().nullable(),
  /** The run's branch; `null` for a run with no repository, only kept files. */
  branch: z.string().nullable(),
  /** How many commits the run's branch has that its base does not. */
  commits: z.number().int().nonnegative(),
  /** Whether git read `commits` against the base; `false` means a fallback zero, shown as unknown. */
  commitsVerified: z.boolean().nullable().default(null),
  /** The commit the run's branch was cut at (`git log <baseCommit>..<branch>`); `null` without one. */
  baseCommit: z.string().nullable().default(null),
  /** The run's checkout, where its branch is checked out. `null` for a run with no repository. */
  path: z.string().nullable().default(null),
  /**
   * How the review of the run's changes ended: only `"accepted"` means a
   * person accepted them; `"deadline"` means nobody reviewed them in time.
   */
  review: z.enum(["accepted", "deadline"]).nullable().default(null),
  /** Where an accepted run's work landed, when the person chose a way; `null` when none was chosen. */
  landed: landedSchema.nullable().default(null),
  /** The pull requests the task waited on (`awaitPullRequests`), as last read when it settled. */
  pullRequests: z
    .array(
      z.object({
        url: z.string().nullable(),
        number: z.number().int(),
        title: z.string().nullable(),
        state: z.enum(["open", "merged", "closed"]),
      }),
    )
    .nullable()
    .default(null),
});
type ManagerOutput = z.infer<typeof managerOutputSchema>;

/**
 * A person's answer to the review of a run's changes: accept, or revise in
 * words. An accept may name how the work lands (`land`: open a pull request,
 * or merge into the person's checkout's base), on a host that can land. An
 * accept that lands nothing may `close` the task now instead of waiting on its
 * pull requests; `close` with a `land` is refused.
 */
export const harnessReviewAnswerSchema = z.union([
  // The person's note on an accept, for a landing that fails.
  z.object({ verdict: z.literal("accepted"), land: z.enum(["pull-request", "merge"]).optional(), words: z.string().optional(), close: z.never().optional() }),
  // Closing lands nothing, so an answer with both `close` and `land` matches neither accept and is refused.
  z.object({ verdict: z.literal("accepted"), close: z.literal(true), words: z.string().optional(), land: z.never().optional() }),
  // A word, not just space: a revision with none is refused when it is given.
  z.object({ verdict: z.literal("revise"), words: z.string().regex(/\S/) }),
]);
export type HarnessReviewAnswer = z.infer<typeof harnessReviewAnswerSchema>;

const managerApprovalSchema = toolApprovalStateSchema.extend({ steps: z.number().int().nonnegative().default(0) });
const EMPTY_APPROVALS = managerApprovalSchema.parse({});

/**
 * The manager's per-run values. Sequencer state, not session state: a
 * dispatched worker's entry may share a child session with other rows.
 */
const managerStateSchema = z.object({
  /** The board this run's task was claimed on, when read from the claim; every board read and write goes through it. */
  claim: stateClaimSchema.nullable().default(null),
  /** The board segment of the run's identity (`runTaskBoardSegment`). */
  epic: z.string().nullable().default(null),
  issue: z.string().nullable().default(null),
  /** The tracker issue the task names (`ModeRunContext.trackerIssue`); `null` for none. */
  trackerIssue: z.string().nullable().default(null),
  /** The run works in the repository's own checkout, on the branch checked out there (`workIn: "current-branch"`). */
  live: z.boolean().default(false),
  /** The run works in an empty folder of its own (`workIn: "temp-folder"`), and the project it may read. */
  folder: z.object({ project: z.string().nullable() }).nullable().default(null),
  /** Where the task said its finished work goes; `null`: a review asks. */
  landOn: landOnSchema.nullable().default(null),
  /** The attempt was provisioned already, by this turn or an earlier one: what is uncommitted there may be its own. */
  goesOn: z.boolean().default(false),
  /** The pull request the run was started on, off its record. */
  pullRequest: startedPullRequestSchema.nullable().default(null),
  phase: z.string().nullable().default(null),
  topic: z.string().nullable().default(null),
  taskId: z.string().nullable().default(null),
  attempt: z.number().nullable().default(null),
  /**
   * The claim this run holds, as the gate stamped it: task, attempt and turn.
   * Every write presents it, never a ticket minted from the row later: two
   * turns can share an attempt, so a write is this run's only while the row is
   * on the ticket's turn.
   */
  ticket: taskClaimTicketSchema.nullable().default(null),
  /** Which run of the manager's on this issue-phase this is: the ask marker's second number (`./ask`). */
  run: z.number().nullable().default(null),
  workspacePath: z.string().nullable().default(null),
  branch: z.string().nullable().default(null),
  /**
   * When this run opened (epoch ms): the branch check writes only pull
   * requests created since, so a reused branch's older ones are not this run's.
   */
  openedAt: z.number().nullable().default(null),
  /**
   * The session the last attempt's harness confirmed, captured before this
   * attempt's opening write clears it. Read only by the harness's `resume`
   * resolver.
   */
  previousSessionId: z.string().nullable().default(null),
  /** The model the task's frozen settings name, read only by the harness's `model` resolver; `null`: the harness picks. */
  runModel: harnessModelSchema.nullable().default(null),
  /** The task's goal, as handed to this attempt. */
  goal: z.string().nullable().default(null),
  /** The task's title, as handed to this attempt; `null` when it has none. What its pull request is titled. */
  title: z.string().nullable().default(null),
  /** The external wait this turn is the wake of (`awaitPullRequests`); its answer reaches the run as pull-request news. */
  wake: z.string().nullable().default(null),
  /**
   * The lead a person's words reach the run under when the wake found its pull
   * requests merged or closed. Set, this turn only answers (no review) and its
   * run is fed `read-only`; a retry restores it from the run record.
   */
  wakeNews: z.string().nullable().default(null),
  /** How many more harness steps this request ran for a steer. Each names that read. */
  steerSteps: z.number().nullable().default(null),
  /** This try's tool approvals (`approveTools`): the held call, the grants (per try, never on the task), the resumed steps. */
  approvals: managerApprovalSchema.nullable().default(null),
  /** What `decide` decided, for the step that settles it: the output, and `asked` (held on a question) or `complete`. */
  decided: z
    .object({
      settle: z.enum(["asked", "complete"]),
      output: managerOutputSchema,
      /** The commits `decide` read once; the review is skipped only on a verified zero. */
      changes: z
        .object({ count: z.number().int().nonnegative(), subjects: z.array(z.string()), log: z.array(runCommitEntrySchema).optional(), verified: z.boolean() })
        .nullable()
        .default(null),
      /** What those commits changed, file by file, read once when the run will be reviewed. */
      diff: runDiffSchema.nullable().default(null),
      /** This round's commits, when the branch had commits before it and a review reads them. */
      round: z
        .object({ count: z.number().int().nonnegative(), subjects: z.array(z.string()), log: z.array(runCommitEntrySchema).optional(), verified: z.boolean() })
        .nullable()
        .default(null),
      /**
       * How this decision's review ended: `accepted` or `deadline` settle on
       * it; `revise` and `cancelled` must not complete the run. `null` when no
       * person reviewed it.
       */
      reviewed: z.enum(["accepted", "deadline", "revise", "cancelled"]).nullable().default(null),
      /** The user's accept closed the task at once: it settles without waiting on its pull requests. */
      closed: z.boolean().default(false),
      /** Where an accept that named a way to land sent the work. `null` otherwise. */
      landed: landedSchema.nullable().default(null),
      /**
       * This round committed nothing, and the branch's earlier commits landed already: there is nothing to review
       * or land. `false` on a decision stored before this was read, whose review goes on as it was asked.
       */
      nothingNew: z.boolean().default(false),
      /** The checks the phase's `isDone` ran (`commandCheck`), for the review's `data`. `null` when it ran none. */
      checks: z.array(commandCheckResultSchema).nullable().default(null),
      /** The screenshots the phase's `isDone` took (`commandCheck`'s `screenshots`), for the review's `data`. `null` when it took none. */
      screenshots: screenshotCaptureSchema.nullable().default(null),
      /**
       * The commit the `.flow-state/` settlement check passed: landing lands it or
       * nothing. `null` for a run with no branch, and on a decision stored before
       * the check existed: landing refuses both.
       */
      checked: z.string().nullable().default(null),
    })
    .nullable()
    .default(null),
  /** A failed accepted landing handed to the coding session; the review retries it, unasked, when the step comes back. */
  landing: z
    .object({
      land: z.enum(["pull-request", "merge"]),
      words: z.string().nullable(),
      attempts: z.array(z.object({ land: z.enum(["pull-request", "merge"]), message: z.string() })),
      /** The task's own `landOn` asked for it, not a person's accept, so no review is recorded. */
      filed: z.boolean().default(false),
    })
    .nullable()
    .default(null),
  /**
   * The checkout lease this attempt holds, as a value (`CheckoutLease.token`).
   * Kept on state because the two exits that release it, the harness step's
   * settle hook and the chain's rescue, share nothing else.
   */
  lockPath: z.string().nullable().default(null),
  leaseToken: z.string().nullable().default(null),
  /**
   * The repository and base this run was first provisioned from, off its
   * record. A retry provisions from these, not what its source answers now.
   */
  remote: z.string().nullable().default(null),
  baseRef: z.string().nullable().default(null),
  baseCommit: z.string().nullable().default(null),
  /** The branch `baseRef` named when the run's branch was cut, off its record: what the base's tip is read from. */
  baseBranch: z.string().nullable().default(null),
  /** The commit the checkout was on when this attempt provisioned it: where this round's commits start. */
  roundStart: z.string().nullable().default(null),
  /** The run was first provisioned as kept files alone, read off its run record with them. */
  filesOnly: z.boolean().nullable().default(null),
  /** The place this attempt was provisioned into, as the host described it: what a save hands back. */
  place: z.custom<WorkspacePlace>().nullable().default(null),
  /** The run record's `place` when this attempt opened, handed to `provision`. */
  recordedPlace: z.object({ host: z.string(), state: placeStatusSchema }).nullable().default(null),
  /** The run record's `held`, kept current by every hold this attempt writes. */
  held: heldSchema.nullable().default(null),
});


/** An attempt failed. Its message is what the board captures as the next attempt's `feedback`. */
export class HarnessAttemptFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HarnessAttemptFailed";
  }
}

/** The run's workspace refused it. The same answer next time, so the row ends instead of retrying. */
export class HarnessRunRefused extends TaskEndsForGoodError {
  constructor(message: string, options: { taskId: string; ending: "errored" | "cancelled" }) {
    super(message, options);
    this.name = "HarnessRunRefused";
  }
}

/** This attempt is no longer the live one. It writes nothing and spends no retry. */
export class HarnessAttemptSuperseded extends Error {
  constructor(where: string) {
    super(
      `[harness-manager] this attempt was superseded before ${where}; stopping rather than ` +
        `continuing to work a task another attempt now holds.`,
    );
    this.name = "HarnessAttemptSuperseded";
  }
}

/**
 * Write through the fence and **read the answer**. A refusal means another
 * attempt holds the row: stop, or paid execution goes into its work.
 */
async function fenced(
  write: Promise<RunRecordWrite>,
  where: string,
): Promise<void> {
  if ((await write) === "refused") throw new HarnessAttemptSuperseded(where);
}

/**
 * The tenant a request resolved to; the flow's gate and the manager must
 * agree on it. Untenanted is `undefined`, never a placeholder name a real
 * tenant could share.
 */
export function requestTenant(ctx: RequestIdentityContext): string | undefined {
  return runPrincipal(ctx).tenantId;
}

/** How a tenant reads in a message. Absence is a fact, so it gets words. */
function describeTenant(tenantId: string | undefined): string {
  return tenantId === undefined ? "no tenant" : `"${tenantId}"`;
}

/**
 * The `{ issue, phase }` a feature row carries, or `undefined` for none (the
 * task id stands in). On a claim board only `trackerIssueOf` names it; on a
 * fixed board a row without a usable payload fails the attempt.
 */
function taskPayload(
  input: { input?: unknown; taskId: string },
  fixedBoard: boolean,
  trackerIssueOf: ManagerOptions["trackerIssueOf"],
): { issue: string; phase?: string } | undefined {
  if (!fixedBoard) {
    const issue = trackerIssueOf?.(input.input);
    return issue === undefined ? undefined : { issue };
  }
  const parsed = harnessTaskInputSchema.safeParse(input.input);
  if (parsed.success) return parsed.data;
  throw new HarnessAttemptFailed(
    `[harness-manager] task ${input.taskId} carries no usable issue/phase payload: ` +
      `${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
  );
}

type ManagerState = z.infer<typeof managerStateSchema>;
type RunRecordIdentityState = Pick<ManagerState, "taskId" | "attempt" | "topic" | "ticket" | "claim">;
type ManagerContext = Omit<BlockContext, "sequencer"> & { sequencer?: StateRef<ManagerState> };

/** The attempt identity every run-record write is fenced against. */
function identityFrom(
  state: RunRecordIdentityState | undefined,
  boardCollectionId: string,
): AttemptIdentity {
  if (state?.topic == null || state.taskId == null || state.attempt == null) {
    throw new Error(
      "[harness-manager] the manager's sequencer state is empty — this block ran outside the " +
        "manager, or before the run record was opened.",
    );
  }
  return {
    taskId: state.taskId,
    attempt: state.attempt,
    ...(state.ticket != null ? { turn: state.ticket.turn } : {}),
    topic: state.topic,
    boardCollectionId,
  };
}

/** This run's refusal of the row it holds. Claim board: `errored` (a cancel there reaches nobody). Fixed board: `cancelled`. */
function runRefused(ctx: Pick<ManagerContext, "sequencer">, message: string): HarnessRunRefused {
  const state = ctx.sequencer?.state;
  return new HarnessRunRefused(message, {
    taskId: state?.taskId ?? "",
    ending: state?.claim != null ? "errored" : "cancelled",
  });
}

/** What a person reviewing a run's changes reads. */
function reviewPrompt(
  changes: RunCommits | null,
  branch: string | null,
  diff: RunDiff | null,
  checks: CommandCheckResult[] | null = null,
  about: {
    goal: string | null;
    answer: string | null;
    round: { commits: number; subjects: string[] } | null;
    pullRequests: ReviewPullRequest[];
  } = { goal: null, answer: null, round: null, pullRequests: [] },
): string {
  const lines: string[] = [];
  if (about.goal !== null) lines.push(`Asked: ${about.goal}`);
  if (about.answer !== null) lines.push(`The run's summary: ${about.answer}`);
  if (lines.length > 0) lines.push("");
  if (about.round !== null) {
    lines.push(`${about.round.commits} commit${about.round.commits === 1 ? "" : "s"} this round:`);
    lines.push(...about.round.subjects.map((subject) => `- ${subject}`));
    if (about.round.commits > about.round.subjects.length) lines.push(`- and ${about.round.commits - about.round.subjects.length} more`);
  }
  if (changes === null || !changes.verified) {
    lines.push("The run's commits couldn't be read, so its changes wait for your review rather than settling unseen.");
  } else {
    lines.push(`${changes.count} commit${changes.count === 1 ? "" : "s"} on ${branch ?? "the run's branch"}:`);
    lines.push(...changes.subjects.map((subject) => `- ${subject}`));
    if (changes.count > changes.subjects.length) lines.push(`- and ${changes.count - changes.subjects.length} more`);
    if (diff?.verified === true) {
      lines.push(`${diff.fileCount} file${diff.fileCount === 1 ? "" : "s"} changed (+${diff.added} −${diff.removed}).`);
    }
  }
  for (const pr of about.pullRequests) lines.push(`Pull request #${pr.number}: ${pr.url}`);
  lines.push("");
  if (checks !== null && checks.length > 0) lines.push(`${commandChecksSummary(checks)}.`);
  lines.push("Accept the changes, or ask for changes in words.");
  return lines.join("\n");
}

/** What the feed says once an accepted run's work landed: where it went, and what comes next. */
function landedLine(landed: Landed): string {
  if (landed.kind === "in-base") return `The run's commits are already on ${landed.base}, so nothing was pushed and no pull request was opened.`;
  return landed.kind === "pull-request"
    ? landed.existing === true
      ? `Pushed ${landed.branch} to pull request #${landed.number}, already open into ${landed.base}: ${landed.url}. Next: review and merge it.`
      : `Opened pull request #${landed.number} from ${landed.branch} into ${landed.base}: ${landed.url}.` +
        (landed.baseGone === undefined ? "" : ` ${landed.baseGone} is gone from the remote, so it goes into ${landed.base}, the default branch.`) +
        ` Next: review and merge it.`
    : `Merged ${landed.from} into ${landed.branch} in ${landed.checkout}, now at ${landed.commit.slice(0, 12)}. Next: push ${landed.branch} when you're ready.`;
}

/** Landing refusals no coding run can fix, so they go straight back to the person. */
const UNFIXABLE_LANDINGS = new Set([
  "land-unsupported",
  "no-push-remote",
  "no-pull-request-repo",
  "remote-repointed",
  "base-unknown",
  "base-gone",
  "pull-request-failed",
  "pull-request-gone",
]);

/** What the feed and the review asked again say when landing failed: the run's commits are still on its branch. */
function landFailedLine(failed: { land: LandHow; message: string }, others: boolean): string {
  const what = failed.land === "pull-request" ? "Opening the pull request" : "Merging locally";
  return `${what} failed: ${failed.message} Nothing was lost: try again${others ? ", or choose the other way" : ""}.`;
}

/** What a review asked again says about the pull request a run's work goes onto. */
function onPullRequestLine(open: ExistingPullRequest): string {
  return `The work goes onto pull request #${open.number}, already open from ${open.branch}: ${open.url}. No second pull request is opened.`;
}

/** An open pull request as the review card links it, or `null` when there is none or its link isn't a pull request's. */
function openPullRequestOf(open: ExistingPullRequest | null): ReviewPullRequest | null {
  const ref = open === null ? null : pullRequestRefFromUrl(open.url);
  return ref === null ? null : { number: ref.number, url: ref.url };
}

/** The pull request a review names, as a task pull request: what its stop is ended by, and what that end reads. */
function reviewedPullRequest(open: { readonly url: string } | null): TaskPullRequest | null {
  const link = open === null ? null : pullRequestRefFromUrl(open.url);
  if (link === null) return null;
  return { key: pullRequestKey(link), host: link.host, repository: `${link.owner}/${link.name}`, number: link.number, url: link.url, title: null };
}

/** The review's line for a pull request open from the branch that no accept on this task landed on yet. */
function openPullRequestLine(open: ExistingPullRequest, tip: ExistingPullRequest["tip"] | null): string {
  if (tip === "pushed") {
    return `The run's work is already on pull request #${open.number}, open from ${open.branch}: ${open.url}. Nothing is left to push: accept to settle the task, and the pull request is where it lands.`;
  }
  if (open.unreachable === true) {
    return `The run's work is on pull request #${open.number}, open from ${open.branch}, the branch the run switched to: ${open.url}. Nothing is pushed to it from here, and no second pull request is opened: ask for changes to have the run push the rest, or accept to settle the task.`;
  }
  if (tip === "diverged") {
    return `Pull request #${open.number}, open from ${open.branch} (${open.url}), has commits the run's branch doesn't, so nothing is pushed to it: a push wouldn't fast-forward. Ask for changes to reconcile them, or accept without landing.`;
  }
  return `Pull request #${open.number} is already open from ${open.branch}: ${open.url}. An accept that lands as a pull request puts the work on it; no second pull request is opened.`;
}

/** Whether a run's branch has commits of its own; commits that couldn't be read count as some. */
function hasWork(commits: { readonly verified: boolean; readonly count: number } | null | undefined): boolean {
  return commits?.verified !== true || commits.count > 0;
}

/**
 * The pull requests the task's work is on or goes to: those its requests
 * recorded, and the one its run was started on once the run has commits. That
 * one comes from the run's own state: an earlier task of the session may have
 * recorded it first, and an entry keeps its first recorder's stamp.
 */
async function workedPullRequests(ctx: ManagerContext, state: ManagerState): Promise<TaskPullRequest[]> {
  const requestIds = (await readRunRecord(ctx, state.topic!))?.requestIds ?? [ctx.request.identity.id];
  const recorded = await taskPullRequests(ctx, requestIds);
  const started = hasWork(state.decided?.changes) ? reviewedPullRequest(state.pullRequest) : null;
  return started === null || recorded.some((pr) => pr.key === started.key) ? recorded : [...recorded, started];
}

/** A pull request read from GitHub that holds the run's work, as the task's landing. */
function landedOnRead(pr: PullRequestRead, state: ManagerState): z.infer<typeof landedSchema> {
  return {
    kind: "pull-request",
    url: pr.url ?? `https://${pr.host}/${pr.repository}/pull/${pr.number}`,
    number: pr.number,
    branch: pr.branch ?? state.branch ?? "",
    base: pr.base ?? baseNameOf(state.baseBranch ?? state.baseRef),
    remote: `https://${pr.host}/${pr.repository}`,
    existing: true,
    ...(pr.state === "open" ? {} : { state: pr.state }),
  };
}

/** Record the pull request a run's work goes on, on the session's record. Never throws: a failure is a status note. */
async function recordLandedPullRequest(ctx: BlockContext, landed: { readonly url: string; readonly branch: string }, state: "open" | null): Promise<void> {
  const collection = ctx.resources?.[OBSERVED_PULL_REQUESTS] as PullRequestCollection | undefined;
  const link = pullRequestRefFromUrl(landed.url);
  if (typeof collection?.upsert !== "function" || link === null) return;
  try {
    await writePullRequests(collection, [{ ...link, state, branch: landed.branch }], {
      source: "branch",
      requestId: ctx.request.identity.id,
      onRecorded: pullRequestRecordedOf(ctx.response),
    });
  } catch (error) {
    ctx.emit.status(`The pull request was not recorded: ${errorText(error)}`, { transient: false });
  }
}

/** The run a follower is handed: the task it works, so that task's failure or cancel ends what the follower made. */
function followingRun(ctx: Pick<ManagerContext, "sequencer">): FollowingRun {
  const taskId = ctx.sequencer?.state.taskId;
  return taskId == null ? {} : { taskId };
}

/** Read the manager's state, or throw rather than derive a wrong directory. */
function managerState<TState extends Record<string, unknown>>(state: TState | undefined): TState & { workspacePath: string } {
  if (typeof state?.workspacePath !== "string") {
    throw new Error("[harness-manager] the manager's sequencer state has no checkout on it.");
  }
  return state as TState & { workspacePath: string };
}

/** Core's `withTimeout`, rejecting with {@link HarnessAttemptFailed} so a missed deadline becomes feedback. */
async function withDeadline<T>(
  work: () => Promise<T>,
  ms: number,
  what: string,
): Promise<T> {
  return withTimeout(
    work(),
    ms,
    what,
    (label, timeoutMs) =>
      new HarnessAttemptFailed(`${label} did not answer within ${timeoutMs}ms`),
  );
}

/** How long a timed-out completion check gets to stop before the checkout is let go. */
export const DONE_STOP_GRACE_MS = 5_000;

/** How often, at most, a run's events mark its checkout lock live: far inside the stale window's five-minute margin. */
const LOCK_REFRESH_MS = 10_000;

/**
 * Everything one worker can legitimately spend, end to end: the lock wait,
 * provisioning, the agent, and the bounded network calls after it. Scaled
 * past the largest cancellation reserve the engine carves out of it, rather
 * than mirroring the engine's private constants.
 */
export function harnessDrainBudgetMs(options: {
  /** How long a shutdown waits for the agent: the run's cap when it has one, else the host's own wait. */
  runTimeoutMs: number;
  provisionTimeoutMs?: number | undefined;
  ownershipWaitMs: number;
  /** The phase's `doneTimeoutMs`, when it set one (`commandCheck`): the completion check's bound in place of a minute. */
  doneTimeoutMs?: number | undefined;
}): number {
  const work =
    options.ownershipWaitMs +
    (options.provisionTimeoutMs ?? GIT_TIMEOUT_MS) +
    options.runTimeoutMs +
    // The completion check, the prompt builder and the branch check.
    NETWORK_CALL_TIMEOUT_MS * 2 +
    (options.doneTimeoutMs ?? NETWORK_CALL_TIMEOUT_MS) +
    DONE_STOP_GRACE_MS;

  // `* 4 / 3` clears a reserve of up to a quarter; the flat minute dwarfs the
  // small absolute cap that binds instead on tiny budgets.
  const budget = Math.ceil((work * 4) / 3) + 60_000;

  if (budget > MAX_TIMER_MS) {
    throw new Error(
      `[harness-manager] the derived drain budget (${budget}ms) exceeds the largest delay a ` +
        `timer honours (${MAX_TIMER_MS}ms). Lower runTimeoutMs, the ownership wait, or ` +
        `workspace.provisionTimeoutMs — a budget past the ceiling is silently clamped and ` +
        `would cancel every run immediately.`,
    );
  }
  return budget;
}

/** Resolve and check the ownership bounds, once; the flow needs `waitMs` to size the drain budget. */
export function resolveOwnership(options: {
  /** The longest the run step holds the lock without marking it live: a manager's silence window, or a holder's whole deadline. */
  runTimeoutMs: number;
  provisionTimeoutMs?: number | undefined;
  ownership?: Partial<OwnershipBounds> | undefined;
  /** The phase's `doneTimeoutMs`: the completion check holds the lock again for up to this plus the stop grace. */
  doneTimeoutMs?: number | undefined;
}): { ownership: OwnershipBounds; maxLockHeldMs: number } {
  const { runTimeoutMs } = options;
  // **How long a live attempt can hold the lock.** It is taken before
  // provisioning, so a displaced attempt can't switch branches under its
  // replacement: provisioning plus the longest of the mutually exclusive tails.
  const provisionBudget = options.provisionTimeoutMs ?? GIT_TIMEOUT_MS;
  const doneHoldMs = (options.doneTimeoutMs ?? NETWORK_CALL_TIMEOUT_MS) + DONE_STOP_GRACE_MS;
  const maxLockHeldMs =
    provisionBudget + Math.max(runTimeoutMs, CHECKOUT_CLEANUP_TIMEOUT_MS, doneHoldMs);

  const ownership: OwnershipBounds = {
    // **At least the stale window, by one poll**, or a waiter gives up on a
    // lock it was about to be allowed to take, and spends a retry on it.
    waitMs:
      options.ownership?.waitMs ??
      maxLockHeldMs + 300_000 + (options.ownership?.pollMs ?? 1_000),
    pollMs: options.ownership?.pollMs ?? 1_000,
    // Past the longest legitimate hold, so a lock is stale only once no live
    // attempt could hold it: no heartbeat needed.
    staleAfterMs: options.ownership?.staleAfterMs ?? maxLockHeldMs + 300_000,
  };

  // An override can shorten the stale window below a live hold, and two agents
  // then share one checkout; refused here, since nothing announces it later.
  const minimumWaitMs = ownership.staleAfterMs + ownership.pollMs;
  if (ownership.waitMs < minimumWaitMs) {
    throw new Error(
      `[harness-manager] ownership.waitMs (${ownership.waitMs}ms) must exceed ` +
        `ownership.staleAfterMs (${ownership.staleAfterMs}ms) by at least one poll ` +
        `interval (${ownership.pollMs}ms), so at least ${minimumWaitMs}ms: a lock becomes ` +
        `stale-eligible only once its age is STRICTLY past the window, and eligibility is ` +
        `only observed on a poll. A wait that ends at or before that point gives up on a ` +
        `dead holder's lock it was about to be allowed to take, and spends a retry doing it.`,
    );
  }

  if (ownership.staleAfterMs <= maxLockHeldMs) {
    throw new Error(
      `[harness-manager] ownership.staleAfterMs (${ownership.staleAfterMs}ms) must exceed the ` +
        `longest a live attempt can hold the lock (${maxLockHeldMs}ms = the provisioning ` +
        `budget ${provisionBudget}ms + whichever of runTimeoutMs ${runTimeoutMs}ms and the ` +
        `${CHECKOUT_CLEANUP_TIMEOUT_MS}ms to undo a checkout provisioning refused is ` +
        `longer, since a refusal throws before any run): the ` +
        `lock is taken before the checkout is provisioned, so a window sized against the ` +
        `run's deadline alone can elapse while the holder is still inside git. Raise the ` +
        `stale window, lower the deadline, or lower options.provisionTimeoutMs.`,
    );
  }


  return { ownership, maxLockHeldMs };
}

/**
 * Every collection the manager and its phase read, as one mixin.
 * **The widened return type is load-bearing**: inferred, it would narrow
 * `ctx.resources` on every block that lists it.
 */
function createManagerMixin(options: {
  /** The mixin's name: the fixed board's id, or the manager's name when it has none. */
  name: string;
  /** What the follower writes, declared beside the run's own collections. */
  followerResources?: Readonly<Record<string, DeclaredResourceEntry>>;
  /** What the reply poster reads. */
  replyResources?: Readonly<Record<string, DeclaredResourceEntry>>;
  /** The fixed board's ledger collection id — also the accessor the fence reads it under. */
  boardCollectionId: string | undefined;
  /** The fixed board's ledger declaration — the same object the board itself registers. */
  boardCollection: DefinedTaskCollection | undefined;
}): DefinedMixin<
  string,
  Record<string, never>,
  never,
  Record<string, PresetDef>,
  undefined,
  Record<string, DeclaredResourceEntry>
> {
  const { boardCollectionId, boardCollection } = options;
  return defineMixin({
    name: `harness-manager:${options.name}`,
    resources: {
      [RUNS]: runRecordCollection,
      [TASK_RESULTS]: taskResultCollection,
      [HARNESS_USAGE]: harnessUsageCollection,
      [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection,
      [WORKTREES]: worktreesCollection,
      // So the fence reads the live claim off the board row; the board
      // declares the same object, so this is one registration.
      ...(boardCollectionId !== undefined && boardCollection !== undefined
        ? { [boardCollectionId]: boardCollection }
        : {}),
      ...(options.followerResources ?? {}),
      ...(options.replyResources ?? {}),
    },
  });
}


/**
 * Add the pull requests on the run's branch to the session's record, catching
 * one opened other than through the harness. Never throws: a missing or
 * signed-out `gh` is a status note.
 */
async function checkBranchPullRequests(ctx: ManagerContext, host: WorkspaceHost, worktree?: string | null): Promise<void> {
  // Read raw, not through `managerState`: a run that failed before its checkout has none, and that is not an error here.
  const state = ctx.sequencer?.state;
  // One open from the user's own branch is theirs, not the run's.
  if (state?.workspacePath == null || state.branch == null || state.live === true || state.folder != null || !existsSync(state.workspacePath)) return;
  const worktrees = worktreesOf(ctx);
  // `gh` is told the host's pinned repository and never reads the run's checkout.
  const repository = await host
    .pullRequestRepository?.({ cwd: state.workspacePath, baseRef: state.baseRef ?? null, remote: state.remote ?? null })
    .catch(() => undefined);
  const result = await recordBranchPullRequests(ctx, {
    cwd: state.workspacePath,
    branches: [state.branch],
    ...(repository === undefined ? {} : { repository }),
    openedSince: state.openedAt ?? undefined,
    timeoutMs: NETWORK_CALL_TIMEOUT_MS,
    ...(worktree != null && worktrees !== undefined ? { worktree: { collection: worktrees, key: worktree } } : {}),
  });
  if (result.status === "unavailable") {
    ctx.emit.status(`Pull requests on the run's branch were not checked: ${result.reason}`, { transient: false });
  }
}

/** The issue a run's branch leads with, on a claim board only: a fixed board's branch is already named for it. */
function branchIssue(claimBoard: boolean, trackerIssue: string | null | undefined): Pick<RunLocation, "trackerIssue"> {
  return claimBoard && trackerIssue != null ? { trackerIssue } : {};
}

/** Build the manager: one dispatched worker for one mode. */
export function harnessManager(options: ManagerOptions): TaskWorker {
  const {
    boardCollectionId,
    boardCollection,
    ledgers,
    reviewChanges = false,
    landAttempts = 3,
    awaitPullRequests = false,
    onPullRequestRecorded,
    replies,
    issueSpec,
    trackerIssueOf,
    pullRequestOf,
    approveTools = false,
    tenant,
    mode: callerMode,
    workspace,
    runTimeoutMs,
    harnessLabel,
    harnessAccess,
    harness,
    uses: hostUses,
    name = "harness-manager",
  } = options;
  const specOptions = issueSpecOptions(issueSpec);


  if ((boardCollectionId === undefined) !== (boardCollection === undefined)) {
    throw new Error(
      "[harness-manager] give `boardCollectionId` and `boardCollection` together: the fence " +
        "reads the board by the id, and the ask step resolves it from the declaration.",
    );
  }
  if (boardCollectionId === undefined && ledgers === undefined) {
    throw new Error(
      "[harness-manager] give a board: `boardCollectionId` with `boardCollection`, or " +
        "`ledgers` to read each run's board from its claim.",
    );
  }

  // Here, so a name no git ref can carry fails before anything is claimed.
  if (boardCollectionId !== undefined) assertDerivedIdentity("boardCollectionId", boardCollectionId);

  // **Snapshotted**: held by reference, a host could swap the mode after this
  // returns, under rows the runtime guards already accepted.
  const mode: ModeSpec = Object.freeze({ ...callerMode, doneWhen: Object.freeze({ ...callerMode.doneWhen }) });

  // The mode's preconditions; what `validate` learns belongs to this manager.
  const validated = mode.doneWhen.validate?.(workspace);

  // `validated` bound into both hooks by this construction's own closure, so two
  // managers from one `ModeSpec` never see each other's value.
  const runMode: ModeSpec =
    validated === undefined
      ? mode
      : Object.freeze({
          ...mode,
          instructions: (run: PromptRunContext) => mode.instructions({ ...run, validated }),
          doneWhen: Object.freeze({ ...mode.doneWhen, check: (run: CompletionRunContext) => mode.doneWhen.check({ ...run, validated }) }),
        });

  const host: WorkspaceHost = workspace;

  // Checked before anything is claimed, not inside a claimed attempt.
  const idleTimeoutMs = assertPositiveInt("harnessManager's idleTimeoutMs", options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS);
  const branchPrefix = options.branchPrefix === undefined ? undefined : assertBranchPrefix(options.branchPrefix);
  const runCapMs = resolveRunCap("harnessManager's runTimeoutMs", runTimeoutMs);

  // **The run's term is its silence window, not its length**: every event marks
  // the lock live, so the window is the longest a live lock goes unrefreshed.
  const { ownership } = resolveOwnership({
    runTimeoutMs: idleTimeoutMs,
    provisionTimeoutMs: host.provisionTimeoutMs,
    doneTimeoutMs: runMode.doneWhen.timeoutMs,
    ...(options.ownership !== undefined ? { ownership: options.ownership } : {}),
  });

  // **A mixin may not claim the manager's accessors**: its writes would land
  // where no reader looks, or the fence would read unrelated rows.
  const RESERVED_ACCESSORS = new Set([RUNS, TASK_RESULTS, HARNESS_USAGE, ...(boardCollectionId !== undefined ? [boardCollectionId] : [])]);

  /** Refuse a mixin set that claims one of the manager's accessors. */
  const assertClaimsNothingReserved = (
    entries: readonly unknown[],
    when: string,
  ): void => {
    const claimed = [
      ...new Set(
        entries.flatMap((entry) =>
          Object.keys(
            (entry as { resources?: Record<string, unknown> })?.resources ?? {},
          ),
        ),
      ),
    ].filter((key) => RESERVED_ACCESSORS.has(key));
    if (claimed.length === 0) return;
    throw new Error(
      `[harness-manager] a mixin on \`uses\` declares collection(s) ` +
        `${claimed.map((k) => `"${k}"`).join(", ")}, which the manager owns (${when}) — ` +
        `"${RUNS}" is the run record, "${TASK_RESULTS}" the tasks' results, "${HARNESS_USAGE}" is the usage record` +
        (boardCollectionId !== undefined
          ? `, and "${boardCollectionId}" is the board ledger the attempt fence reads`
          : "") +
        `. All ` +
        `are already available to the phase; declaring them again would replace ` +
        `the manager's own.`,
    );
  };

  // Static entries are checked here; dynamic ones, wrapped, when they resolve.
  const staticUses = (hostUses ?? []).filter((e) => typeof e !== "function");
  assertClaimsNothingReserved(staticUses, "declared statically");

  const guardedUses = (hostUses ?? []).map((entry) =>
    typeof entry === "function"
      ? (ctx: never) => {
          const resolved = (entry as (c: never) => unknown)(ctx);
          const list = Array.isArray(resolved) ? resolved : [resolved];
          assertClaimsNothingReserved(list, "returned by a dynamic `uses` entry");
          return resolved;
        }
      : entry,
  ) as typeof hostUses;

  const managerMixin = createManagerMixin({
    name: boardCollectionId ?? `${name}:by-claim`,
    boardCollectionId,
    boardCollection,
    ...(onPullRequestRecorded?.resources !== undefined ? { followerResources: onPullRequestRecorded.resources } : {}),
    ...(replies?.resources !== undefined ? { replyResources: replies.resources } : {}),
  });

  /**
   * The board's rows as the substrate sees them: the ask step's write needs its
   * claim fence, hold and lease. Composed by hand because the board is built
   * from this worker.
   */
  const boardTasks = (ctx: BlockContext): Promise<TaskCollectionRef> => {
    if (boardCollectionId === undefined || boardCollection === undefined) {
      throw new Error("[harness-manager] this manager has no fixed board; its runs read their board from the claim.");
    }
    const collection = resolveResourceCollection(ctx, boardCollectionId);
    if (collection === undefined) {
      throw new Error(
        `[harness-manager] the board ledger "${boardCollectionId}" is not registered on this ` +
          `worker, so its tasks cannot be read or asked a question on.`,
      );
    }
    return getOrCreateTaskCollection({
      ctx,
      backing: "resource",
      collectionId: boardCollectionId,
      collection,
      immutableAssignee: hasFrozenLedgerAssignee(boardCollection),
    });
  };

  /** The board a claim names, through the host's resolver; `undefined` unless it answers with exactly that board. */
  const claimLedger = async (ctx: BlockContext, claim: StateClaim): Promise<TaskCollectionRef | undefined> => {
    const session = claim.session ?? undefined;
    const resolved = await ledgers?.(claim.collectionId, ctx, session);
    if (resolved === undefined) return undefined;
    if (resolved.collectionId !== claim.collectionId || resolved.session !== session) return undefined;
    return resolved;
  };

  /** The run's row as stored now: a steer is another request's write. */
  const committedRow = async (ctx: ManagerContext): Promise<Task | undefined> => {
    const taskId = managerState(ctx.sequencer?.state).taskId;
    if (taskId === null) return undefined;
    const board = await runBoard(ctx);
    return readCommittedTask(board, taskId);
  };

  /** Take this attempt's untaken steers in `takenIn` by request `requestId`, fenced to the claim, then return what `select` reads. */
  const takeSteersFor = async (
    ctx: ManagerContext,
    takenIn: string,
    requestId: string,
    select: (row: Task, takenIn: string) => NonNullable<Task["steers"]>,
  ): Promise<{ steers: ShownSteer[]; taken: TaskSteer[] } | null> => {
    const board = await runBoard(ctx);
    const row = await committedRow(ctx);
    if (row === undefined || !attemptOpen(row)) return { steers: [], taken: [] };
    let taken: readonly string[] = [];
    if (board.takeSteers !== undefined && untakenSteers(row).length > 0) {
      // This run's claim, never one minted from the row: a later turn's steers are its own.
      const claim = ctx.sequencer?.state.ticket ?? null;
      if (claim === null) return null;
      const outcome = await board.takeSteers(row.id, { claim, takenIn, requestId });
      // Declined: the attempt no longer holds the row (claimed again, finished).
      if (outcome.outcome === "declined") return null;
      taken = outcome.taken ?? [];
    }
    const now = board.get(row.id) ?? row;
    return {
      steers: select(now, takenIn).map((steer) => shownSteer(now, steer)),
      // What this take wrote, as the write says: a re-run of the read took none.
      taken: (now.steers ?? []).filter((steer) => taken.includes(steer.id)),
    };
  };

  /** The run's board as the substrate sees it: the one its claim names, or the fixed board. */
  const runBoard = async (ctx: ManagerContext): Promise<TaskCollectionRef> => {
    const claim = ctx.sequencer?.state.claim ?? null;
    if (claim === null) return boardTasks(ctx);
    const board = await claimLedger(ctx, claim);
    if (board === undefined) {
      throw new Error(
        `[harness-manager] the board this run was claimed on (ledger "${claim.collectionId}"` +
          `${claim.session === null ? "" : `, session "${claim.session}"`}) no longer resolves.`,
      );
    }
    return board;
  };

  /**
   * Say on the task which phase of the run this is, through the fenced
   * `reportProgress`, so a replaced attempt's note declines. A failure only
   * warns.
   */
  const notePhase = async (ctx: ManagerContext, statusNote: string): Promise<void> => {
    try {
      const state = ctx.sequencer?.state;
      const claim = state?.ticket ?? null;
      const taskId = managerState(state).taskId;
      if (claim === null || taskId === null) return;
      const board = await runBoard(ctx);
      await board.reportProgress?.(taskId, { statusNote }, { claim });
    } catch (error) {
      console.warn(`[harness-manager] noting the run's phase failed: ${errorText(error)}`);
    }
  };

  /**
   * The attempt identity every run-record write is fenced against. On a claim
   * board the fence reads the row through the resolver and compares its
   * incarnation too.
   */
  const identityOf = (
    ctx: BlockContext,
    state: RunRecordIdentityState | undefined,
  ): AttemptIdentity => {
    const claim = state?.claim ?? null;
    const base = identityFrom(state, claim?.collectionId ?? boardCollectionId!);
    // The task this run's turn belongs to: a task filed again under the same id is another one.
    const incarnationId = state?.ticket?.incarnationId;
    if (claim === null) return incarnationId === undefined ? base : { ...base, incarnationId };
    return {
      ...base,
      readBoardRow: async () => (await claimLedger(ctx, claim))?.get(base.taskId),
      ...(claim.incarnationId !== null ? { incarnationId: claim.incarnationId } : {}),
    };
  };

  /** Where this run's task keeps its result. */
  const resultAt = (state: Pick<ManagerState, "epic">, identity: AttemptIdentity): TaskResultAt => ({
    board: state.epic!,
    taskId: identity.taskId,
    incarnationId: identity.incarnationId ?? null,
  });

  /** The board this task was claimed on: `null` for the fixed board. Refused when this manager can't read it. */
  const claimFrom = (input: z.infer<typeof harnessManagerInputSchema>): StateClaim | null => {
    const named = input.claim;
    if (named === undefined) {
      if (boardCollectionId === undefined) {
        throw new Error(
          `[harness-manager] task ${input.taskId} reached a manager that reads its board from the ` +
            `claim, with no claim on its input. Its entry must hand the manager the gate's claim.`,
        );
      }
      return null;
    }
    if (named.session === undefined && named.collectionId === boardCollectionId) return null;
    if (ledgers === undefined) {
      throw new Error(
        `[harness-manager] task ${input.taskId} was claimed on ledger "${named.collectionId}", and ` +
          `this manager reads only its fixed board "${boardCollectionId}".`,
      );
    }
    return {
      collectionId: named.collectionId,
      session: named.session ?? null,
      incarnationId: named.incarnationId ?? null,
    };
  };

  /**
   * Save the run's kept files, and let them go once saved. A failed save is
   * recorded (`lastSave`) and leaves the files live for the next save point;
   * it answers `false` rather than throwing.
   */
  const saveKeptFiles = async (ctx: ManagerContext): Promise<boolean> => {
    const state = ctx.sequencer?.state;
    const place = state?.place;
    if (place == null || place.filesDir === undefined) return true;
    let error: string | null = null;
    let leftAlone: string[] = [];
    try {
      const report = await host.save(place);
      leftAlone = [...report.conflicts, ...report.contested].map((outcome) => outcome.path);
    } catch (cause) {
      error = errorText(cause);
    }
    if (state?.topic != null && state.taskId != null && state.attempt != null) {
      await fenced(
        writeRunRecord(ctx, identityOf(ctx, state), {
          lastSave: { at: Date.now(), conflicts: leftAlone, error },
        }),
        "the run's kept files were saved",
      );
    }
    if (error !== null) return false;
    await host.release(place);
    await ctx.sequencer!.patchState({ place: null });
    return true;
  };

  /**
   * Hold the run's repository work, where the host holds it: write the pack,
   * switch the record to it, drop the one it named before. Answers `false`
   * when the hold failed, keeping the last good hold on the record; the
   * caller decides whether that fails the attempt.
   */
  const holdWork = async (ctx: ManagerContext): Promise<boolean> => {
    const state = ctx.sequencer?.state;
    const place = state?.place;
    if (place == null || place.holding === undefined) return true;
    const identity = identityOf(ctx, state);
    const previous = state?.held ?? null;
    const recorded = recordedHoldOf(previous);
    const writeHeld = (held: HeldRecord, where: string) =>
      withHoldRetries(
        () => fenced(writeRunRecord(ctx, identity, { held }), where),
        (error) => !(error instanceof HarnessAttemptSuperseded),
      );

    let hold: HeldWork | null;
    try {
      hold = await withHoldRetries(() =>
        host.checkpoint(place, recorded === null ? null : { snapshot: recorded.snapshot, sha256: recorded.sha256, bytes: previous!.bytes ?? 0 }),
      );
    } catch (cause) {
      const failed = failedHeldRecord(previous, identity.attempt, Date.now(), errorText(cause));
      await writeHeld(failed, "a failed hold was recorded");
      await ctx.sequencer!.patchState({ held: failed });
      return false;
    }
    if (hold === null || hold.unchanged) return true;

    // **Switched after the pack is stored, to a new key**: a crash leaves the
    // record on the last good pack, or an orphan, never a gap.
    const held = heldRecordOf(hold, identity.attempt, Date.now());
    await writeHeld(held, "the run's work was held");
    await ctx.sequencer!.patchState({ held });

    // Only the key the record named before, never one that parked the run
    // (kept as evidence). A failed drop leaves an orphan for the sweep.
    if (previous?.key != null && previous.key !== held.key && !previous.parked) {
      await host.dropHeld(place, previous.key).catch(() => undefined);
    }
    return true;
  };

  /** Write where the run's place stands, where the host holds work. */
  const recordPlace = async (ctx: ManagerContext, placeHost: string, placeState: PlaceStatus): Promise<void> => {
    await fenced(
      writeRunRecord(ctx, identityOf(ctx, ctx.sequencer?.state), {
        place: { host: placeHost, state: placeState },
      }),
      `the place was recorded ${placeState}`,
    );
  };

  /**
   * Provision the run's place, writing `place.state` around it: `provisioning`,
   * `lost`/`restoring` as the host reports, then `ready` naming this host.
   * Until ready the record names the last host, so a machine dying mid-rebuild
   * never reads as the live place. Held work that disagrees with the record
   * holds the task on a question for the run's owner.
   */
  const provisionPlace = async (
    ctx: ManagerContext,
    answer: RunSourceAnswer,
    location: RunLocation,
  ): Promise<WorkspacePlace> => {
    const state = managerState(ctx.sequencer?.state);
    const holding = host.holds(answer);
    const recordedHost = state.recordedPlace?.host ?? null;
    const held = recordedHoldOf(state.held);
    // Off, and nothing held: exactly the call the host always got.
    const recorded: RecordedPlace | undefined =
      holding || held !== null
        ? { host: recordedHost, held, remote: state.remote, branch: state.branch, baseRef: state.baseRef }
        : undefined;
    const before = recordedHost ?? (holding ? host.hostId() : null);
    if (holding) await recordPlace(ctx, before!, "provisioning");
    const worktrees = worktreesOf(ctx);
    try {
      const place = await host.provision(answer, {
        ...(worktrees !== undefined
          ? {
              worktrees: {
                collection: worktrees,
                owner: { kind: "run" as const, id: state.taskId ?? placeFor(location).join("/") },
                name: runName(location),
              },
            }
          : {}),
        place: placeFor(location),
        branch: state.branch!,
        ignored: ASK_MARKER_IGNORED,
        // Nothing pinned yet: an attempt that cut the branch may have failed before it recorded where.
        ...(state.remote == null ? { cutUnrecorded: true } : {}),
        // A turn that goes on with this attempt may find its own uncommitted files; a start must find none.
        // Work that changes no code writes nowhere else, where the harness can be held to that.
        ...(answer.kind === "folder" && holds("contained") ? { access: "contained" as const } : {}),
        ...(state.live ? { live: { branch: state.branch!, clean: !state.goesOn } } : {}),
        ...(recorded !== undefined ? { recorded } : {}),
        ...(holding ? { progress: (reported: "lost" | "restoring") => recordPlace(ctx, before!, reported) } : {}),
        onSetup: () => ctx.emit.status(answer.kind === "folder" ? "Setting up the folder…" : "Setting up the worktree…"),
      });
      if (place.setup?.status === "failed") {
        ctx.emit.status(`Setup failed: ${place.setup.tail}`, { transient: false });
      }
      refuseUnusablePlace(place);
      if (holding) await recordPlace(ctx, host.hostId(), "ready");
      return place;
    } catch (cause) {
      if (cause instanceof WorkspaceRefusedError) {
        if (holding) await recordPlace(ctx, before!, "refused").catch(() => undefined);
        throw runRefused(ctx, refusedMessage("host", cause));
      }
      if (cause instanceof HeldWorkMismatchError) await holdOnMismatch(ctx, cause, before);
      throw cause;
    }
  };

  /** Hold the run's task on `question`, through the ask step: the manager's one way to stop for a person. */
  const holdOnQuestion = async (ctx: ManagerContext, question: string): Promise<void> => {
    if ((await askStep(ctx, await runBoard(ctx), question)) === "superseded") {
      throw new HarnessAttemptSuperseded("the run's question held its task");
    }
  };

  /**
   * Ask the run's owner: its held work cannot be used here. The place goes
   * `lost` and the pack is parked so nothing drops it. The log names the field,
   * never the work's contents.
   */
  const holdOnMismatch = async (
    ctx: ManagerContext,
    mismatch: HeldWorkMismatchError,
    placeHost: string | null,
  ): Promise<never> => {
    const state = managerState(ctx.sequencer?.state);
    const identity = identityOf(ctx, state);
    const held = state.held === null ? null : { ...state.held, parked: true };
    await fenced(
      writeRunRecord(ctx, identity, {
        ...(placeHost !== null ? { place: { host: placeHost, state: "lost" as const } } : {}),
        held,
      }),
      "the mismatch was recorded",
    );
    await ctx.sequencer!.patchState({ held });

    await holdOnQuestion(ctx, mismatchQuestion(mismatch.field, state.held?.attempt ?? null));
    console.warn(
      `[harness-manager] run ${identity.topic} (task ${identity.taskId}, attempt ${identity.attempt}): ` +
        `held work does not match its record (${mismatch.field}); its task waits on a question for the run's owner.`,
    );
    throw new HeldOnQuestion(mismatch.field);
  };

  /** Open the row, before the attempt waits for anything. */
  const openRun = handler({
    name: "harness-manager-open-run",
    inputSchema: harnessManagerInputSchema,
    outputSchema: z.void(),
    sequencerStateSchema: managerStateSchema,
    // The host's too: the workspace's run source is asked here.
    uses: [managerMixin, ...(guardedUses ?? [])],
    execute: async (input, ctx) => {
      // **Which board, from the claim, checked against the row first**: the row
      // is the authority, and must be this task, attempt and incarnation, still
      // running.
      let claim = claimFrom(input);
      const board = claim === null ? await boardTasks(ctx) : await claimLedger(ctx, claim);
      if (board === undefined) {
        throw new Error(
          `[harness-manager] task ${input.taskId} was claimed on ledger "${claim!.collectionId}", ` +
            `which this manager's resolver does not answer for at that session.`,
        );
      }
      // **Attempt and turn**: an answered question owes one more turn on the same
      // attempt, so every write presents the gate's ticket for this turn.
      const ticket = heldTicket(ctx, board, input);
      if (claim !== null) {
        const row = board.get(input.taskId);
        const sameIncarnation =
          claim.incarnationId === null || row?.incarnationId === undefined || row.incarnationId === claim.incarnationId;
        if (row === undefined || row.attempts !== input.attempts || !attemptOpen(row) || !sameIncarnation) {
          throw new HarnessAttemptSuperseded("the run was opened (its claim names no live task of this attempt)");
        }
        claim = { ...claim, incarnationId: claim.incarnationId ?? row.incarnationId ?? null };
        assertDerivedIdentity("the claim's ledger id", claim.collectionId);
      }
      const epic = claim === null ? boardCollectionId! : runTaskBoardSegment(claim.collectionId, claim.session ?? undefined);
      // On state first, so a refusal settles under this attempt's own claim.
      await ctx.sequencer!.patchState({
        claim,
        epic,
        taskId: input.taskId,
        attempt: input.attempts,
        ticket,
        goal: input.goal,
        title: input.title?.trim() || null,
        decided: null,
        wake: null,
        wakeNews: null,
        openedAt: Date.now(),
      });

      // A row naming no feature work, or any row on a claim board, is keyed by
      // its task id, so two rows with one payload never share a tree.
      const payload = taskPayload(input, claim === null, trackerIssueOf);
      // A fixed board's payload's own `phase` names the segment its run is keyed by.
      const segment = payload?.phase ?? mode.name;
      // **A follow-up continues its root's run**: same checkout, branch, record
      // and coding session.
      // A durable board reads a finished root by id.
      const followed = board.get(input.taskId)?.followUpOf;
      if (followed !== undefined) await board.load?.([followed]);
      const rootId = followUpRootId({ id: input.taskId, followUpOf: board.get(input.taskId)?.followUpOf }, (other) => board.get(other));
      // **One task of a chain runs at a time.** The claim order normally keeps
      // the others waiting; this is the backstop for a board wired without it.
      const running = chainTaskRunning(board.get(input.taskId) ?? { id: input.taskId, status: "running", input: input.input }, board.list());
      if (running !== undefined) {
        throw new HarnessAttemptFailed(
          `[harness-manager] task ${input.taskId} continues the run of ${rootId}, and ${running.id} is still running ` +
            `in it. Refusing: the two would share one checkout and one coding session. Wire the board's claim ` +
            `order with \`followUpChainClaimOrder()\` so a follow-up waits for its chain unclaimed.`,
        );
      }
      const issue = payload === undefined || claim !== null ? taskIssueSegment(rootId) : payload.issue;
      if (payload !== undefined) {
        assertFeatureRowIdentity(input.taskId, rootId, payload.issue, segment, mode, claim === null);
      }
      // On a claim board it leads the branch, so it is checked as a ref segment.
      const trackerIssue = payload?.issue ?? null;
      if (trackerIssue !== null && claim !== null) {
        try {
          assertSafeSegment("issue", trackerIssue);
        } catch (malformed) {
          throw new HarnessRunRefused((malformed as Error).message, { taskId: input.taskId, ending: "errored" });
        }
      }

      // **A manager serves one tenant**: this is where another's work would run.
      const resolvedTenant = requestTenant(ctx);
      if (resolvedTenant !== tenant) {
        throw new HarnessAttemptFailed(
          `[harness-manager] this conductor serves ${describeTenant(tenant)}; the request resolved ` +
            `to ${describeTenant(resolvedTenant)}. Refusing rather than running one tenant's ` +
            `task in another's workspace.`,
        );
      }

      // **A review needs a host that can hold a wait**, refused before any paid
      // run, which would otherwise complete unreviewed.
      const landOn = input.runSettings?.landOn ?? null;
      if ((reviewChanges || landOn === "pull-request") && requestHostOf(ctx)?.resumeWait === undefined) {
        throw runRefused(
          ctx,
          `[harness-manager] this manager reviews a run's changes (\`reviewChanges\`), which waits for ` +
            `a person, and this host has no durable execution to hold that wait. Turn durable ` +
            `execution on, or turn \`reviewChanges\` off.`,
        );
      }
      // **Nor can an approval**: a held call waits for a person the same way.
      if (approveTools && requestHostOf(ctx)?.resumeWait === undefined) {
        throw runRefused(
          ctx,
          `[harness-manager] this manager asks a person before a run's tool calls (\`approveTools\`), ` +
            `which waits for them, and this host has no durable execution to hold that wait. Turn ` +
            `durable execution on, or turn \`approveTools\` off.`,
        );
      }

      // **On an org board, the run is its starter's** (`./run-owner`); the
      // backstop for a drain not wired with `runOwnerClaimOrder`.
      if (claim !== null || boardCollection!.scope === "org") {
        const principal = runPrincipal(ctx);
        const tasks = await runBoard(ctx);
        const owner = runOwnerOf(tasks.get(input.taskId));
        if (owner === null) {
          await tasks.patchMetadata(input.taskId, {
            [HARNESS_RUN_OWNER_KEY]: runOwnerFor(principal),
          });
        } else if (!isRunOwner(owner, principal)) {
          throw new HarnessAttemptFailed(foreignRunMessage(input.taskId, owner));
        }
      }

      // **One location, three derivations**: the checkout, branch and run topic
      // partition on the same principal and board, so no discriminator reaches
      // one and misses another. The key folds as the task id does.
      const phaseName = assertSafeSegment("mode", segment);
      const topic = runTopic(epic, issue, phaseName);
      const recorded = await readRunRecord(ctx, topic);

      await ctx.sequencer!.patchState({
        issue,
        trackerIssue,
        phase: phaseName,
        topic,
        taskId: input.taskId,
        attempt: input.attempts,
      });

      // **Where the run works**, asked now because the path is named in the
      // prompt before provisioning. A provisioned run keeps its recorded repository.
      try {
        assertPlaceAndHeld(recorded);
      } catch (corrupt) {
        throw new HarnessAttemptFailed((corrupt as Error).message);
      }
      const live = input.runSettings?.workIn === "current-branch";
      // The record's own task, in the incarnation claimed.
      const sameTask =
        recorded !== undefined &&
        recorded.taskId === input.taskId &&
        (recorded.incarnationId == null || ticket.incarnationId == null || recorded.incarnationId === ticket.incarnationId);
      const pinned = {
        remote: recorded?.remote ?? null,
        baseRef: recorded?.baseRef ?? null,
        // The user commits to their branch between tasks, so there each task's work is read from where it began.
        baseCommit: live && !sameTask ? null : (recorded?.baseCommit ?? null),
        baseBranch: recorded?.baseBranch ?? null,
        filesOnly: recorded?.filesOnly ?? null,
      };
      await ctx.sequencer!.patchState({
        ...pinned,
        live,
        landOn,
        folder: null,
        goesOn: sameTask && recorded.attempt === input.attempts && recorded.remote != null,
        place: null,
        recordedPlace: recorded?.place ?? null,
        held: recorded?.held ?? null,
      });
      const inFolder = input.runSettings?.workIn === "temp-folder";
      const project = await host.source(ctx);
      const source = checkoutAnswer(project, pinned, inFolder ? "folder" : live ? "live" : "worktree");
      if (source.kind === "folder") await ctx.sequencer!.patchState({ folder: { project: project.kind === "repo" && isAbsolute(project.repo) ? project.repo : null } });
      if (source.kind === "refused") throw runRefused(ctx, refusedMessage("source", source));
      const pullRequest = await startedPullRequest(ctx, source, recorded, pullRequestOf?.(input.input));
      await ctx.sequencer!.patchState({ pullRequest });
      const answer = onPullRequestBase(source, pinned.remote, pullRequest);
      // Named from the task's title. A recorded run keeps its branch; a new one
      // takes the first spelling the host reserves.
      let location = locationFor(
        {
          principal: runPrincipal(ctx),
          epic,
          issue,
          phase: phaseName,
          ...branchIssue(claim !== null, trackerIssue),
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(branchPrefix !== undefined ? { branchPrefix } : {}),
        },
        live ? null : recorded?.branch,
      );
      // A fresh name must be reserved; an adopted recorded branch need not be, nor one no branch is cut for.
      if (!live && branchFor(location) !== recorded?.branch && host.reserve !== undefined) {
        const reserve = host.reserve;
        const holder = runIdentityKey(location);
        location = await freeRunLocation(location, (candidate) =>
          reserve(answer, { place: placeFor(candidate), branch: branchFor(candidate), holder }),
        );
      }
      const workspacePath = host.locate(answer, { place: placeFor(location) }).cwd;
      // In the repository's own checkout, the branch it is on now, or the one the work began on. On none, the
      // provision refuses it.
      const branch = live
        ? ((pinned.remote !== null ? recorded?.branch : null) ?? (await checkedOutBranch(workspacePath)) ?? "HEAD")
        : branchFor(location);
      await ctx.sequencer!.patchState({ branch });
      await ctx.sequencer!.patchState({ workspacePath });

      // **Read the session the last attempt confirmed, before opening clears it.**
      // **The first claim freezes the run settings**: a record that froze none
      // may name another harness's session, so this attempt starts fresh. A
      // follow-up inherits what its chain froze; its chain is the one it was
      // filed with, never read off the board.
      const chainRoot = chainRootOf({ id: input.taskId, ...(ticket.followUpOf === undefined ? {} : { followUpOf: ticket.followUpOf }) });
      const freezing =
        input.runSettings !== undefined &&
        frozenRunSettingsOf(recorded, { taskId: input.taskId, incarnationId: ticket.incarnationId ?? null, chainRoot }) === undefined;
      const previousSessionId = freezing ? null : (recorded?.sessionId ?? null);
      // **Which run this is**, never reset: the ask marker's second number, so a
      // run never reads an earlier turn's question. Keyed by request, turn and
      // incarnation, since an inline drain can run two turns in one request.
      const runKey = `${ctx.request.identity.id}:${ticket.turn}:${ticket.incarnationId ?? ""}`;
      const run = recorded?.runKey === runKey && recorded.runs != null ? recorded.runs : (recorded?.runs ?? 0) + 1;
      await ctx.sequencer!.patchState({ previousSessionId, run, runModel: input.runSettings?.model ?? null });

      // **This task's requests, kept across its turns**: a pull request is the
      // task's when one of them opened it.
      const requestIds = awaitPullRequests
        ? [
            ...(sameTask ? (recorded.requestIds ?? []).filter((id) => id !== ctx.request.identity.id) : []),
            ctx.request.identity.id,
          ].slice(-MAX_TASK_REQUESTS)
        : undefined;
      // The pull requests an accept landed on, kept across the chain: a follow-up
      // works on its root's branch. The requests and fences stay this task's own.
      // The chain is the one the record names, so a task deleted from the board changes nothing.
      const sameChain = recorded !== undefined && recorded.chainRoot === chainRoot;
      const landedPullRequests = sameTask || sameChain ? (recorded.landedPullRequests ?? []) : [];
      const landedCommit = sameTask || sameChain ? recorded.landedCommit : null;
      // A question's answer and a retry go on with work nobody settled, so they keep where it began.
      const unsettled =
        (sameTask || sameChain) && recorded.outcome !== "succeeded" && recorded.unsettled !== null ? recorded.unsettled : { at: Date.now(), start: null };
      await fenced(
        openRunRecord(
          ctx,
          identityOf(ctx, ctx.sequencer?.state),
          {
            workspacePath,
            branch,
            childSessionId: ctx.session.identity.id,
            run,
            runKey,
            landedPullRequests,
            landedCommit,
            unsettled,
            pullRequest,
            ...(requestIds !== undefined ? { requestIds } : {}),
            // Written on every attempt: a follow-up that names a model runs its chain's settings with that model.
            ...(input.runSettings === undefined ? {} : { frozen: input.runSettings, frozenModels: sameChain ? recorded.frozenModels : {} }),
            chainRoot,
          },
        ),
        "the run record was opened",
      );
    },
  });

  /**
   * The pull request this run works on: the one its record names, or for a run
   * not provisioned yet, the one its task asks for, read from GitHub now. A
   * follow-up works where its chain does, so one that asks for another pull
   * request is refused rather than run on the wrong branch.
   */
  const startedPullRequest = async (
    ctx: ManagerContext,
    source: RunSourceAnswer,
    recorded: Awaited<ReturnType<typeof readRunRecord>>,
    asked: number | undefined,
  ): Promise<ManagerState["pullRequest"]> => {
    if (recorded?.remote != null || recorded?.filesOnly === true) {
      const kept = recorded.pullRequest ?? null;
      if (asked === undefined || asked === kept?.number) return kept;
      const own = [
        ...(recorded.landedPullRequests ?? []).flatMap((key) => pullRequestNumberOfKey(key) ?? []),
        ...(await taskPullRequests(ctx, recorded.requestIds ?? [])).map((pr) => pr.number),
      ];
      if (own.includes(asked)) return kept;
      throw runRefused(
        ctx,
        `[harness-manager] this task continues a run on ${kept === null ? `its own branch, ${recorded.branch}` : `pull request #${kept.number}`}, ` +
          `so it can't work on pull request #${asked}. File a new task for that one.`,
      );
    }
    if (asked === undefined) return null;
    if (source.kind !== "repo" || source.live === true || host.pullRequestStart === undefined) {
      throw runRefused(ctx, `[harness-manager] this task asks to work on pull request #${asked}, and its workspace can't check one out.`);
    }
    try {
      return await host.pullRequestStart(source.repo, asked);
    } catch (cause) {
      if (cause instanceof WorkspaceRefusedError && cause.reason !== "pull-request-unreadable") throw runRefused(ctx, refusedMessage("host", cause));
      throw cause;
    }
  };

  /** Provision the place the run's record and prompt name; refused when the source moved the run since it opened. */
  const provisionRunPlace = async (ctx: ManagerContext): Promise<WorkspacePlace> => {
    const state = managerState(ctx.sequencer?.state);
    const location = locationFor(
      {
        principal: runPrincipal(ctx),
        epic: state.epic!,
        issue: state.issue!,
        phase: state.phase!,
        ...branchIssue(state.claim !== null, state.trackerIssue),
        ...(branchPrefix !== undefined ? { branchPrefix } : {}),
      },
      state.live ? null : state.branch,
    );
    const source = checkoutAnswer(await host.source(ctx), state, state.folder !== null ? "folder" : state.live ? "live" : "worktree");
    if (source.kind === "refused") throw runRefused(ctx, refusedMessage("source", source));
    const answer = onPullRequestBase(source, state.remote, state.pullRequest);
    if (host.locate(answer, { place: placeFor(location) }).cwd !== state.workspacePath) {
      throw new HarnessAttemptFailed(
        `[harness-manager] the run's workspace source changed between opening the run and ` +
          `provisioning it, so the place its prompt names is not where it would work. ` +
          `Stopping before the agent runs.`,
      );
    }
    return provisionPlace(ctx, answer, location);
  };

  /** Refresh the run's worktree row as it settles; its key, or `null`. Never throws: a failure is a status note. */
  const recordRunCheckout = async (ctx: ManagerContext): Promise<string | null> => {
    const state = ctx.sequencer?.state;
    const worktrees = worktreesOf(ctx);
    if (state?.workspacePath == null || state.branch == null || state.live === true || state.folder != null || worktrees === undefined || host.recordCheckout === undefined) return null;
    try {
      const place = placeFor(
        locationFor(
          {
            principal: runPrincipal(ctx),
            epic: state.epic!,
            issue: state.issue!,
            phase: state.phase!,
            ...branchIssue(state.claim !== null, state.trackerIssue),
            ...(branchPrefix !== undefined ? { branchPrefix } : {}),
          },
          state.branch,
        ),
      );
      const read = await host.recordCheckout(
        { place, baseRef: state.filesOnly === true ? null : state.baseRef, baseBranch: state.baseBranch ?? null },
        { worktrees, by: { kind: "run", id: state.taskId ?? place.join("/") } },
      );
      return read === null ? null : worktreeKey(host.hostId(), place);
    } catch (error) {
      ctx.emit.status(`The run's worktree resource was not updated: ${errorText(error)}`, {
        transient: false,
      });
      return null;
    }
  };

  /**
   * Follow the session's recorded pull requests again, for this run's task: a
   * follow ends with the task that made it, so a follow-up would otherwise be
   * deaf to its pull request. Following again rebinds rather than adds. A
   * failure is a status note.
   */
  const refollowSessionPullRequests = async (ctx: ManagerContext): Promise<void> => {
    if (onPullRequestRecorded === undefined) return;
    let prs: Awaited<ReturnType<typeof sessionPullRequestsToFollow>>;
    try {
      prs = await sessionPullRequestsToFollow(ctx);
    } catch {
      return;
    }
    const run = followingRun(ctx);
    for (const pr of prs) {
      try {
        await onPullRequestRecorded(ctx, pr, run);
      } catch (error) {
        ctx.emit.status(`The pull request ${pr.url} is not being followed: ${errorText(error)}`, {
          transient: false,
        });
      }
    }
  };

  /** Build the prompt, then take the checkout last, so nothing before the harness step can leak a held lock. */
  const prepare = handler({
    name: "harness-manager-prepare",
    inputSchema: taskWorkerInputSchema,
    outputSchema: harnessRunInputSchema,
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin, ...(guardedUses ?? [])],
    execute: async (input, ctx): Promise<HarnessRunInput> => {
      const state = managerState(ctx.sequencer?.state);
      // First, so a retried task never shows its last attempt's note while this one provisions.
      const preparing = state.folder !== null ? "Preparing a folder…" : "Preparing worktree…";
      await notePhase(ctx, preparing);
      // The brief's files go to every run. A harness that declares nothing it
      // accepts is refused here, before the checkout is taken.
      const attachments = input.attachments ?? [];
      if (attachments.length > 0 && harnessBlock.accepts === undefined) {
        refuseUnacceptedAttachments("This worker's harness", undefined, attachments);
      }

      // **Two channels**: `feedback` (why the last attempt failed) and `answers`.
      const answers = answeredQuestions(await committedRow(ctx));
      await refollowSessionPullRequests(ctx);

      const run: PromptRunContext = {
        epic: state.epic!,
        issue: state.issue!,
        trackerIssue: state.trackerIssue ?? null,
        ...(state.pullRequest === null ? {} : { pullRequest: state.pullRequest }),
        mode: state.phase!,
        attempt: input.attempts,
        workspacePath: state.workspacePath,
        ...(state.folder === null ? { branch: state.branch! } : { branch: "", folder: state.folder }),
        ...(input.feedback !== undefined ? { feedback: input.feedback } : {}),
        ctx,
        task: {
          goal: input.goal,
          ...(input.title !== undefined ? { title: input.title } : {}),
          ...(input.context !== undefined ? { context: input.context } : {}),
          ...(input.input !== undefined ? { input: input.input } : {}),
          ...(input.deps !== undefined ? { deps: input.deps } : {}),
          ...(input.priorWork !== undefined ? { priorWork: input.priorWork } : {}),
        },
        answers,
        // Named only in the prompt: the harness offers no other seam for a question.
        askMarkerPath: askMarkerPath(state.workspacePath, input.attempts, state.run!),
        ...(replies === undefined ? {} : { replyFolder: replyFolderPath(state.workspacePath, input.attempts, state.run!) }),
        ...(onPullRequestRecorded?.wakesOnFailedCheck !== true || state.folder !== null ? {} : { wakesOnFailedCheck: true as const }),
      };

      // **Bounded**, as `harnessDrainBudgetMs` counts it.
      const prompt = await withDeadline(
        async () => runMode.instructions(run),
        NETWORK_CALL_TIMEOUT_MS,
        `the ${state.phase} mode's instructions`,
      );

      // **Ownership first, then provisioning**, so a displaced attempt can't
      // switch branches between validation and the lock.
      let waited: Promise<void> | undefined;
      const lease = await acquireCheckout(
        state.workspacePath,
        `${input.taskId}#${input.attempts}`,
        ownership,
        Date.now,
        // Cancellation stops the wait: a cancelled attempt must not go on to acquire.
        ctx.signal,
        (holder) => {
          waited = notePhase(ctx, `Waiting for the ${state.folder !== null ? "folder" : "worktree"}, held by ${holder.owner ?? `process ${holder.pid ?? "unknown"}`}`);
        },
      );
      // Back to preparing once the wait is over, after the wait note has landed so it can't overwrite this one.
      if (waited !== undefined) await waited.then(() => notePhase(ctx, preparing));
      // **Persisted immediately**: a crash before this orphans the lock until the
      // stale bound expires.
      await ctx.sequencer!.patchState({
        lockPath: lease.lockPath,
        leaseToken: lease.token,
      });
      // **Under the lease.** The source is asked again on this context, since a
      // collection ref is bound to the context that resolved it.
      const place = await provisionRunPlace(ctx);
      // Where this round's commits start: read before the agent runs, so none of its commits are behind it.
      const roundStart = place.repo === undefined ? null : await headCommit(place.cwd);
      await ctx.sequencer!.patchState({ place, goesOn: true, roundStart });
      // Where the checkout's git lives, for a later talk turn. Written once.
      if (place.repo !== undefined) {
        const identity = identityOf(ctx, ctx.sequencer?.state);
        const record = await readRunRecord(ctx, identity.topic);
        if (record?.repository !== place.repo.clone) {
          await fenced(writeRunRecord(ctx, identity, { repository: place.repo.clone }), "the run's repository was recorded");
        }
        if (record?.unsettled != null && record.unsettled.start === null) {
          await fenced(writeRunRecord(ctx, identity, { unsettled: { ...record.unsettled, start: roundStart } }), "where the run's work starts was recorded");
        }
      }
      // The turn's level is known once the place is; a level the harness doesn't hold gets no run.
      const level = turnAccess(managerState(ctx.sequencer?.state));
      if (level !== undefined && !holds(level)) throw runRefused(ctx, notHeldNote("task", level, harnessLabel));
      // A checkout rebuilt elsewhere has no vendor conversation to continue.
      if (place.origin === "held" || place.origin === "base") {
        await ctx.sequencer!.patchState({ previousSessionId: null });
      }

      // **The repository and base the run started on, pinned on first
      // provision**, so a later source change never moves this run.
      if ((state.remote == null || (state.live && state.baseCommit == null)) && state.filesOnly !== true) {
        const pin =
          place.repo !== undefined
            ? {
                remote: place.repo.remote,
                // The user's own checkout is cut from nothing: its work is what follows the commit it stood on.
                baseRef: place.repo.baseRef ?? (state.live ? "HEAD" : null),
                baseCommit: place.repo.baseCommit ?? null,
                baseBranch: place.repo.baseBranch ?? null,
              }
            : { filesOnly: true };
        await fenced(
          writeRunRecord(ctx, identityOf(ctx, ctx.sequencer?.state), pin),
          "the run's source was recorded",
        );
        await ctx.sequencer!.patchState(pin);
      }

      // Steers: a third channel beside `feedback` and `answers`; answers aren't repeated.
      let news: ShownSteer[] = [];
      const steers =
        (
          await takeSteersFor(ctx, `brief:${ctx.request.identity.id}`, ctx.request.identity.id, (row) => {
            const mine = (row.steers ?? []).filter((steer) => steer.takenBy === row.attempts && !isAnswer(row, steer));
            // What woke this turn's pull-request wait is news on the pull request, under its own lead. When a service
            // woke it, so is what services sent after that: shown apart, a newer result would read as the older one.
            const wokeAt = state.wake === null ? -1 : mine.findIndex((steer) => steer.answers === state.wake);
            const isNews = (steer: TaskSteer, at: number) =>
              wokeAt >= 0 && (at === wokeAt || (at > wokeAt && steer.from === "service" && mine[wokeAt]!.from === "service"));
            news = mine.filter(isNews).map((steer) => shownSteer(row, steer));
            return mine.filter((steer, at) => !isNews(steer, at));
          })
        )?.steers ?? [];
      const restored = heldPromptSection(place, state.held);
      const withRestored = restored === undefined ? prompt : `${prompt}\n\n${restored}`;
      // The issue's spec, read from the checkout just provisioned, every attempt.
      const specSection =
        specOptions === undefined || state.trackerIssue == null
          ? undefined
          : await readIssueSpecSection(place.cwd, state.trackerIssue, specOptions);
      const briefed = specSection === undefined ? withRestored : `${specSection}\n\n${withRestored}`;
      const withSteers = steers.length === 0 ? briefed : `${briefed}\n\n${renderSteers(steers, STEERS_IN_BRIEF)}`;
      const briefPrompt = news.length === 0 ? withSteers : `${withSteers}\n\n${renderSteers(news, state.wakeNews ?? PULL_REQUEST_NEWS)}`;
      return {
        // What a contained run can do, and where its work goes, before anything else.
        prompt: [...(level === "contained" && state.folder === null ? [CONTAINED_LEAD] : []), ...destinationLead(state, await lastLanded(ctx, state)), briefPrompt].join("\n\n"),
        ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
      };
    },
  });

  /**
   * Commit what a contained turn changed and left uncommitted, as the host
   * (`commitTurn`): all of it but the coding tools' own folders
   * ({@link TOOL_FOLDERS}), which their hooks rewrite as a run starts. A
   * checkout it can't commit in safely refuses the run; the changes stay.
   */
  const commitContainedTurn = async (ctx: ManagerContext, state: ManagerState): Promise<void> => {
    // In the user's own checkout nothing tells the run's leftovers from the user's edits, so none is committed.
    if (state.place?.repo === undefined || state.filesOnly === true || state.live) return;
    const message =
      `${state.issue ?? "Task"}: turn ${state.attempt ?? 1} of task ${state.taskId ?? "?"}\n\n` +
      "Committed by the host: the run left these changes uncommitted when its turn ended.";
    try {
      // The run-files rule is written back first: a turn may have rewritten info/exclude (epic D6).
      const made = await commitTurn(state.place, { message, exclude: RUN_FILES_EXCLUDE_RULE, own: (path) => !TOOL_FOLDERS.test(path) });
      if (made.left.length > 0) {
        ctx.emit.status(`Left uncommitted, as a coding tool's own files the run didn't commit: ${made.left.join(", ")}.`, { transient: false });
      }
      if (made.commit !== null) ctx.emit.status(`The host committed this turn's changes (${made.commit.slice(0, 12)}).`, { transient: false });
    } catch (cause) {
      if (cause instanceof WorkspaceRefusedError) throw runRefused(ctx, refusedMessage("host", cause));
      throw cause;
    }
  };

  /**
   * Read the verdict, then decide. **Three outcomes, in this order:**
   *
   * 1. **Succeeded AND this run asked**: hold the task on the question.
   * 2. **Succeeded AND the done-condition holds**: return.
   * 3. **Anything else**: throw.
   *
   * **The question is asked first**: the done-condition is shared by every
   * attempt on the branch, so an earlier attempt's pull request would
   * otherwise drop this question as a silent success. A failed run's question
   * is never asked: nobody would wait on its answer.
   */
  const decide = handler({
    name: "harness-manager-decide",
    // **The neutral contract's fields, and no vendor field.**
    inputSchema: z.object({
      status: z.string(),
      sessionId: z.string().nullable(),
      source: z.string(),
      outcome: z.string().nullable(),
      finalMessage: z.string().nullable(),
      usage: z
        .object({ inputTokens: z.number(), outputTokens: z.number() })
        .nullable(),
      cost: z
        .object({ usd: z.number(), basis: z.string() })
        .nullable(),
      declined: z.array(z.object({ toolName: z.string(), touches: z.string().nullable(), by: z.string() })).optional(),
    }),
    outputSchema: z.null(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin, ...(guardedUses ?? [])],
    execute: async (handle, ctx) => {
      const state = managerState(ctx.sequencer?.state);
      const identity = identityOf(ctx, state);
      const succeeded = handle.status === "completed";
      // A contained run can't commit, so its turn's changes are committed here, before anything reads them.
      if (turnAccess(state) === "contained") await commitContainedTurn(ctx, state);
      if (state.live) {
        const moved = await movedCheckout(state);
        if (moved !== undefined) throw new HarnessAttemptFailed(moved);
        // Only a note, so a tree too large to read says nothing.
        const left = await uncommittedFiles(state.workspacePath).catch(() => []);
        if (left.length > 0) {
          ctx.emit.status(`Uncommitted in ${state.workspacePath}, and left as they are: ${left.join(", ")}.`, { transient: false });
        }
      }
      followRecordedPullRequests(ctx, onPullRequestRecorded, followingRun(ctx));
      await checkBranchPullRequests(ctx, host, await recordRunCheckout(ctx));

      /**
       * The cut every read below starts from, once per settle ({@link effectiveCut}):
       * the base's tip now when the run merged the moved-on base in, so it reads
       * as its pull request would; else the recorded cut, which `baseCommit` keeps.
       */
      let resolvedCut: Promise<string | null> | undefined;
      const settleCut = (): Promise<string | null> =>
        (resolvedCut ??=
          state.filesOnly === true || state.live || host.baseTip === undefined
            ? Promise.resolve(state.baseCommit ?? null)
            : Promise.resolve()
                .then(() => host.baseTip!({ cwd: state.workspacePath, baseRef: state.baseRef, baseBranch: state.baseBranch ?? null }))
                .then(
                  (tip) => effectiveCut(state.workspacePath, state.baseCommit ?? null, tip ?? null),
                  () => state.baseCommit ?? null,
                ));

      /**
       * Refuse a branch any of whose own commits touches `.flow-state/`; the
       * commit it passed, which landing lands or nothing. `null` for a
       * files-only run, which has no branch.
       */
      const refuseFlowStateChanges = async (): Promise<string | null> => {
        if (state.filesOnly === true) return null;
        const head = await headCommit(state.workspacePath);
        const changed = await flowStateChangeProblem(state.workspacePath, head, [state.baseCommit ?? null, await settleCut()]);
        if (changed !== undefined) {
          // The run finished, so its work exists: say where, or the person reads a failed task as nothing done.
          const urls = (await workedPullRequests(ctx, state)).flatMap((pr) => (pr.url === null ? [] : [pr.url]));
          throw new HarnessAttemptFailed(
            `${changed} The run did finish: its work is on branch ${state.branch}, in ${state.workspacePath}` +
              (urls.length === 0 ? "." : `, and on ${urls.join(" and ")}.`),
          );
        }
        return head;
      };

      // FIX-3578.
      /**
       * Whether this round added no commit to a branch whose earlier ones already landed (a follow-up on a merged
       * pull request, a reply on an open one): `head`, the commit the check passed, is where the round started, and
       * it is the commit the task's chain last landed (`landedCommit`), or the base holds it. `landed` is the pull
       * request it landed on when that is this task's own, else `null`. `null` when there is something to land, or it
       * can't be told: the landing goes on, and checks again. Never after "Ask for changes", which is asked again.
       */
      const landedBefore = async (head: string | null): Promise<{ landed: z.infer<typeof landedSchema> | null } | null> => {
        if (head === null || head !== state.roundStart || state.live || state.branch == null || state.landing != null || state.wakeNews !== null) return null;
        if (state.decided?.reviewed === "revise") return null;
        const cwd = state.workspacePath;
        // A commit left on the run's branch by a run that moved its checkout back off it is still to land.
        if ((await branchHead(cwd, state.branch)).tip !== head) return null;
        const record = await readRunRecord(ctx, state.topic!);
        const last = record?.landedCommit;
        if (last?.commit === head) {
          if (last.pullRequest === null) return { landed: null };
          const prs = await waitedPullRequests(ctx, [last.pullRequest]);
          if (prs.length > 0) {
            // Its answer stands over the base's: merged with more on it than landed, the base holds this commit too.
            const reads = await readTaskPullRequests(ctx, prs);
            const pr = "unreadable" in reads ? undefined : reads.read[0];
            if (pr === undefined || !stillLandedOn(pr, head, record?.unsettled?.at ?? null)) return null;
            const own = (await workedPullRequests(ctx, state)).some((worked) => worked.key === pr.key);
            return { landed: own ? landedOnRead(pr, state) : null };
          }
        }
        // An unsettled run (an earlier try, or one before a question) may have put its own commits on the base: a
        // person is asked about those.
        if (record?.unsettled?.start !== head) return null;
        return (await workOnBase(host, cwd, state.baseBranch ?? state.baseRef)) === null ? null : { landed: null };
      };

      /** What this attempt hands back, kept on state for `settle`. */
      const keep = async (
        settle: "asked" | "complete",
        commits: RunCommits,
        checked: string | null,
        checks: CommandCheckResult[] | null = null,
        screenshots: ScreenshotCapture | null = null,
      ): Promise<null> => {
        const output: ManagerOutput = {
          issue: state.issue!,
          phase: state.phase!,
          sessionId: handle.sessionId,
          answer: handle.finalMessage,
          branch: state.filesOnly === true ? null : state.branch!,
          commits: commits.count,
          commitsVerified: commits.verified,
          baseCommit: state.filesOnly === true ? null : state.baseCommit,
          // Kept files are in their collection; a folder's are only there.
          path: state.filesOnly === true && state.folder === null ? null : state.workspacePath,
          review: null,
          landed: null,
          pullRequests: null,
        };
        const before =
          settle === "complete" && (reviewChanges || state.landOn === "pull-request") && commits.verified && commits.count > 0 ? await landedBefore(checked) : null;
        // Read once here, so the review's prompt and data come from state alone.
        const diff: RunDiff | null =
          before === null && reviewChanges && settle === "complete" && state.filesOnly !== true && commits.verified && commits.count > 0
            ? await readRunDiff(state.workspacePath, state.baseRef, await settleCut())
            : null;
        // This round's commits, apart from the branch's earlier ones: only when the round began past the base.
        const round: RunCommits | null =
          diff !== null && state.roundStart != null && state.roundStart !== state.baseCommit
            ? await readRunCommits(state.workspacePath, state.baseRef, await settleCut(), { since: state.roundStart, cut: state.baseCommit, log: true })
            : null;
        if (before !== null) {
          ctx.emit.status("This run committed nothing new, and the branch's earlier commits already landed, so nothing was pushed.", { transient: false });
          // Only a note, so a tree too large to read says nothing.
          const left = (await uncommittedFiles(state.workspacePath).catch(() => [])).filter((path) => !TOOL_FOLDERS.test(path));
          if (left.length > 0) ctx.emit.status(`Uncommitted in ${state.workspacePath}, and left as they are: ${left.join(", ")}.`, { transient: false });
        }
        // So a file's patch read later reads as the review's files did.
        await fenced(writeRunRecord(ctx, identity, { effectiveCut: await settleCut() }), "the cut the run was read against was recorded");
        // A question's run finished nothing, so the last finished run's result stays the task's.
        if (settle === "complete") {
          await keepTaskResult(ctx, resultAt(state, identity), { attempt: identity.attempt, answer: output.answer, branch: output.branch, checks, screenshots });
          const board = await runBoard(ctx);
          await dropEndedTasksScreenshots(ctx, state.epic!, (id) => readCommittedTask(board, id));
        }
        await ctx.sequencer!.patchState({ decided: { settle, output, changes: commits, diff, round, reviewed: null, landed: before?.landed ?? null, closed: false, nothingNew: before !== null, checks, screenshots, checked } });
        return null;
      };
      // A run of kept files alone has no branch, so nothing on one to review: a verified none.
      const commitsOf = (): Promise<RunCommits> =>
        state.filesOnly === true
          ? Promise.resolve({ count: 0, subjects: [], verified: true })
          : settleCut().then((cut) => readRunCommits(state.workspacePath, state.baseRef, cut, { cut: state.baseCommit, log: true }));

      // **`sessionId` is deliberately absent**: `onSession` is its sole writer. A
      // refused resume can return the id sent, and recording it resumes a dead
      // session forever.
      await fenced(
        writeRunRecord(ctx, identity, {
        finalMessage: handle.finalMessage,
        usage: handle.usage,
        costUsd: handle.cost?.usd ?? null,
        childSessionId: ctx.session.identity.id,
        requestId: ctx.request.identity.id,
        }),
        "the verdict was recorded",
      );

      // **Saved before any arm**, whatever the outcome. Work is held first, while
      // the place is in hand: a save lets it go.
      const held = await holdWork(ctx);
      const saved = await saveKeptFiles(ctx);

      // **This run's marker path, never a fixed one**: an earlier run's question
      // file survives on disk and would read as this run asking.
      // Its own question first; else one the run's harness refused with no one asked, which the run obeyed by stopping.
      const question = (await readAskMarker(state.workspacePath, identity.attempt, state.run!)) ?? declinedQuestion(handle.declined);
      // Why the phase's check said not done, when it said (`ModeDoneVerdict.reason`).
      let notDoneReason: string | undefined;

      // ── Arm 1: the verdict did NOT fail AND this run asked ──────────────────
      if (succeeded && question !== undefined) {
        const checked = await refuseFlowStateChanges();
        // Returning normally is the point: the task stays held on the question.
        await holdOnQuestion(ctx, question);
        return keep("asked", await commitsOf(), checked);
      }

      // ── Arm 2: succeeded AND done ──────────────────────────────────────────
      if (succeeded) {
        // **Bounded, and under the checkout's lease again**: a check may run the
        // project's commands in the tree.
        const doneBoundMs = runMode.doneWhen.timeoutMs ?? NETWORK_CALL_TIMEOUT_MS;
        const doneStarted = Date.now();
        const doneLease =
          heldLease(ctx) ??
          (await acquireCheckout(
            state.workspacePath,
            `${identity.taskId}#${identity.attempt}`,
            ownership,
            Date.now,
            AbortSignal.any([ctx.signal, AbortSignal.timeout(doneBoundMs)]),
          ));
        await ctx.sequencer!.patchState({ lockPath: doneLease.lockPath, leaseToken: doneLease.token });
        // **Still the live attempt?** The wait can outlast a reclaim or cancel,
        // so the committed row is read again.
        const rowNow = await committedRow(ctx);
        if (
          rowNow === undefined ||
          !attemptOpen(rowNow) ||
          rowNow.attempts !== identity.attempt ||
          (state.ticket != null && (rowNow.turn ?? 0) !== state.ticket.turn) ||
          // A task deleted and filed again under the same id can be on the same attempt and turn.
          (identity.incarnationId !== undefined && rowNow.incarnationId != null && rowNow.incarnationId !== identity.incarnationId)
        ) {
          releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
          throw new HarnessAttemptSuperseded(`its completion check started (the task is ${rowNow?.status ?? "gone"})`);
        }
        // The lease goes only once the check has stopped or the grace has passed.
        await notePhase(ctx, "Checking the work…");
        const stopCheck = new AbortController();
        const checking = Promise.resolve().then(() =>
          runMode.doneWhen.check({
            epic: state.epic!,
            issue: state.issue!,
            trackerIssue: state.trackerIssue ?? null,
            mode: state.phase!,
            attempt: identity.attempt,
            workspacePath: state.workspacePath,
            ...(state.folder === null ? { branch: state.branch! } : { branch: "", folder: state.folder }),
            // Crossed as reported: "reported nothing" (`null`) is its own fact.
            stopReport: handle.outcome,
            answer: handle.finalMessage,
            baseCommit: state.filesOnly === true ? null : (state.baseCommit ?? null),
            signal: AbortSignal.any([ctx.signal, stopCheck.signal]),
            ctx,
          }),
        );
        let doneAnswer: Awaited<ReturnType<ModeDone["check"]>>;
        try {
          doneAnswer = await withDeadline(
            () => checking,
            Math.max(1, doneBoundMs - (Date.now() - doneStarted)),
            `the ${state.phase} mode's completion check`,
          );
        } catch (error) {
          stopCheck.abort();
          await Promise.race([checking.then(() => undefined, () => undefined), sleepFor(DONE_STOP_GRACE_MS, undefined, { ref: false })]);
          throw error;
        } finally {
          if (!state.live) releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
        }
        const verdict = readVerdict(doneAnswer);
        // A throw before `keep` stores them deletes the screenshots: no review will show them.
        try {
          // **On the record whatever the verdict**, so a failure names the red command.
          if (verdict.checks !== undefined) {
            await fenced(writeRunRecord(ctx, identity, { checks: verdict.checks }), "the checks were recorded");
          }
          notDoneReason = verdict.done ? undefined : verdict.reason;
          if (verdict.done) {
            // **Not completed on files it could not save**: completing is the last
            // save point, so failing makes the retry the next one.
            if (!saved) {
              throw new HarnessAttemptFailed(
                `the ${state.phase} phase is done, but the run's kept files could not be saved, ` +
                  `so it is not completed on work that exists only in its workspace`,
              );
            }
            // **Nor on work held nowhere**: the retry holds it.
            if (!held) {
              throw new HarnessAttemptFailed(
                `the ${state.phase} phase is done, but the run's work could not be held, ` +
                  `so it is not completed on work that exists only on this machine`,
              );
            }
            // After the completion check, which may run the project's commands in the checkout.
            const checked = await refuseFlowStateChanges();
            // Awaited, so a throw inside `keep` reaches the catch.
            return await keep("complete", await commitsOf(), checked, verdict.checks ?? null, verdict.screenshots ?? null);
          }
        } catch (error) {
          await discardScreenshots(ctx, verdict.screenshots);
          throw error;
        }
      }

      // ── Arm 3: anything else, INCLUDING a failed verdict with a question ───
      if (!succeeded) {
        const because = handle.outcome ?? "no result reported";
        throw new HarnessAttemptFailed(
          `the run stopped without finishing: ${because}` +
            (handle.finalMessage === null ? "" : ` — ${handle.finalMessage}`),
        );
      }
      // **Phrasing, not a decision**: names which clean end the check refused.
      const ended =
        handle.outcome === "finished"
          ? "the run finished cleanly"
          : handle.outcome === "stopped-at-limit"
            ? "the run stopped at its limit"
            : `the run terminated normally reporting ${handle.outcome ?? "no terminal result"}`;
      throw new HarnessAttemptFailed(
        `${ended} and the ${state.phase} phase is still not done` +
          (notDoneReason === undefined || notDoneReason.trim() === "" ? "" : `: ${notDoneReason}`),
      );
    },
  });

  /** The one place a failure is written down; it re-throws, so settlement stays the board's. */
  const recordFailure = handler({
    name: "harness-manager-record-failure",
    inputSchema: z.unknown(),
    outputSchema: z.never(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (error: unknown, ctx): Promise<never> => {
      // A failed attempt's owed lines go with it: the next attempt's brief carries every steer.
      owedLines.delete(ctx.request.identity.id);
      // And its held call and spent grants: a retry asks again.
      heldCalls.delete(ctx.request.identity.id);
      spentGrants.delete(ctx.request.identity.id);
      // **Release the tree, whatever failed**: a throw before the agent step never
      // reaches its `onSettled`. Token-guarded, so never a replacement's lock.
      releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));

      // **A failed run keeps what it wrote**; their own failures must not replace
      // the error being unwound.
      await holdWork(ctx).catch(() => undefined);
      await saveKeptFiles(ctx).catch(() => undefined);
      // A failed run's pull requests are still its own.
      followRecordedPullRequests(ctx, onPullRequestRecorded, followingRun(ctx));
      await checkBranchPullRequests(ctx, host, await recordRunCheckout(ctx));

      const reason = errorText(error);
      const state = ctx.sequencer?.state;
      // **A run held on its owner's question is waiting, not failed.**
      if (error instanceof HeldOnQuestion) throw error;
      // A failure before the row was opened has nothing to fence against or clear.
      if (state?.topic != null && state.taskId != null && state.attempt != null) {
        // **The one refusal that is deliberately not read**: this re-throws anyway, and a
        // superseded attempt recording nothing is correct.
        await writeRunRecord(
          ctx,
          identityOf(ctx, state),
          { outcome: "failed", reason },
        );
      }
      throw error;
    },
  });

  /** By request: the call each step was stopped on for approval, and the `once` grants it spent. */
  const heldCalls = new Map<string, HeldToolCall>();
  const spentGrants = new Map<string, Set<number>>();

  /**
   * The `onToolApproval` feed. A call a grant covers is allowed; any other is
   * held and the step stopped through its steer watch. A harness whose stop
   * doesn't wait for its process gets a denial instead, so nothing runs that
   * nobody allowed.
   */
  const askAboutToolCall: HarnessToolApprovalHook = (request, ctx) => {
    const requestId = ctx.request.identity.id;
    const state = managerState(ctx.sequencer?.state);
    const call = heldToolCallOf(request, state.workspacePath);
    const approvals = state.approvals as ManagerState["approvals"];
    const grants = approvals?.grants ?? [];
    const spent = spentGrants.get(requestId) ?? new Set<number>();
    const granted = grants.findIndex((grant, at) => !spent.has(at) && grantMatches(grant, call));
    if (granted >= 0) {
      if (grants[granted]!.scope === "once") {
        spent.add(granted);
        spentGrants.set(requestId, spent);
      }
      return { decision: "allow" };
    }
    const watch = steerWatches.get(requestId);
    if (!stopsOnAbort || watch === undefined) {
      return {
        decision: "deny",
        message:
          `${call.toolName} needs a person's approval, and this run can't be stopped to wait for one ` +
          `(its harness's stop doesn't wait for its process). Go on without it.`,
      };
    }
    // The first held call of a step is the one asked about; a call made while the stop lands waits behind it.
    if (!heldCalls.has(requestId)) {
      heldCalls.set(requestId, call);
      watch.stop();
    }
    return heldToolDecision(call);
  };

  /** Each running step's stops (silence, and the cap when set), and when its checkout lock was last marked live, by request. */
  const harnessStops = runStops(idleTimeoutMs, harnessLabel, runCapMs);
  const lockRefreshedAt = new Map<string, number>();

  /**
   * The level this turn's run is fed: the narrowest of the place's level (as
   * its provision recorded it; a record from before levels reads as none), the
   * harness value's own, and the turn's ask: read-only on the turn a user's
   * words woke after its pull requests merged or closed, as the wake found and
   * the run record keeps for a retry; full on every other turn, which narrows
   * nothing. `undefined` feeds the harness nothing: its own options.
   * Invariant: `wakeNews` is set only on that settled-pull-request path.
   */
  const turnAccess = (state: Readonly<Record<string, unknown>>): HarnessAccess | undefined => {
    const { place, wakeNews } = state as Partial<Pick<ManagerState, "place" | "wakeNews">>;
    return narrowestAccess(place?.access, harnessAccess, wakeNews != null ? "read-only" : "full");
  };

  // **The slot, called once.** Every feed reads or writes MANAGER state, never
  // the block's input: a resolver is handed the context alone, so a model
  // holding the harness as a tool can choose neither where the run writes nor
  // what conversation it continues.
  const harnessBlock = harness({
    // The run edits ITS checkout, and the record of what it touched is keyed
    // there too.
    cwd: (ctx) => managerState(ctx.sequencer?.state).workspacePath,
    // The fence's directory is the checkout itself.
    worktree: (ctx) => managerState(ctx.sequencer?.state).workspacePath,
    // The checkout's git dirs outside it, from the repository the host cut it
    // from and the branch it named, never from the checkout's own `.git` (the
    // run writes that).
    gitDirs: (ctx) => {
      const place = ctx.sequencer?.state.place as WorkspacePlace | null | undefined;
      if (place?.repo == null) return [];
      const dirs = checkoutGitDirs({ repository: place.repo.clone, checkout: place.cwd, branch: place.repo.branch });
      // A sandboxed run handed none can't commit; say why where an operator looks.
      if (dirs.length === 0) console.warn(`[harness-manager] ${place.cwd} is not a worktree of ${place.repo.clone} that can be found, so a sandboxed run there can't write its git.`);
      return dirs;
    },
    // Which session this attempt continues. `null` on attempt 1, and on every
    // attempt after one whose harness named no session — a resume the vendor
    // refused, above all — so a dead id is not re-sent forever.
    resume: ({ sequencer }) => {
      const sessionId = sequencer?.state.previousSessionId;
      return typeof sessionId === "string" ? sessionId : null;
    },
    // The model the task's first claim froze, from manager state and never from the prompt.
    model: (ctx) => (managerState(ctx.sequencer?.state).runModel as HarnessModel | null) ?? undefined,
    // **Fenced like every other write.** A refusal here means a replacement
    // holds the row, and recording this attempt's session onto it would hand
    // the replacement's next attempt a conversation that belongs to a run
    // nobody is waiting on. Stopping is also the right answer for the run
    // itself: it is mid-stream in paid model work on a row it no longer owns.
    onSession: async (sessionId, ctx) => {
      const state = ctx.sequencer?.state as RunRecordIdentityState | undefined;
      await fenced(
        writeRunRecord(ctx, identityOf(ctx, state), { sessionId }),
        "the harness named its session",
      );
    },
    // **Not fenced, unlike `onSession`.** A replaced attempt's window is still
    // a true reading of the pool, and it lands in the run owner's own row, not
    // on the run record a replacement holds. The harness swallows a throw.
    onUsage: async (report, ctx) => {
      await recordHarnessUsage(ctx, report);
    },
    // Held by the step's watch, which hands it each steer the poll takes.
    onSteerable: (steer, ctx) => {
      const watch = steerWatches.get(ctx.request.identity.id);
      if (watch === undefined) return;
      watch.steer = steer;
      if (steer !== null) watch.kick();
    },
    // Each event starts the step's silence window again, and marks
    // the checkout lock live (throttled), so a working run's lock never ages
    // into "stale" under a waiter. See `resolveOwnership` above.
    onEvent: (ctx) => {
      const requestId = ctx.request.identity.id;
      harnessStops.heard(ctx);
      const now = Date.now();
      if (now - (lockRefreshedAt.get(requestId) ?? 0) < LOCK_REFRESH_MS) return;
      const lease = checkoutLeaseFromState(ctx.sequencer?.state);
      if (lease === undefined) return;
      lockRefreshedAt.set(requestId, now);
      refreshCheckout(lease);
    },
    // The step's notes, throttled, onto the task's `statusNote`, and to its stops.
    onActivity: (activity, ctx) => {
      harnessStops.did(ctx, activity);
      const note = progressNoteOf(activity);
      if (note !== null) progressNotes.get(ctx.request.identity.id)?.report(note);
    },
    // The turn's level (`turnAccess`), from the place and never from the prompt.
    access: (ctx) => turnAccess(managerState(ctx.sequencer?.state)),
    // Each call the harness asks about: one a grant of this try
    // covers runs; any other is held, and the step is stopped for it.
    ...(approveTools ? { onToolApproval: askAboutToolCall } : {}),
  });
  /** The host's word, else what the harness declares. */
  const stopsOnAbort = options.stopsOnAbort ?? harnessBlock.stopsOnAbort === true;
  /** The harness's word that it holds a run fed `level`: without it, such a turn runs no harness. */
  const holds = (level: HarnessAccess): boolean => harnessBlock.enforcesAccess?.includes(level) === true;

  /**
   * Each running step's progress notes, by request. Written through
   * the board's `reportProgress` with the claim this run holds, so a replaced
   * attempt's note declines rather than land on its replacement's row; a
   * decline stops that step's notes. Dropped when the step ends, so a step a
   * steer adds starts its own window. Started with the step, from the step's
   * own context, like the steer watch.
   */
  const progressNotes = new Map<string, ProgressNotes>();
  const startProgressNotes = (ctx: ManagerContext): void => {
    progressNotes.get(ctx.request.identity.id)?.stop();
    progressNotes.set(
      ctx.request.identity.id,
      throttledNotes(async (statusNote) => {
        const state = ctx.sequencer?.state;
        const claim = state?.ticket ?? null;
        const taskId = managerState(state).taskId;
        if (claim === null || taskId === null) return false;
        const board = await runBoard(ctx);
        if (board.reportProgress === undefined) return false;
        const outcome = await board.reportProgress(taskId, { statusNote }, { claim });
        return outcome.outcome !== "declined";
      }),
    );
  };
  const stopProgressNotes = (ctx: BlockContext): void => {
    const requestId = ctx.request.identity.id;
    progressNotes.get(requestId)?.stop();
    progressNotes.delete(requestId);
  };

  /** Read the task's pull requests from GitHub, in the run's checkout when it still has one, inside the one network-call bound. */
  const readTaskPullRequests = (ctx: ManagerContext, prs: readonly TaskPullRequest[]) => {
    const path = managerState(ctx.sequencer?.state).workspacePath;
    return readPullRequestStates(ctx, prs, {
      cwd: existsSync(path) ? path : process.cwd(),
      timeoutMs: NETWORK_CALL_TIMEOUT_MS,
    });
  };

  /**
   * **The one place a task's pull requests settle it**, at the
   * settle and on the wake its wait owes: each is read from GitHub, and
   *
   * - **all merged**, or **none open and some merged**: completes, with the
   *   pull requests on the output (a closed one noted by its state);
   * - **all closed without merging**: cancels, with {@link CLOSED_WITHOUT_MERGING};
   * - **any open**, or **unreadable**: holds the task on one external wait
   *   naming them all (a status note says why when it couldn't read them).
   *
   * Returns the output to end the request with. A wake that settles has run
   * no harness: `woken` says so, and the caller ends the chain on it.
   */
  const settleOnPullRequests = async (
    ctx: ManagerContext,
    prs: readonly TaskPullRequest[],
    output: ManagerOutput,
    woken?: { readonly reads: Awaited<ReturnType<typeof readPullRequestStates>> },
  ): Promise<ManagerOutput> => {
    const state = managerState(ctx.sequencer?.state);
    const identity = identityOf(ctx, state);
    // Read once per settle: a wake hands over the read it already made.
    const reads = woken?.reads ?? (await readTaskPullRequests(ctx, prs));
    const verdict = "unreadable" in reads ? "hold" : pullRequestsVerdict(reads.read);
    if ("unreadable" in reads) {
      ctx.emit.status(
        `The task's pull request${prs.length === 1 ? "" : "s"} couldn't be read from GitHub, so it waits on ${prs.length === 1 ? "it" : "them"}: ${reads.unreadable}`,
        { transient: false },
      );
    }
    const settled = {
      ...output,
      pullRequests: "unreadable" in reads ? null : reads.read.map(outputPullRequest),
      landed: "unreadable" in reads ? output.landed : withSettledState(output.landed, reads.read),
    };
    // A wake that settles runs no harness, and its open cleared the session the run confirmed:
    // put it back, so a later message to the finished task still resumes it.
    const confirmed = woken !== undefined ? { sessionId: state.previousSessionId } : {};
    if (verdict === "complete") {
      // A wake that settles here took what it was owed before choosing to: nothing is left owed.
      await fenced(writeRunRecord(ctx, identity, { outcome: "succeeded", reason: null, ...confirmed }), "the run record was completed");
      await dropTaskScreenshots(ctx, resultAt(state, identity), identity.attempt);
      return settled;
    }
    const board = await runBoard(ctx);
    if (verdict === "cancel") {
      if (woken !== undefined) await fenced(writeRunRecord(ctx, identity, confirmed), "the run's session was kept");
      // A person closed the work: a cancel, by the claim holder, which reaches the filer through the task notice.
      const cancelled = await cancelFromTurn(ctx, board, CLOSED_WITHOUT_MERGING);
      if (cancelled.outcome === "declined" && cancelled.reason !== "terminal") {
        throw new HarnessAttemptSuperseded("its pull request was closed without merging");
      }
      await dropTaskScreenshots(ctx, resultAt(state, identity), identity.attempt);
      ctx.emit.status(`The task was cancelled: ${CLOSED_WITHOUT_MERGING}.`, { transient: false });
      return settled;
    }
    // Kept before the wait drops the lease: what a wake that finds them merged completes with.
    await fenced(
      writeRunRecord(ctx, identity, { waitOutput: { attempt: state.attempt!, output: { ...output, pullRequests: null } } }),
      "the task's output was kept for its pull requests",
    );
    const waited = await waitExternally(ctx, board, {
      prompt: pullRequestWaitPrompt(prs),
      title: prs.length === 1 ? "Waiting on its pull request" : "Waiting on its pull requests",
      events: prs.map((pr) => ({ event: PULL_REQUEST_EVENT, key: pr.key })),
    });
    if (!waited.ok) {
      if (waited.reason === "lost-claim" || waited.reason === "not-my-task" || waited.reason === "terminal") {
        throw new HarnessAttemptSuperseded("the task's wait on its pull requests was opened");
      }
      if (waited.reason === "steer-limit") {
        throw new HarnessAttemptFailed(
          `the task's pull request is still open, and the task has taken the most messages it can (${MAX_STEERS}) to wake it again`,
        );
      }
      throw new Error(
        `[harness-manager] the task couldn't wait on its pull requests (${waited.reason}). ` +
          (waited.reason === "no-claim"
            ? "The manager must run as a board's worker, behind its claim gate or drain, so its request holds the task's claim."
            : `The board "${board.collectionId}" keeps no external waits.`),
      );
    }
    // The turn is over and its lease is gone, as after a question.
    currentLeaseRenewal()?.stop();
    ctx.emit.status(pullRequestWaitPrompt(prs), { transient: false });
    return settled;
  };

  /**
   * **The wake a task's pull-request wait owes**, before anything
   * else runs: the turn the wait's release owes reads its pull requests
   * first. Merged or closed, with only outside news on the wake (the pull
   * request's own delivery, a deadline), settles the task here, with no harness
   * run, by ending the chain on {@link SettledOnPullRequests}. Words a person
   * sent run, led by what became of the pull requests, with the harness fed
   * `read-only`, and the settle after the run ends the task; a
   * harness that doesn't list `read-only` in `enforcesAccess` gets no run, and the task
   * settles with a note. A retry of that turn reads what the wake found back
   * from the run record. Open or unreadable goes on, and the
   * wake's words reach the run as its brief. A pass-through
   * unless `awaitPullRequests` is on and this turn is that wake: the row's
   * newest external wait is answered, by a steer this attempt has not taken.
   */
  const pullRequestWake = handler({
    name: `${name}-pull-request-wake`,
    inputSchema: harnessManagerInputSchema,
    outputSchema: z.void(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (_input, ctx) => {
      if (!awaitPullRequests) return;
      const row = await committedRow(ctx);
      const state = managerState(ctx.sequencer?.state);
      const recorded = await readRunRecord(ctx, state.topic!);
      const wait = row === undefined ? undefined : wokenWait(row);
      if (wait === undefined) return;
      // Each wait is woken once: a later turn of the task (a retry) is not its wake. It keeps what
      // the wake found, read back from the record since its own state starts empty, so the woken words stay
      // under the wake's lead and a turn the wake made read-only stays read-only.
      if (recorded?.wokeFor === wait.id) {
        await ctx.sequencer!.patchState({ wake: wait.id, wakeNews: recorded.wakeNews ?? null });
        return;
      }
      await ctx.sequencer!.patchState({ wake: wait.id });
      /** Records the wake and what it found, in one write: a retry reads both back. */
      const woke = (wakeNews: string | null) =>
        fenced(writeRunRecord(ctx, identityOf(ctx, state), { wokeFor: wait.id, wakeNews }), "the wake was recorded");
      const keys = wait.source.closedBy.flatMap((releaser) =>
        releaser.by === "event" && releaser.event === PULL_REQUEST_EVENT ? [releaser.key] : [],
      );
      const prs = await waitedPullRequests(ctx, keys);
      if (prs.length === 0) {
        await woke(null);
        return;
      }
      const kept = recorded?.waitOutput;
      const parsed = kept != null && kept.attempt === state.attempt ? managerOutputSchema.safeParse(kept.output) : undefined;
      const output: ManagerOutput = parsed?.success === true ? parsed.data : outputWithoutRun(state);
      const reads = await readTaskPullRequests(ctx, prs);
      // Open, or unreadable: the wake's words run, with full access, and the run's end comes back to the settle's read.
      if ("unreadable" in reads) {
        await woke(null);
        ctx.emit.status(`The task's pull request couldn't be read from GitHub, so its message goes to the run: ${reads.unreadable}`, {
          transient: false,
        });
        return;
      }
      if (pullRequestsVerdict(reads.read) === "hold") {
        await woke(null);
        return;
      }
      // Words a person sent, or the filer on their behalf, always reach the run, told what became of the pull
      // requests; the settle after it reads them again and ends the task. Only news from outside (the pull
      // request's own merge or close, a deadline) settles here with no run. Everything owed is taken first, in
      // one write, and the choice reads what that write took: a line sent while GitHub was read is never taken
      // with a settle that doesn't answer it. A taken steer is this attempt's, so the brief still shows it.
      const take = await takeSteersFor(ctx, `pull-request-wake:${ctx.request.identity.id}`, ctx.request.identity.id, () => []);
      const now = await committedRow(ctx);
      if (personSpokeOnWake(now === undefined ? undefined : answerOf(now, wait.id), take?.taken ?? [])) {
        // That run is read-only, so a harness that can't hold one there gets no run.
        if (holds("read-only")) {
          const wakeNews = settledPullRequestNews(reads.read);
          await woke(wakeNews);
          await ctx.sequencer!.patchState({ wakeNews });
          return;
        }
        ctx.emit.status(NOT_READ_ONLY_NOTE, { transient: false });
      }
      await woke(null);
      throw new SettledOnPullRequests(await settleOnPullRequests(ctx, prs, output, { reads }));
    },
  });

  /** Ends the chain with the output the wake settled on: the rescue below returns it. */
  const settledOnPullRequests = handler({
    name: `${name}-settled-on-pull-requests`,
    inputSchema: z.unknown(),
    outputSchema: managerOutputSchema,
    execute: (error: unknown) => (error as SettledOnPullRequests).output,
  });

  /**
   * Whether any of the run's work is on the pull request it was started on: a
   * landing put it there, or the pull request's branch, fetched now, has
   * commits the run's branch made since its cut (the run pushed them itself).
   * One that can't be fetched counts, so a merged or closed pull request whose
   * branch is gone still settles the task.
   */
  const reachedStartedPullRequest = async (state: ManagerState & { workspacePath: string }): Promise<boolean> => {
    if (!hasWork(state.decided?.changes)) return false;
    if (state.decided?.landed?.kind === "pull-request") return true;
    const { workspacePath: cwd, baseCommit: cut } = state;
    const tip = await Promise.resolve()
      .then(() => host.baseTip?.({ cwd, baseRef: state.pullRequest!.baseRef }))
      .catch(() => undefined);
    if (tip === undefined || cut == null) return true;
    return (await headInBase(cwd, tip)) !== null || (await mergedBaseOf(cwd, cut, "HEAD", tip)) !== null;
  };

  /**
   * The pull requests the settle waits on. The one the run was started on is
   * left out while none of the run's work is on it (accepted without landing,
   * or the review's deadline passed): its merge would say nothing of this task.
   */
  const settlingPullRequests = async (ctx: ManagerContext, state: ManagerState & { workspacePath: string }): Promise<TaskPullRequest[]> => {
    const prs = await workedPullRequests(ctx, state);
    const started = reviewedPullRequest(state.pullRequest);
    if (state.pullRequest === null || started === null || !prs.some((pr) => pr.key === started.key)) return prs;
    if (!(await reachedStartedPullRequest(state))) return prs.filter((pr) => pr.key !== started.key);
    // The wake its merge owes reads it from the session's record, and a landing recorded its own.
    // No state: a turn after it merged must not write it open again.
    if (state.decided?.landed?.kind !== "pull-request") {
      followRecordedPullRequests(ctx, onPullRequestRecorded, followingRun(ctx));
      await recordLandedPullRequest(ctx, state.pullRequest, null);
    }
    return prs;
  };

  /**
   * Settle what `decide` decided. A task held on the run's question has
   * nothing left to settle. A run that passed its check completes. With
   * `awaitPullRequests`, a run that opened a pull request settles on it
   * instead.
   */
  const settle = handler({
    name: "harness-manager-settle",
    // `null` from the review step; everything here reads state.
    inputSchema: z.null(),
    outputSchema: managerOutputSchema,
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (_input, ctx) => {
      const state = managerState(ctx.sequencer?.state);
      const decision = state.decided!;
      if (decision.settle === "asked") return decision.output;
      const identity = identityOf(ctx, state);
      // Cancelled while it waited for review: the run records nothing more.
      if (decision.reviewed === "cancelled") {
        await dropTaskScreenshots(ctx, resultAt(state, identity), identity.attempt);
        return decision.output;
      }
      // Changes asked for and no step took them (the steer check found none to
      // take): never completed over the request.
      if (decision.reviewed === "revise") {
        throw new HarnessAttemptFailed("the review asked for changes, and no step of this run took them");
      }
      // **A task whose work is a pull request is done when it merges**:
      // a run that opened one settles on it, not on a reading of its last message.
      const prs = awaitPullRequests && !state.live ? await settlingPullRequests(ctx, state) : [];
      // A turn that only answered a person on a merged or closed pull request settles on it.
      if (state.wakeNews !== null && prs.length > 0) {
        return settleOnPullRequests(ctx, prs, { ...decision.output, review: null, landed: decision.landed ?? null });
      }
      const review = decision.reviewed === "accepted" || decision.reviewed === "deadline" ? decision.reviewed : null;
      const output: ManagerOutput = { ...decision.output, review, landed: decision.landed ?? null };
      // A user who closed the task on accept doesn't wait on its pull requests: they stay as they are.
      if (prs.length > 0 && decision.closed !== true) return settleOnPullRequests(ctx, prs, output);
      await fenced(
        writeRunRecord(ctx, identity, { outcome: "succeeded", reason: null }),
        "the run record was completed",
      );
      await dropTaskScreenshots(ctx, resultAt(state, identity), identity.attempt);
      return output;
    },
  });

  /**
   * **The review of a run's changes**, between `decide` and the steer check
   * before the settle; a pass-through unless `reviewChanges` is on. A passed
   * run waits for a person's review when its branch has commits over its base,
   * or when they couldn't be read.
   *
   * A branch with a pull request this task opened is not asked about: its
   * commits are pushed there, where a person reviews them. A failed push asks
   * the person, offering that pull request alone. With `awaitPullRequests`,
   * nor is one whose commits the run already pushed to the open pull request
   * the task waits on.
   * Nor is a run that committed nothing on a branch whose earlier commits landed
   * already: it finishes with its report, and nothing is pushed.
   *
   * - **accepted**: completes the task. A `land` first lands it through the
   *   host (`pull-request` or `merge`), recorded on the output's `landed`; a
   *   failed landing asks the review again with the error.
   * - **revise**: the words become the user's steer, taken into one more step
   *   of the same coding session; a run with no confirmed session fails the try.
   * - **the host's deadline**: completes with `review: "deadline"`.
   * - **cancelled**: nothing more is recorded.
   *
   * The prompt is read from state alone, so a resume reads nothing new.
   */
  // A review step that failed ends its attempt, so its screenshots go. An answer keeps them: the next
  // run's replace them, or the settle deletes them as the task ends.
  const discardRoundScreenshots = handler({
    name: `${name}-review-discard-screenshots`,
    inputSchema: z.any(),
    outputSchema: z.null(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (_input, ctx) => {
      const state = managerState(ctx.sequencer?.state);
      const identity = identityOf(ctx, state);
      await dropTaskScreenshots(ctx, resultAt(state, identity), identity.attempt);
      return null;
    },
  });

  const reviewStep = handler({
    name: `${name}-review`,
    // State-only: `decide` hands on `null` and everything here reads `state.decided`. A review suspended
    // with a judge's verdict as its input, from before the judge was removed, fails this schema when it resumes.
    inputSchema: z.null(),
    outputSchema: z.null(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    hooks: { blockErrored: [discardRoundScreenshots] },
    execute: async (_input, ctx) => {
      const state = managerState(ctx.sequencer?.state);
      const decision = state.decided;
      // The user's own checkout, held through the verdict: a review may wait for days.
      releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
      if ((!reviewChanges && state.landOn !== "pull-request") || decision?.settle !== "complete") return null;
      // A turn that answered a person after the pull request merged or closed has nothing to review;
      // the settle reads the pull request again and ends the task.
      if (state.wakeNews !== null) return null;
      const changes = decision.changes;
      if (changes?.verified === true && changes.count === 0) return null;
      if (decision.nothingNew) return null;
      // Its work already landed (with no review when it went onto an open pull
      // request unasked): a step run again neither lands it nor says so twice.
      if (decision.landed != null) return null;
      // Written only as the step ends, with the landing handed to the run (or
      // none), so a resume that runs this step again reads the state it started on.
      const reviewed = async (
        outcome: "accepted" | "deadline" | "revise" | "cancelled" | null,
        landed: Landed | z.infer<typeof landedSchema> | null = null,
        landing: ManagerState["landing"] = null,
        closed = false,
      ) => {
        return ctx.sequencer!.patchState({ decided: { ...decision, reviewed: outcome, landed, closed }, landing });
      };

      // The ways this host can land this run, as the host says (`landWays`): none where landing
      // can't work, and then the review offers the plain accept. Asked once, so a replay offers the same.
      const probe = async (): Promise<LandHow[]> =>
        // Work in the user's own checkout is on their branch already.
        state.live || host.land === undefined || host.landWays === undefined || decision.output.branch === null || state.branch == null
          ? []
          : (await host.landWays({ cwd: state.workspacePath, branch: state.branch, baseRef: state.baseRef, pullRequest: state.pullRequest?.number ?? null }).catch((): LandHow[] => []))
              // Filed to stay on its branch, it is offered no pull request.
              .filter((way) => state.landOn !== "local-branch" || way !== "pull-request");
      const ways: LandHow[] = ctx.runOnce === undefined ? await probe() : await ctx.runOnce(`review:lands:${state.steerSteps ?? 0}`, probe);
      // **A branch with a pull request open from it lands there, unasked**: its
      // commits are pushed to that pull request, which is where a person reviews them, and
      // neither a second pull request nor a local merge is offered. Only a pull request a
      // person's accept on this task landed on (`landedPullRequests` on its record): one seen
      // on the branch or opened by the coding session may be someone else's, and is never
      // pushed to unasked; the person is asked, and an accept still reuses it. Asked once, as the ways are.
      type Probed = { open: ExistingPullRequest | null; unread: string | null; notOurs: ExistingPullRequest | null };
      const probeOpen = async (): Promise<Probed> => {
        if (host.existingPullRequest === undefined || !ways.includes("pull-request")) return { open: null, unread: null, notOurs: null };
        try {
          // The run's own landed pull requests: one stacked on another's branch is found by them.
          const landed = (await readRunRecord(ctx, state.topic!))?.landedPullRequests ?? [];
          const target = { cwd: state.workspacePath, branch: state.branch!, baseRef: state.baseRef, baseCommit: state.baseCommit, ownPullRequests: landed, pullRequest: state.pullRequest?.number ?? null };
          const open = await host.existingPullRequest(target);
          if (open === null) return { open: null, unread: null, notOurs: null };
          const link = pullRequestRefFromUrl(open.url);
          const ours = link !== null && landed.includes(pullRequestKey(link));
          return ours ? { open, unread: null, notOurs: null } : { open: null, unread: null, notOurs: open };
        } catch (error) {
          return { open: null, unread: errorText(error), notOurs: null };
        }
      };
      const probed =
        ctx.runOnce === undefined ? await probeOpen() : await ctx.runOnce(`review:open-pull-request:${state.steerSteps ?? 0}`, probeOpen);
      // Not knowing is not "none": the feed says so, and the person is asked as without one.
      if (probed.unread !== null) {
        ctx.emit.status(`Couldn't tell whether a pull request is already open from ${state.branch}: ${probed.unread}`, { transient: false });
      }
      // The task's recorded pull requests, each named among what ends the review, so a merge of any reaches it.
      const readRecorded = () => workedPullRequests(ctx, state).catch((): TaskPullRequest[] => []);
      const recorded = ctx.runOnce === undefined ? await readRecorded() : await ctx.runOnce(`review:recorded:${state.steerSteps ?? 0}`, readRecorded);
      // **Work already on the task's open pull request is reviewed there**: the run pushed it itself, so an
      // accept would land nothing, and the settle waits for that pull request to merge or close. Only one the
      // settle waits on (recorded, with `awaitPullRequests`), never over a landing a person already accepted.
      if (awaitPullRequests && state.landing == null && probed.notOurs?.tip === "pushed") {
        const key = reviewedPullRequest(probed.notOurs)?.key;
        if (recorded.some((pr) => pr.key === key)) {
          await reviewed(null);
          return null;
        }
      }
      // One the run opened from a branch it switched to is never pushed to, whoever opened it: the prompt says so.
      if (probed.notOurs !== null && probed.notOurs.unreachable !== true && state.pullRequest === null) {
        ctx.emit.status(
          `Pull request #${probed.notOurs.number} is open from ${probed.notOurs.branch}, but this task didn't open it, so nothing was pushed to it unasked.`,
          { transient: false },
        );
      }
      let onPullRequest = probed.open;
      // The pull request the review names for a user's `pull-request` accept: it goes only
      // there, so it never opens a second one the card didn't offer; one closed since is dropped, and asked again.
      let named = probed.notOurs;
      // **A pull request that already holds the branch's tip, or has commits it lacks, takes no push.**
      // The run pushed its work itself, so a push would do nothing; or the head moved on without it, so a
      // push wouldn't fast-forward. Neither is offered, and nothing is pushed unasked: the person accepts
      // without landing (the pull request is where the work lands) or asks for changes. A local merge is
      // not offered either: it would land the work beside the pull request it is under review on.
      // One open from a branch the run switched to beside its own (`unreachable`) takes no push either:
      // a landing pushes the run's own branch, and would open a second pull request beside it.
      const openTip = (onPullRequest ?? named)?.tip ?? null;
      if (onPullRequest !== null && (openTip === "diverged" || onPullRequest.unreachable === true)) {
        named = onPullRequest;
        onPullRequest = null;
      }
      const noPush = named !== null && (openTip === "pushed" || openTip === "diverged" || named.unreachable === true);
      let lands: LandHow[] = onPullRequest !== null ? ["pull-request"] : noPush ? [] : ways;
      // **Where a person looks at the work**: the task's recorded pull requests, as the settle
      // reads them, and the one open from its branch, whoever opened it; each once. Read once, as the ways are.
      // Only shown on the card: a failed read shows none rather than failing the review.
      const readPullRequests = async (): Promise<ReviewPullRequest[]> => {
        const recorded = await workedPullRequests(ctx, state).catch(() => []);
        // Each read as a pull request's web link and kept in its normalized form, so a card links only to one.
        const links = [...recorded.map((pr) => pr.url), (onPullRequest ?? probed.notOurs)?.url ?? null].flatMap((url) => {
          const ref = url === null ? null : pullRequestRefFromUrl(url);
          return ref === null ? [] : [{ number: ref.number, url: ref.url }];
        });
        return links.filter((pr, i) => links.findIndex((other) => other.url === pr.url) === i);
      };
      const pullRequests =
        ctx.runOnce === undefined ? await readPullRequests() : await ctx.runOnce(`review:pull-requests:${state.steerSteps ?? 0}`, readPullRequests);
      // A branch-open target is host-verified. A recorded URL is tool output: it cannot choose where
      // authenticated gh runs, and must match the checkout's PR and branch before it can affect landing.
      const readWorkPullRequest = async (): Promise<ReviewWorkPullRequest | null> => {
        const target = onPullRequest ?? named;
        const on = target ?? pullRequests.at(-1) ?? null;
        const ref = on === null ? null : pullRequestRefFromUrl(on.url);
        const branch = target?.branch ?? state.branch;
        if (ref === null || state.workspacePath == null || branch == null) return null;
        try {
          const now = await readPullRequest({
            cwd: state.workspacePath,
            number: ref.number,
            // Only a target the workspace host resolved from its pinned remote may name a repository.
            ...(target === null ? {} : { repository: `${ref.owner}/${ref.name}`, host: ref.host }),
            timeoutMs: NETWORK_CALL_TIMEOUT_MS,
          });
          if (pullRequestRefFromUrl(now.url ?? "")?.url !== ref.url) return null;
          // A recorded one may be open from the branch the run switched its checkout to beside its own,
          // as a landing reads it (`switchedBranch`).
          if (target === null && now.branch !== branch && now.branch !== (await switchedBranch({ cwd: state.workspacePath, branch, baseRef: state.baseRef }))) return null;
          return { number: ref.number, url: ref.url, state: now.merged ? "merged" : now.state };
        } catch {
          return target === null ? null : { number: ref.number, url: ref.url, state: null };
        }
      };
      let workPullRequest =
        ctx.runOnce === undefined ? await readWorkPullRequest() : await ctx.runOnce(`review:work-pull-request:${state.steerSteps ?? 0}`, readWorkPullRequest);
      // This round's commits, read by `decide`; `null` when the round is the whole branch, or added
      // nothing, so the card falls back to the branch's commits rather than an empty list.
      const thisRound =
        decision.round?.verified === true && decision.round.count > 0
          ? { commits: decision.round.count, subjects: decision.round.subjects, ...(decision.round.log ? { log: decision.round.log } : {}) }
          : null;
      // A landing the coding session was handed is tried again first, as the
      // person asked it the first time.
      const pending = state.landing ?? null;
      // Whether a person answered this review (a pending landing is one they
      // answered): a landing nobody was asked about records no review.
      let askedPerson = pending !== null && pending.filed !== true;
      // **The task said, when it was filed, that its work goes on a pull request**, so it lands there with nobody
      // asked: opened from its branch, or pushed to the one it started on. One open from the branch that it neither
      // started on nor opened may be someone else's, so there, as after a landing that fails for good, the person is asked.
      // So it is when GitHub couldn't say whether one is open: a landing would push to whichever it then finds.
      const filed =
        state.landOn === "pull-request" &&
        !askedPerson &&
        (state.pullRequest !== null ? named === null || named.number === state.pullRequest.number : named === null && probed.unread === null) &&
        lands.includes("pull-request");
      // The last landing that failed, shown on the review asked again, with a retry.
      let failed: { land: LandHow; message: string } | null = null;
      let attempts: Array<{ land: LandHow; message: string }> = pending?.attempts ?? [];
      let again: HarnessReviewAnswer | null =
        pending !== null && (pending.filed !== true || filed)
          ? { verdict: "accepted", land: pending.land, ...(pending.words !== null ? { words: pending.words } : {}) }
          : onPullRequest !== null || filed
            ? { verdict: "accepted", land: "pull-request" }
            : null;
      // Whether an end of the review already read its pull request still open.
      let releasedOpen = false;
      // Pull requests read closed without merging since the review was first asked: no longer named.
      const closedSince = new Set<string>();
      // As an accept onto a pull request closed since it was named: asked again without it, with every way to land the work.
      const withoutClosed = (number: number) => {
        ctx.emit.status(`Pull request #${number} was closed without merging, so the review is asked again without it.`, { transient: false });
        named = null;
        onPullRequest = null;
        workPullRequest = null;
        lands = ways;
      };
      // What ends the review unanswered: each of the task's pull requests (recorded, or open from the branch and named).
      const endedBy = (reviewedOn: TaskPullRequest | null) => {
        const all = [...recorded, ...(reviewedOn === null ? [] : [reviewedOn])].filter((pr) => !closedSince.has(pr.key));
        const prs = all.filter((pr, i) => all.findIndex((other) => other.key === pr.key) === i);
        return { prs, closedBy: prs.map((pr) => ({ event: PULL_REQUEST_EVENT, key: pr.key })) };
      };
      // What had already landed when the review was first asked. The run held the credentials that
      // push and merge, so a landing from before the card may be its own: only one that appears while the card
      // waits, or that an accept finds, counts. Read from the run's checkout alone: a pull request's merge time says when it merged.
      // On the user's own branch there is no base the work could reach: its own branch would read as one.
      const baseHost = state.live ? {} : host;
      const readLandedAtAsk = async (): Promise<{ inBase: boolean; askedAt: number }> => {
        const cwd = state.workspacePath;
        const askedAt = Date.now();
        return { inBase: cwd != null && (await workOnBase(baseHost, cwd, state.baseBranch ?? state.baseRef)) !== null, askedAt };
      };
      const landedAtAsk = {
        ...(ctx.runOnce === undefined ? await readLandedAtAsk() : await ctx.runOnce(`review:landed-at-ask:${state.steerSteps ?? 0}`, readLandedAtAsk)),
        // The commit the card shows; only it on the base counts as the reviewed work landing, never a checkout moved since.
        reviewed: changes?.log?.[0]?.sha ?? null,
      };
      // Whether the work's pull request is still open: one merged or closed holds nothing more.
      const workOpen = () => workPullRequest !== null && workPullRequest.state !== "merged" && workPullRequest.state !== "closed";
      // Beside the pull request the work is on, a pull-request land is only a push onto the branch-open one
      // that isn't merged or closed (an unread state keeps it); whether that push adds anything is `openPullRequestTip`'s.
      const pullRequestOffered = () => workPullRequest === null || ((onPullRequest ?? named)?.url === workPullRequest.url && workOpen());
      // A local merge only while no pull request holds the work: it would land the work beside that one.
      const mergeOffered = () => (onPullRequest ?? named) === null && !workOpen();
      for (let round = 0; ; round++) {
        let answer: HarnessReviewAnswer;
        if (again !== null) {
          answer = again;
          again = null;
        } else {
        let asked: Awaited<ReturnType<BlockContext["suspendForUser"]>>;
        // The pull request the review names, whose merge or close ends the review unanswered.
        const reviewedOn = reviewedPullRequest(onPullRequest ?? named);
        const ends = endedBy(reviewedOn);
        try {
          asked = await ctx.suspendForUser({
            kind: "review",
            closedBy: ends.closedBy,
            title: failed === null ? "Review the run's changes" : "The accepted changes didn't land",
            prompt:
              (failed === null ? "" : `${landFailedLine(failed, lands.length > 1)}\n\n`) +
              (onPullRequest !== null
                ? `${onPullRequestLine(onPullRequest)}\n\n`
                : named !== null
                  ? `${openPullRequestLine(named, openTip)}\n\n`
                  : "") +
              reviewPrompt(changes, decision.output.branch, decision.diff ?? null, decision.checks ?? null, {
                goal: state.goal ?? null,
                answer: decision.output.answer,
                round: thisRound,
                pullRequests,
              }),
            resumeSchema: harnessReviewAnswerSchema,
            data: {
              branch: decision.output.branch,
              commits: changes?.verified === true ? changes.count : null,
              subjects: changes?.subjects ?? [],
              // Each commit as a timeline draws it; `null` on a decision kept before commits carried one.
              log: changes?.log ?? null,
              // Each changed file's lines, when they were read; `null` when they couldn't be.
              files: decision.diff?.verified === true ? decision.diff.files : null,
              fileCount: decision.diff?.verified === true ? decision.diff.fileCount : null,
              added: decision.diff?.verified === true ? decision.diff.added : null,
              removed: decision.diff?.verified === true ? decision.diff.removed : null,
              checks: decision.checks ?? null,
              // Before and after, references to the user's kept files only, never bytes.
              screenshots: decision.screenshots ?? null,
              lands: lands.filter((land) => (land === "merge" ? mergeOffered() : pullRequestOffered())),
              landFailed: failed,
              // Every try of the last landing, oldest first.
              landAttempts: attempts,
              // What a person decides on, beside the commits.
              goal: state.goal ?? null,
              answer: decision.output.answer,
              pullRequests,
              // The pull request a `pull-request` accept puts the work on, rather than opening one.
              openPullRequest: openPullRequestOf(onPullRequest ?? named),
              // Whether that pull request already holds the work, so the card offers no push that would do nothing.
              openPullRequestTip: (onPullRequest ?? named) === null ? null : openTip,
              // Whether an accept that lands nothing waits on the task's pull requests, so the card offers Close task now only then.
              awaitsPullRequests: awaitPullRequests,
              pullRequest: workPullRequest,
              round: thisRound,
              // The review card reads these fields through reviewDetail: the type keeps writer and reader in step.
            } satisfies ReviewDetail & Record<string, unknown>,
          });
        } catch (error) {
          if (!(error instanceof SuspensionTimeoutError)) throw error;
          await reviewed("deadline");
          return null;
        }
        if (asked.cancelled) {
          // Ended by a pull request's merge or close, or with the work found on its base,
          // with the task still this run's.
          const ended = await reviewEnded(ctx, state, round, ends.prs, reviewedOn, landedAtAsk);
          if (ended !== null && "merged" in ended) {
            ctx.emit.status(`Pull request #${ended.merged.number} was merged, so the review is closed: the work landed there.`, {
              transient: false,
            });
            // Shown as the task's landing: merged in that pull request. Nobody answered, so no accept is recorded.
            await reviewed(null, landedOnRead(ended.merged, state));
            return null;
          }
          if (ended !== null && "inBase" in ended) {
            ctx.emit.status(`The run's commits are already on ${ended.inBase.base}, so the review is closed: the work landed there.`, {
              transient: false,
            });
            await reviewed(null, ended.inBase);
            return null;
          }
          if (ended !== null && "closed" in ended) {
            // No longer named, so none of them ends the review again; asking again for them is no spent retry.
            for (const pr of ended.closed) closedSince.add(pr.key);
            const closedNamed = reviewedOn === null ? undefined : ended.closed.find((pr) => pr.key === reviewedOn.key);
            if (closedNamed !== undefined) withoutClosed(closedNamed.number);
            continue;
          }
          // The card asked again is drawn from this read.
          const work = ended === null || workPullRequest === null ? undefined : ended.reads.find((pr) => pr.url === workPullRequest!.url);
          if (work !== undefined && workPullRequest !== null) workPullRequest = { ...workPullRequest, state: work.state };
          // Still open, or unreadable: asked again, once. A second end that reads open is a cancel's
          // (a stop ended for another reason), so a stop that keeps being ended can't ask forever.
          if (ended !== null && !releasedOpen) {
            releasedOpen = true;
            continue;
          }
          await reviewed("cancelled");
          return null;
        }
        answer = harnessReviewAnswerSchema.parse((asked as { answer: unknown }).answer);
        askedPerson = true;
        // A person's answer starts the landing's tries over.
        attempts = [];
        }
        // An accept of work that reached its base since the review was asked lands nothing more:
        // the review settles on the base, whatever way to land the card offered.
        if (answer.verdict === "accepted") {
          const readBase = () => workLandedSince(baseHost, state.workspacePath ?? null, state.baseBranch ?? state.baseRef ?? null, landedAtAsk);
          const onBase = ctx.runOnce === undefined ? await readBase() : await ctx.runOnce(`review:accept-base:${state.steerSteps ?? 0}:${round}`, readBase);
          if (onBase !== null) {
            ctx.emit.status(`The run's commits are already on ${onBase.base}, so the accept lands nothing more: the work landed there.`, { transient: false });
            await reviewed(askedPerson ? "accepted" : null, { kind: "in-base", ...onBase }, null, answer.close === true);
            return null;
          }
        }
        if (answer.verdict === "accepted" && answer.land === undefined) {
          await reviewed("accepted", null, null, answer.close === true);
          return null;
        }
        if (answer.verdict === "accepted") {
          // The landing onto an open pull request nobody was asked about goes
          // only there: it never opens one, should that pull request be gone.
          const unasked = !askedPerson && !filed;
          const onNamed = !unasked && answer.land === "pull-request" && named !== null;
          // Once per round, so a resume that runs this again doesn't push or merge twice.
          const outcome = await landOnce(ctx, state, decision, answer.land!, `land:${state.steerSteps ?? 0}:${round}`, askedPerson, unasked || onNamed);
          if ("error" in outcome) {
            if ((unasked || onNamed) && outcome.reason === "pull-request-gone") workPullRequest = null;
            // The pull request the review named closed since: asked again without it, so an accept may open one.
            if (onNamed && outcome.reason === "pull-request-gone") named = null;
            // Closed or merged since it was found: the person is offered every way, as without one.
            if (unasked && outcome.reason === "pull-request-gone") {
              onPullRequest = null;
              lands = ways;
            }
            failed = { land: answer.land!, message: outcome.error };
            attempts = [...attempts, failed];
            ctx.emit.status(`${landFailedLine(failed, lands.length > 1)} (try ${attempts.length} of ${Math.max(1, landAttempts)})`, {
              transient: false,
            });
            // **Handed to the coding session** while tries are left, when a run
            // could fix it: the same loop "Ask for changes" uses. A landing
            // nobody was asked about goes to the person instead.
            if (!unasked && attempts.length < landAttempts && !UNFIXABLE_LANDINGS.has(outcome.reason ?? "")) {
              const handed = await handLandingToRun(ctx, state, answer.land!, answer.words ?? null, attempts, !askedPerson);
              if (handed !== null) {
                // "revise" because the run takes one more step through the steer
                // loop; the pending `landing` it carries lands again when that step stops.
                await reviewed("revise", null, handed);
                return null;
              }
            }
            // Asked again with the error and a retry; the feed says so through the review's prompt.
            continue;
          }
          // Work on the base before anybody was asked may be the run's own push there, so a person is asked, as
          // without a landing: a plain accept, since there is nothing left to push. An accept settles on it.
          if (outcome.landed.kind === "in-base" && !askedPerson) {
            ctx.emit.status(landedLine(outcome.landed), { transient: false });
            onPullRequest = null;
            lands = [];
            continue;
          }
          // Kept on the task's record before the review is written as done, so a
          // resume (which skips a done review) never loses it.
          await rememberLanding(ctx, state, outcome.landed, decision.checked);
          await reviewed(askedPerson ? "accepted" : null, outcome.landed);
          ctx.emit.status(landedLine(outcome.landed), { transient: false });
          if (outcome.landed.kind === "pull-request") {
            followRecordedPullRequests(ctx, onPullRequestRecorded, followingRun(ctx));
            await recordLandedPullRequest(ctx, outcome.landed, "open");
          }
          return null;
        }

        // The words, as the user's steer on the row: keyed by this round, so a
        // resume that runs this again adds it once.
        const board = await runBoard(ctx);
        if (board.steer === undefined) {
          throw new Error(`[harness-manager] the board "${board.collectionId}" keeps no steers, so a review can't ask for changes.`);
        }
        const written = await board.steer(state.taskId!, {
          message: answer.words,
          from: "user",
          key: `review:${ctx.request.identity.id}:${state.steerSteps ?? 0}`,
        });
        if (written.outcome === "declined") {
          if (written.reason === "steer-limit") {
            throw new HarnessAttemptFailed(
              `the review asked for changes, and the task has taken the most steers it can (${MAX_STEERS})`,
            );
          }
          throw new HarnessAttemptSuperseded("the review's changes were written");
        }
        if ((await readConfirmedSession(ctx, state.topic!, state.attempt!)) === null) {
          throw new HarnessAttemptFailed(
            `the review asked for changes, and the run's harness confirmed no coding session to continue; ` +
              `the next try takes them: ${answer.words}`,
          );
        }
        await reviewed("revise");
        return null;
      }
    },
  });

  /**
   * What ended an open review unanswered, read once per round so a resume reads
   * the same. `null` when its task ended or another attempt holds it (a cancel,
   * or a stop superseded), which reads as the cancel it is: a cancel never
   * settles as accepted. Otherwise the stop was ended by an event it names
   * (`releaseUserStop`), and what it names is read again:
   *
   * - `merged`: one of `prs` (the task's recorded pull requests, and the one
   *   open from its branch the review names) merged, by GitHub's time, after the
   *   review was first asked (`landedAtAsk`), unless GitHub says its head lacks
   *   the run's head;
   * - `inBase`: the base's tip, as the host fetches it (`baseTip`), holds the
   *   run's head, and didn't when the review was first asked;
   * - `closed`: those of `prs` read closed without merging, `reviewedOn` among
   *   them or not;
   * - otherwise each pull request as read now (`reads`, empty when unreadable),
   *   and the review is asked again.
   */
  const reviewEnded = async (
    ctx: ManagerContext,
    state: ManagerState,
    round: number,
    prs: readonly TaskPullRequest[],
    reviewedOn: TaskPullRequest | null,
    landedAtAsk: { readonly inBase: boolean; readonly askedAt: number; readonly reviewed: string | null },
  ): Promise<
    | null
    | { readonly merged: PullRequestRead }
    | { readonly inBase: InBase }
    | { readonly closed: readonly TaskPullRequest[] }
    | { readonly reads: PullRequestRead[] }
  > => {
    const read = async () => {
      const committed = await committedRow(ctx);
      if (committed === undefined || !attemptOpen(committed) || committed.attempts !== state.attempt) return null;
      const cwd = state.workspacePath;
      let reads: PullRequestRead[] = [];
      if (prs.length > 0) {
        const read = await readTaskPullRequests(ctx, prs);
        if ("unreadable" in read) {
          ctx.emit.status(`The task's pull requests couldn't be read from GitHub, so the review is asked again: ${read.unreadable}`, {
            transient: false,
          });
        } else reads = read.read;
      }
      // The run's head, while its checkout is there to read it from.
      const live = cwd != null && existsSync(cwd) ? cwd : null;
      const runHead = live === null ? null : await headCommit(live);
      for (const pr of reads) {
        // Merged since the review was first asked, by GitHub's time: one with no time to read could be the run's own.
        const mergedAt = pr.mergedAt === null ? Number.NaN : Date.parse(pr.mergedAt);
        if (pr.state !== "merged" || !(mergedAt > landedAtAsk.askedAt)) continue;
        // Asked of GitHub, which has every commit pushed to the pull request: only its "the head lacks the
        // run's head" keeps the review. A head or a run head it can't read settles on the merge.
        const holds =
          pr.head === null || runHead === null
            ? null
            : await commitInPullRequestHead({
                cwd: live ?? process.cwd(),
                repository: pr.repository,
                host: pr.host,
                head: pr.head,
                commit: runHead,
                timeoutMs: NETWORK_CALL_TIMEOUT_MS,
              });
        if (holds !== false) return { merged: pr };
      }
      const onBase = await workLandedSince(state.live ? {} : host, live, state.baseBranch ?? state.baseRef ?? null, landedAtAsk);
      if (onBase !== null) return { inBase: { kind: "in-base" as const, ...onBase } };
      // Named pull requests read closed without merging, read with or without the checkout.
      const closed = prs.filter((pr) => reads.find((read) => read.key === pr.key)?.state === "closed");
      if (closed.length > 0) return { closed };
      return { reads };
    };
    return ctx.runOnce === undefined ? read() : ctx.runOnce(`review:released:${state.steerSteps ?? 0}:${round}`, read);
  };

  /**
   * Keep a landing on the task's record: the commit that landed (`checked`, the only one a landing takes), so a
   * later round still on it lands nothing and the next run's work starts afresh, and a pull request an accept
   * landed on, so a later turn of the task pushes to it unasked. Refused, a later attempt holds the task, and this
   * one stops as any fenced write's does.
   */
  const rememberLanding = async (ctx: BlockContext, state: ManagerState, landed: Landed, checked: string | null): Promise<void> => {
    const link = landed.kind === "pull-request" ? pullRequestRefFromUrl(landed.url) : null;
    if (landed.kind === "pull-request" && link === null) return;
    const key = link === null ? null : pullRequestKey(link);
    const known = (await readRunRecord(ctx, state.topic!))?.landedPullRequests ?? [];
    await fenced(
      writeRunRecord(ctx, identityOf(ctx, state), {
        landedCommit: checked === null ? null : { commit: checked, pullRequest: key },
        unsettled: null,
        ...(key === null || known.includes(key) ? {} : { landedPullRequests: [...known, key] }),
      }),
      "the landing was kept",
    );
  };

  /**
   * Hand a failed landing to the run's coding session: the error and the
   * person's note, written as the user's steer (keyed so a resume writes it
   * once). Answers the landing for the review to keep on state and try again
   * when the step comes back; `null` when it can't be handed (no coding
   * session to continue, or the task takes no more steers): the person is asked.
   */
  const handLandingToRun = async (
    ctx: ManagerContext,
    state: ManagerState,
    land: LandHow,
    words: string | null,
    attempts: Array<{ land: LandHow; message: string }>,
    filed: boolean,
  ): Promise<NonNullable<ManagerState["landing"]> | null> => {
    if ((await readConfirmedSession(ctx, state.topic!, state.attempt!)) === null) return null;
    const board = await runBoard(ctx);
    if (board.steer === undefined) return null;
    const last = attempts[attempts.length - 1]!;
    const what = land === "pull-request" ? "Opening the pull request" : "Merging the branch locally";
    const message = [
      `${what} for this work failed (try ${attempts.length} of ${landAttempts}):`,
      "",
      last.message,
      ...(words !== null && words.trim() !== "" ? ["", `The person's note: ${words.trim()}`] : []),
      "",
      `Find what stops it and fix it here: commit what you change, and keep the work on a branch in this checkout. ` +
        `Don't push or open the pull request yourself. When you stop, it is tried again.`,
    ].join("\n");
    const written = await board.steer(state.taskId!, {
      message,
      from: "user",
      key: `land:${ctx.request.identity.id}:${state.steerSteps ?? 0}`,
    });
    if (written.outcome === "declined") return null;
    ctx.emit.status(
      `Handed to the coding session to fix${words !== null && words.trim() !== "" ? ", with your note" : ""}. It will try again when the session stops.`,
      { transient: false },
    );
    return { land, words, attempts, filed };
  };

  /**
   * Land an accepted run's branch through the host (`WorkspaceHost.land`),
   * once per `key`: what a resume reads is what the first try did. A failure
   * of any kind comes back as its message, for the review asked again; the
   * run's branch and checkout are untouched by it.
   */
  const landOnce = async (
    ctx: BlockContext,
    state: ManagerState & { workspacePath: string },
    decision: NonNullable<ManagerState["decided"]>,
    how: LandHow,
    key: string,
    accepted: boolean,
    onlyExisting = false,
  ): Promise<{ landed: Landed } | { error: string; reason?: string }> => {
    const attempt = async (): Promise<{ landed: Landed } | { error: string; reason?: string }> => {
      try {
        if (host.land === undefined) throw new WorkspaceRefusedError("land-unsupported", "this host can't push or merge a run's branch");
        // The base commit lets the host land the branch the checkout is on when
        // the run moved its work off its own. A pull request open from that
        // branch is pushed to only when an accept on this task landed on it: one seen
        // on the branch or opened by the coding session may be someone else's, as above.
        const ownPullRequests = (await readRunRecord(ctx, state.topic!))?.landedPullRequests ?? [];
        // What lands is the commit settlement checked: a commit made since is refused.
        if (decision.checked === null) {
          throw new WorkspaceRefusedError(
            "decided-before-check",
            "this run's decision was stored before its branch was checked for changes to .flow-state/, so nothing lands. Send it back to the run so it is decided again.",
          );
        }
        const target = { cwd: state.workspacePath, branch: state.branch!, baseRef: state.baseRef, baseCommit: state.baseCommit, ownPullRequests, checkedCommit: decision.checked, pullRequest: state.pullRequest?.number ?? null };
        const landed =
          how === "merge"
            ? await host.land(target, { kind: "merge" })
            : await host.land(target, {
                kind: "pull-request",
                ...pullRequestText(state, decision, accepted, {
                  answer: decision.output.answer,
                  // The repository's own format, as the run's checkout has it; none read is a plain body.
                  template: await readPullRequestTemplate(state.workspacePath).catch(() => null),
                }),
                ...(onlyExisting ? { onlyExisting: true } : {}),
              });
        return { landed };
      } catch (error) {
        return {
          error: errorText(error),
          ...(error instanceof WorkspaceRefusedError ? { reason: error.reason } : {}),
        };
      }
    };
    return ctx.runOnce === undefined ? await attempt() : await ctx.runOnce(key, attempt);
  };

  /**
   * Poll the row while the step runs. A row this attempt no longer holds
   * (cancelled, settled, claimed again) stops the harness at once: its run
   * can record nothing, so it must not go on working, and the lease's own
   * stop comes only at its next renewal. A run that offers a live steer is handed
   * each untaken steer (taken first, so it is taken once); otherwise, with
   * `stopsOnAbort`, the step is stopped (not the request) for it. Without
   * either, the step's own end takes the steer.
   */
  const steerWatches = new Map<string, SteerWatch>();
  const watchForSteers = (ctx: ManagerContext): AbortSignal => {
    const requestId = ctx.request.identity.id;
    const controller = new AbortController();
    const watch: SteerWatch = { stopped: false, timer: undefined, steer: null, handed: 0, polling: false, kick: () => {}, stop: () => {} };
    // The step ended while a poll was mid-read: `stopWatching` dropped this
    // watch, so the poll stops rather than read the row for good.
    const live = () => steerWatches.get(requestId) === watch;
    const stop = () => {
      watch.stopped = true;
      controller.abort(new Error("[harness-manager] stopped for a steer"));
    };
    const schedule = () => {
      if (live() && !controller.signal.aborted && watch.timer === undefined && !watch.polling) {
        watch.timer = setTimeout(() => void poll(), STEER_POLL_MS);
      }
    };
    const poll = async () => {
      watch.timer = undefined;
      watch.polling = true;
      try {
        const state = managerState(ctx.sequencer?.state);
        if (state.taskId === null) return;
        const moved = state.live ? await movedCheckout(state, "while it works") : undefined;
        if (moved !== undefined && live()) {
          watch.failed = moved;
          controller.abort(new HarnessAttemptFailed(moved));
          return;
        }
        const row = await committedRow(ctx);
        if (!live()) return;
        const ours =
          row !== undefined &&
          attemptOpen(row) &&
          row.attempts === state.attempt &&
          // This turn's own row: a later turn of the attempt is another run's.
          (state.ticket == null || (row.turn ?? 0) === state.ticket.turn);
        if (!ours) {
          // Not a steer's stop: the step fails, and the fence refuses whatever it would record.
          controller.abort(new HarnessAttemptSuperseded(`its run ended (the task is ${row?.status ?? "gone"})`));
          return;
        }
        const owed = untakenSteers(row).length > 0;
        // Stopped only once the harness confirmed a session to resume: a stop
        // before that would cost the attempt the steer must not use. A line
        // handed live needs one too, for the step a refusal falls back to.
        const wanted = stopsOnAbort || watch.steer !== null;
        const confirmed = wanted && owed && (await readConfirmedSession(ctx, state.topic!, state.attempt!)) !== null;
        if (!live() || !confirmed) return;
        const steer = watch.steer;
        if (steer !== null) {
          watch.handed += 1;
          // Named by the step too: a request's later step must not read an earlier step's take as its own.
          const takenIn = `live:${requestId}:${state.steerSteps ?? 0}:${watch.handed}`;
          const nextStep = owedFor(requestId);
          const taking = (async () => {
            const take = await takeSteersFor(ctx, takenIn, requestId, (now, id) => steersTakenIn(now, id));
            if (take === null || take.steers.length === 0) return;
            await showTakenSteers(ctx, take.taken);
            // The step ended, or its run withdrew the offer, while the take wrote
            // the row: these lines are the next step's, never dropped.
            if (!live() || watch.steer !== steer) {
              nextStep.lines.set({ steers: take.steers }, "refused");
              return;
            }
            handLive(ctx, steer, take.steers, () => {
              if (stopsOnAbort && live() && !controller.signal.aborted) stop();
            });
          })();
          nextStep.taking.add(taking);
          try {
            await taking;
          } finally {
            nextStep.taking.delete(taking);
          }
          return;
        }
        if (stopsOnAbort) stop();
        return;
      } catch {
        // A read that fails stops nothing: the step's own end takes the steer.
      } finally {
        watch.polling = false;
        // Always: the row is read every poll while a step runs, steer or none, to catch its end.
        schedule();
      }
    };
    watch.kick = schedule;
    watch.stop = () => {
      if (!controller.signal.aborted) stop();
    };
    steerWatches.set(requestId, watch);
    schedule();
    return controller.signal;
  };

  /**
   * Lines a request took for its run that the run didn't take into its turn,
   * owed to its next step. The row has no untake, so these are
   * kept here, beside the row's taken mark: refused lines, and lines still
   * waiting on the run's answer when its step ended.
   */
  const owedLines = new Map<string, OwedLines>();
  const owedFor = (requestId: string): OwedLines => {
    let owed = owedLines.get(requestId);
    if (owed === undefined) {
      owed = { lines: new Map(), taking: new Set() };
      owedLines.set(requestId, owed);
    }
    return owed;
  };

  /**
   * Hand taken steers to the run as one line. **Every exit hands it on or
   * counts it refused, never drops it**: `refused` is owed to the next
   * step; an answer still pending when the step ends is owed too, marked as
   * one the conversation may already hold.
   */
  const handLive = (ctx: BlockContext, steer: HarnessSteer, steers: ShownSteer[], onRefused: () => void): void => {
    const owed = owedFor(ctx.request.identity.id);
    const handed: PendingLine = { steers };
    owed.lines.set(handed, "pending");
    const refused = () => {
      // Settled after the next step already counted it: that step has it.
      if (!owed.lines.has(handed)) return;
      owed.lines.set(handed, "refused");
      onRefused();
    };
    void steer(renderSteers(steers, STEERED_WHILE_RUNNING)).then(
      (answer) => {
        if (answer === "delivered") owed.lines.delete(handed);
        else refused();
      },
      refused,
    );
  };

  /** Take what this request owes its run's next step, in the order its lines were taken, clearing it. */
  const takeOwed = (requestId: string): { steers: ShownSteer[]; maybeHeld: boolean } => {
    const owed = owedLines.get(requestId);
    owedLines.delete(requestId);
    if (owed === undefined) return { steers: [], maybeHeld: false };
    const lines = [...owed.lines];
    owed.lines.clear();
    return {
      steers: lines.flatMap(([line]) => line.steers),
      maybeHeld: lines.some(([, state]) => state === "pending"),
    };
  };

  // A watch that stopped its step stays until the rescue reads it; any other
  // goes when its step ends, so the map holds only steps still running.
  const stopWatching = (ctx: BlockContext): void => {
    const requestId = ctx.request.identity.id;
    const watch = steerWatches.get(requestId);
    if (watch === undefined) return;
    if (watch.timer !== undefined) clearTimeout(watch.timer);
    watch.timer = undefined;
    watch.steer = null;
    if (!watch.stopped && watch.failed === undefined) steerWatches.delete(requestId);
  };

  // The harness step, with what a steer's stop does to it: a step stopped for
  // a steer ends with a marker, not an error, so the request goes on.
  const harnessStep = sequencer({ name: `${name}-harness-step`, inputSchema: z.object({ prompt: z.string() }).passthrough() })
    .step(harnessBlock, {
      // The cancellable-under-a-deadline obligation, met by a primitive core
      // already has: this composes into the block's own signal, which the SDK
      // path forwards into the query's abort controller. The row's watch
      // (a steer's stop, or the task's end) composes in beside it.
      abortSignal: (callbackCtx) => {
        // Step callbacks expose generic sequencer state. These watchers run inside the manager.
        const ctx = callbackCtx as ManagerContext;
        // Before the harness starts recording, so a pull request it opens is followed mid-turn.
        followRecordedPullRequests(ctx, onPullRequestRecorded, followingRun(ctx));
        // A run that goes silent is stopped; one that keeps working runs on
        // until its cap on run time.
        const stop = harnessStops.arm(ctx);
        // Armed for every step: a run may offer a live steer once it starts.
        const steer = watchForSteers(ctx);
        startProgressNotes(ctx);
        return AbortSignal.any([stop, steer]);
      },
      // Fires on every exit from the dispatch — returned, threw, or
      // suspended. The tree is only written by the agent, so releasing the
      // moment it stops is tighter than holding through the verdict; a step
      // the request runs next for a steer takes it again.
      onSettled: (ctx, outcome) => {
        harnessStops.clear(ctx, outcome);
        lockRefreshedAt.delete(ctx.request.identity.id);
        stopWatching(ctx);
        stopProgressNotes(ctx);
        // In the user's own checkout the next run would commit to the same branch, so it is held until this
        // one's commits and checks are read (`decide`), or its attempt fails.
        if ((ctx.sequencer?.state as ManagerState | undefined)?.live !== true) releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
      },
    })
    .rescue([
      {
        block: handler({
          name: `${name}-stopped-for-steer`,
          inputSchema: z.unknown(),
          outputSchema: z.unknown(),
          execute: async (error: unknown, ctx) => {
            const watch = steerWatches.get(ctx.request.identity.id);
            steerWatches.delete(ctx.request.identity.id);
            // A run stopped for silence, or at its cap, failed, in the
            // stop's own words. Not the harness's error, whose cause is the
            // abort: such a run was stopped by no one, and must not read as a stop.
            const fired = harnessStops.takeFired(ctx.request.identity.id);
            if (watch?.failed !== undefined) throw new HarnessAttemptFailed(watch.failed);
            if (watch?.stopped !== true) {
              // A plan turn that wrote and then threw is named, its own error kept beside it.
              const failed = await planWriteFailure(ctx as ManagerContext, fired?.message ?? errorText(error));
              if (failed !== undefined) throw failed;
            }
            if (fired !== undefined && watch?.stopped !== true) throw new HarnessAttemptFailed(fired.message);
            if (watch?.stopped !== true) throw error;
            // Stopped for a held call: it and the grants it spent go on in the step's kept output, not the maps.
            const requestId = ctx.request.identity.id;
            const held = heldCalls.get(requestId);
            if (held !== undefined) {
              const spent = spentGrants.get(requestId);
              heldCalls.delete(requestId);
              spentGrants.delete(requestId);
              return heldStopFrom(held, spent);
            }
            return STOPPED_FOR_STEER;
          },
        }),
      },
    ]);

  /** Take the checkout for another step of this attempt, or keep the one it still holds. */
  const retakeCheckout = async (
    ctx: ManagerContext,
    state: ManagerState & { workspacePath: string },
    patch: { previousSessionId: string; steerSteps?: number },
  ): Promise<void> => {
    const lease = heldLease(ctx) ?? (await acquireCheckout(state.workspacePath, `${state.taskId}#${state.attempt}`, ownership, Date.now, ctx.signal));
    await ctx.sequencer!.patchState({ lockPath: lease.lockPath, leaseToken: lease.token, ...patch });
    // While a person was asked it was let go, and the user may have switched branches since.
    const moved = state.live ? await movedCheckout(state) : undefined;
    if (moved !== undefined) throw new HarnessAttemptFailed(moved);
  };

  /**
   * One more step for a steer, when this attempt still has an
   * untaken steer or the step was stopped for one: it resumes the session
   * this attempt confirmed, with the checkout taken again. None when a step
   * that ended on its own took nothing (the gate's check owes the turn), or
   * no session was confirmed and the step wasn't stopped. Each step takes a
   * steer or follows a stop, so the steer cap bounds them; past it the
   * attempt fails.
   */
  const stepForSteer = async (ctx: ManagerContext, stopped: boolean, afterDecide = false): Promise<{ prompt: string; again: true } | undefined> => {
    const state = managerState(ctx.sequencer?.state);
    const row = await committedRow(ctx);
    // Only this attempt's own row: a task cancelled, finished or claimed again
    // since takes no more steps from this request.
    const ours =
      row !== undefined &&
      attemptOpen(row) &&
      row.attempts === state.attempt &&
      // A later turn of the attempt claimed since is another run's.
      (state.ticket == null || (row.turn ?? 0) === state.ticket.turn);
    // What the run didn't take into its turn: counted here with the untaken
    // steers, so the step's end, a stop and the settle all carry it. A live
    // take still writing the row lands first, or its lines would miss both.
    await Promise.allSettled([...(owedLines.get(ctx.request.identity.id)?.taking ?? [])]);
    const carried = takeOwed(ctx.request.identity.id);
    if (!ours) {
      if (!stopped) return undefined;
      throw new HarnessAttemptFailed(STALE_AFTER_STOP);
    }
    const owed = untakenSteers(row).length > 0 || carried.steers.length > 0;
    if (!owed && !stopped) return undefined;
    const session = await readConfirmedSession(ctx, state.topic!, state.attempt!);
    if (session === null) {
      if (!stopped) return undefined;
      throw new HarnessAttemptFailed(
        `[harness-manager] the run was stopped for a steer, and its harness confirmed no coding session to continue.`,
      );
    }
    const loop = (state.steerSteps ?? 0) + 1;
    if (loop > MAX_STEERS) {
      throw new HarnessAttemptFailed(
        `[harness-manager] the run has already taken ${MAX_STEERS} steps for steers, the most a task's steers can ask for.`,
      );
    }
    const take = await takeSteersFor(ctx, `step:${ctx.request.identity.id}:${loop}`, ctx.request.identity.id, (now, takenIn) => steersTakenIn(now, takenIn));
    if (take === null) {
      if (!stopped) return undefined;
      throw new HarnessAttemptFailed(STALE_AFTER_STOP);
    }
    const steers = [...carried.steers, ...take.steers];
    if (steers.length === 0 && !stopped) return undefined;
    // The steers this take wrote, as lines in the run's session from their senders.
    await showTakenSteers(ctx, take.taken);
    await retakeCheckout(ctx, state, { previousSessionId: session, steerSteps: loop });
    // A step after the verdict for a review's "Ask for changes" starts a new round where the reviewed one
    // ended, so the next review sets the revision's commits apart from the ones already reviewed.
    // A mid-run steer step before the next review doesn't, or the revision's own earlier commits would drop out.
    if (afterDecide && state.decided?.reviewed === "revise" && state.filesOnly !== true) {
      await ctx.sequencer!.patchState({ roundStart: await headCommit(state.workspacePath) });
    }
    // A turn's save points let a place with kept files go (`saveKeptFiles`):
    // the step a steer that came during the verdict adds works in it again,
    // provisioned from what was saved, so its own end saves and holds it too.
    if (state.place == null) await ctx.sequencer!.patchState({ place: await provisionRunPlace(ctx) });
    const lead = (stopped ? STOPPED_LEAD : ARRIVED_LEAD) + (carried.maybeHeld ? MAYBE_HELD_NOTE : "");
    return { prompt: steers.length === 0 ? CONTINUE_AFTER_STOP : renderSteers(steers, lead), again: true };
  };

  /**
   * **A run's tool call, waiting for a person**, after a harness
   * step; a pass-through unless `approveTools` is on and the step was stopped
   * on a held call. The call moves onto the sequencer's state, so a resume
   * after a restart (which runs this step's code again up to the wait) reads
   * it from there, and the run waits as its suspension, which the claim gate
   * mirrors as the task's hold. The answer resumes the session this try
   * confirmed, with the checkout taken again, as a steer's step does:
   *
   * - **a yes** leaves a grant (once, or for the try) the re-issued call passes on;
   * - **a no**, or **the host's deadline**, tells the session it may not, and the run goes on;
   * - **a cancel** resumes nothing: the try ends, recording nothing more.
   *
   * Approval steps go round the steer loop-back, with a bound of their own
   * ({@link MAX_APPROVAL_STEPS}); they take no steer places on the row.
   */
  // Its own step, before the wait: a resume runs the waiting step's code
  // again from the state its earlier steps left, so the held call must be on
  // that state before the step that waits starts.
  const heldCallStep = handler({
    name: `${name}-tool-held`,
    inputSchema: z.unknown(),
    outputSchema: z.unknown(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (value: unknown, ctx) => {
      if (!approveTools) return value;
      const requestId = ctx.request.identity.id;
      // A step stopped for a call hands it on in its output, which a replay on another host reads too.
      const stop = heldStopOf(value);
      const held = stop?.heldForApproval ?? heldCalls.get(requestId);
      const spent = stop === undefined ? spentGrants.get(requestId) : new Set(stop.spentGrants);
      heldCalls.delete(requestId);
      spentGrants.delete(requestId);
      // Past this step, the stop reads as the steer stop it was made through.
      const handOn = stop === undefined ? value : STOPPED_FOR_STEER;
      const approvals = managerState(ctx.sequencer?.state).approvals ?? EMPTY_APPROVALS;
      const grants = approvals.grants.filter((_, at) => spent?.has(at) !== true);
      if (held === undefined && grants.length === approvals.grants.length) return handOn;
      await ctx.sequencer!.patchState({ approvals: { ...approvals, grants, pending: held ?? null } });
      if (held === undefined) return handOn;
      // Nobody waits on a person holding the checkout.
      releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
      // The step's watch, kept by its rescue for the steer check, is the approval's to drop.
      steerWatches.delete(requestId);
      // **A save point, as a turn's end is**: nothing stays live while it
      // waits, so a restart loses none of it. The answer's step works in the
      // place again, provisioned from what was saved.
      const holdOk = await holdWork(ctx);
      const saved = await saveKeptFiles(ctx);
      if (!holdOk || !saved) {
        throw new HarnessAttemptFailed(
          `the run stopped to ask about ${held.toolName}, and its work could not be ${saved ? "held" : "saved"}, ` +
            `so it does not wait on work that exists only on this machine`,
        );
      }
      return handOn;
    },
  });

  /**
   * **The plan-run check, after every turn of a plan harness** (its own level
   * is `read-only`): before a held tool call can suspend the run, a steer can
   * loop into another turn, or the verdict is read. A turn that wrote fails
   * its attempt by name; an errored turn's own words are kept beside it.
   */
  const planTurnCheck = handler({
    name: `${name}-plan-check`,
    inputSchema: z.unknown(),
    outputSchema: z.void(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (value: unknown, ctx) => {
      // The turn's handle, when it ended with one; a stop for a steer or an approval carries none.
      const handle = (value ?? {}) as { status?: unknown; outcome?: string | null; finalMessage?: string | null };
      const failed = await planWriteFailure(
        ctx,
        typeof handle.status === "string" && handle.status !== "completed"
          ? `${handle.outcome ?? "no result reported"}${handle.finalMessage == null ? "" : ` — ${handle.finalMessage}`}`
          : undefined,
      );
      if (failed !== undefined) throw failed;
    },
  });

  /** What a plan harness's turn wrote, as the attempt's failure, or `undefined`. `harnessSaid` is the turn's own error. */
  const planWriteFailure = async (ctx: ManagerContext, harnessSaid: string | undefined): Promise<HarnessAttemptFailed | undefined> => {
    if (harnessAccess !== "read-only") return undefined;
    const state = managerState(ctx.sequencer?.state);
    if (state.filesOnly === true || state.branch == null) return undefined;
    const wrote = await planRunWrote({ workspacePath: state.workspacePath, branch: state.branch, baseCommit: state.baseCommit });
    if (wrote === undefined) return undefined;
    return new HarnessAttemptFailed(`plan run ${wrote}, and a plan run writes nothing.${harnessSaid === undefined ? "" : ` The harness also reported: ${harnessSaid}.`}`);
  };

  const approvalStep = handler({
    name: `${name}-tool-approval`,
    inputSchema: z.unknown(),
    outputSchema: z.unknown(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (value: unknown, ctx) => {
      if (!approveTools) return value;
      let state = managerState(ctx.sequencer?.state);
      const approvals = state.approvals;
      if (approvals?.pending == null) return value;
      const call = approvals.pending;

      const steps = approvals.steps + 1;
      if (steps > MAX_APPROVAL_STEPS) {
        throw new HarnessAttemptFailed(
          `[harness-manager] the run has already been resumed for ${MAX_APPROVAL_STEPS} tool approvals, ` +
            `the most one try takes; it asked again for ${call.toolName}${call.touches === null ? "" : ` (${call.touches})`}.`,
        );
      }
      const session = await readConfirmedSession(ctx, state.topic!, state.attempt!);
      if (session === null) {
        throw new HarnessAttemptFailed(
          `[harness-manager] the run asked to use ${call.toolName}, and its harness confirmed no coding ` +
            `session to continue after an answer.`,
        );
      }

      const asked = await ctx.suspendForUser(toolApprovalStop(call));
      if (asked.cancelled) throw new HarnessAttemptSuperseded("the task was cancelled while its run waited for a tool approval");
      const outcome = toolApprovalOutcome(asked, call);
      await ctx.sequencer!.patchState({
        approvals: {
          pending: null,
          steps,
          grants: outcome.grant === null ? approvals.grants : [...approvals.grants, outcome.grant],
        },
      });

      state = managerState(ctx.sequencer?.state);
      await retakeCheckout(ctx, state, { previousSessionId: session });
      if (state.place == null) await ctx.sequencer!.patchState({ place: await provisionRunPlace(ctx) });
      return { prompt: outcome.prompt, again: true };
    },
  });

  /** After a harness step: one more step for a steer, or the step's handle on to the verdict. */
  const steerNext = handler({
    name: `${name}-steer-next`,
    inputSchema: z.unknown(),
    outputSchema: z.unknown(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (value: unknown, ctx) => {
      // An answered approval already resumes the session: its step goes round as it is.
      if ((value as { again?: unknown } | null)?.again === true) return value;
      // A step that ended on its own after its watch stopped it leaves the watch: it goes here.
      steerWatches.delete(ctx.request.identity.id);
      return (await stepForSteer(ctx, value === STOPPED_FOR_STEER)) ?? value;
    },
  });

  /**
   * Before the settle: a steer that landed while the verdict or
   * this check ran gets one more step too, resuming the session this attempt
   * confirmed. A run whose harness confirmed none gets no step here: the steer
   * stays on the task untaken, and only a board with a late-steer turn of its
   * own gives it a turn; on any other board the task completes over it. A run
   * held on a question settles nothing: its answer's turn takes the steer.
   */
  const steerBeforeSettle = handler({
    name: `${name}-steer-before-settle`,
    inputSchema: z.unknown(),
    outputSchema: z.unknown(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (value: unknown, ctx) => {
      if (managerState(ctx.sequencer?.state).decided?.settle !== "complete") return value;
      return (await stepForSteer(ctx, false, true)) ?? value;
    },
  });

  /**
   * Back to the harness step when a steer step, or an answered approval's
   * step, was granted. Each has its own cap, which fails the attempt first.
   */
  const steerLoop = {
    when: (value: unknown) => (value as { again?: unknown } | null)?.again === true,
    maxIterations: MAX_STEERS + MAX_APPROVAL_STEPS + 1,
  };

  /**
   * **The run's replies, when its turn ends**: after its push or landing,
   * before the settle; a pass-through unless the host hands `replies`. The
   * drafts are read from the checkout (`readReplyDrafts` refuses a link out or
   * an oversized file), removed so a replay never posts twice, and handed to
   * the poster with the task's pull requests: those its landings touched and
   * the one GitHub says is open from the run's branch, never one taken from
   * the run's own output. At most once. A turn that only answers on a merged or
   * closed pull request posts nothing. Never fails the run.
   */
  const postReplies = handler({
    name: `${name}-post-replies`,
    inputSchema: z.unknown(),
    outputSchema: z.void(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerMixin],
    execute: async (_input, ctx) => {
      if (replies === undefined) return;
      const state = managerState(ctx.sequencer?.state);
      if (state.decided?.reviewed === "cancelled" || state.run == null || state.attempt == null) return;
      const say = (line: string) => ctx.emit.status(line, { transient: false });
      try {
        const { attempt, run } = state;
        const read = await readReplyDrafts(state.workspacePath, attempt, run);
        for (const { file, reason } of read.refused) say(`Reply ${file} was not posted: ${reason}.`);
        if (read.drafts.length === 0) return;
        // Taken before it is posted: a replay of this step finds nothing left to post twice.
        await Promise.all(read.drafts.map((draft) => rm(join(replyFolderPath(state.workspacePath, attempt, run), draft.file), { force: true })));
        if (state.wakeNews !== null) {
          for (const draft of read.drafts) say(`Reply to ${draft.link} was not posted: this turn only answers on a pull request that merged or closed, so it can't change GitHub.`);
          return;
        }
        // Never the pull requests the recorder took from the run's own output: the run holds `gh`, so a
        // create against another repository would read as its own. Only the ones a landing opened or pushed
        // to (`landedPullRequests`), and the one GitHub, asked with the pinned remote's `--repo`, says is
        // open from the run's branch. On github.com only: the poster answers github.com's links, keyed without a host.
        const recorded = await readRunRecord(ctx, state.topic!);
        const landed = await waitedPullRequests(ctx, recorded?.landedPullRequests ?? []);
        let open: { host: string; repository: string; number: number } | null = null;
        if (host.existingPullRequest !== undefined && state.branch != null) {
          try {
            const found = await host.existingPullRequest({ cwd: state.workspacePath, branch: state.branch, baseRef: state.baseRef, baseCommit: state.baseCommit, pullRequest: state.pullRequest?.number ?? null });
            // Only from the run's own branch: with it gone, the lookup falls back to whatever branch the
            // checkout is on, and `gh pr list --head` matches by name, so an unrelated pull request's
            // branch checked out here would otherwise count as this task's.
            const ref = found === null || (state.pullRequest === null && found.branch !== state.branch) ? null : pullRequestRefFromUrl(found.url);
            if (ref !== null) open = { host: ref.host, repository: `${ref.owner}/${ref.name}`, number: ref.number };
          } catch (error) {
            say(`Couldn't tell whether a pull request is open from ${state.branch}, so replies go only to one this task landed on: ${errorText(error)}`);
          }
        }
        const prs = [...landed, ...(open === null ? [] : [open])].filter((pr) => pr.host.toLowerCase() === "github.com");
        const task = await committedRow(ctx);
        const outcomes = await replies.post(ctx, read.drafts, {
          pullRequests: [...new Map(prs.map((pr) => [`${pr.repository.toLowerCase()}#${pr.number}`, { repository: pr.repository, number: pr.number }])).values()],
          ...(task === undefined ? {} : { task: { metadata: task.metadata ?? null, steers: task.steers ?? null } }),
        });
        for (const outcome of outcomes) {
          say(outcome.posted !== undefined ? `Replied to ${outcome.link}: ${outcome.posted}` : `Reply to ${outcome.link} was not posted: ${outcome.refused ?? "no reason given"}.`);
        }
      } catch (error) {
        say(`The run's replies were not posted: ${errorText(error)}.`);
      }
    },
  });

  const worker = sequencer({
    name,
    inputSchema: harnessManagerInputSchema,
    outputSchema: managerOutputSchema,
    stateSchema: managerStateSchema,
  })
    .tap(openRun)
    .tap(pullRequestWake)
    .step(prepare)
    .step(harnessStep)
    .tap(planTurnCheck)
    .step(heldCallStep)
    .step(approvalStep)
    .step(steerNext)
    .loopBack(harnessStep.name, steerLoop)
    .step(decide)
    .step(reviewStep)
    .step(steerBeforeSettle)
    .loopBack(harnessStep.name, steerLoop)
    .tap(postReplies)
    .step(settle)
    .rescue([{ when: [SettledOnPullRequests], block: settledOnPullRequests }, { block: recordFailure }]);

  worker.validate();
  return worker;
}

/**
 * A feature row's identity checks: the row's segment is the manager's mode,
 * and, on a
 * fixed board, its id (a follow-up's root's id) is the one its
 * `{ issue, phase }` payload derives. A row with no payload (a task a
 * conversation filed) has neither to check. A row on
 * a board read from the claim is keyed by its own task id, so it has no
 * derived id to match.
 */
function assertFeatureRowIdentity(
  taskId: string,
  // A follow-up continues its root's run, so its root's id is the one checked.
  rootId: string,
  issue: string,
  phaseName: string,
  mode: Pick<ModeSpec, "name">,
  fixedBoard: boolean,
): void {
  const configuredPhase = mode.name;
  // **A manager runs exactly one phase, and it must be the one on the row**,
  // or a row seeded `review` would get implement's prompt and done check and
  // settle as a completed review. Refused here because any route can write a
  // row. **Compared canonically**: `harnessTaskId` folds case, so `IMPLEMENT`
  // and `implement` are the same task.
  if (!sameSegment(phaseName, configuredPhase)) {
    throw new HarnessAttemptFailed(
      `[harness-manager] task ${taskId} is a "${phaseName}" task on a manager ` +
        `configured for "${configuredPhase}". Refusing rather than running ` +
        `${configuredPhase}'s prompt and completion check against it.`,
    );
  }

  // **And the row's ID must be the one its payload derives** (a follow-up's
  // root's id), or two rows with one `{ issue, phase }` would share one tree,
  // branch and run record. A board read from the claim builds those from the
  // task id, so the check applies only to a fixed board.
  if (!fixedBoard) return;
  const canonicalId = harnessTaskId(issue, phaseName);
  if (rootId !== canonicalId) {
    throw new HarnessAttemptFailed(
      `[harness-manager] task ${taskId}${rootId === taskId ? "" : ` (a follow-up of ${rootId})`} carries the payload for ${canonicalId}. ` +
        `Refusing: the checkout, the branch and the run record are all derived from ` +
        `that payload, so a second task under a different id would run the same work ` +
        `in the same tree.`,
    );
  }
}

/**
 * The claim this run holds on `board`'s row: the ticket the claim gate (or the
 * board's drain) stamped on this request when it claimed the turn.
 *
 * Minted from the row only for a manager run with no claim stamped at all,
 * outside any board's worker: there is no claim to carry, and the open's check
 * of the row is all the fence there is. A stamp naming another attempt of this
 * task is a turn that is over.
 */
function heldTicket(
  ctx: BlockContext,
  board: TaskCollectionRef,
  input: { taskId: string; attempts: number },
): TaskClaimTicket {
  const stamped = currentWorkerClaim(ctx);
  if (stamped !== undefined && stamped.collectionId === board.collectionId && stamped.taskId === input.taskId) {
    if (stamped.attempt !== input.attempts) {
      throw new HarnessAttemptSuperseded("the run was opened (its claim is another attempt's)");
    }
    return stamped;
  }
  const row = board.get(input.taskId);
  if (row === undefined) throw new HarnessAttemptSuperseded("the run was opened (its task is gone)");
  return ticketForClaim(board.collectionId, row, board.session);
}

/**
 * Whether `steer` answers one of `row`'s questions for a person: a steer a
 * deadline wrote is a message, not an answer, and so is the one that woke an
 * external wait, which answers no question.
 */
function isAnswer(row: Pick<Task, "holds">, steer: Pick<TaskSteer, "answers" | "from">): boolean {
  if (steer.answers === undefined || steer.from === "board") return false;
  const hold = row.holds?.find((h) => h.id === steer.answers);
  return hold !== undefined && isOwnHold(hold) && !isExternalHold(hold);
}

/**
 * The external wait `row`'s release owes this turn for: the
 * newest of its own holds, when that is an external wait a steer answered. A
 * question asked after it is newer, and its answer's turn is the question's.
 */
function wokenWait(row: Task): OwnHold | undefined {
  const newest = (row.holds ?? []).filter(isOwnHold).at(-1);
  return newest !== undefined && isExternalHold(newest) && answerOf(row, newest.id) !== undefined ? newest : undefined;
}

/** The most requests a run record keeps for its task (`requestIds`): the oldest go first. */
const MAX_TASK_REQUESTS = 64;

/**
 * Ends the manager's chain once a wake settled its task on its pull requests,
 * with no harness run: the chain's rescue returns `output`.
 */
class SettledOnPullRequests extends Error {
  constructor(readonly output: ManagerOutput) {
    super("[harness-manager] the task settled on its pull requests, with no harness run");
    this.name = "SettledOnPullRequests";
  }
}

/** A pull request as the output carries it. */
function outputPullRequest(read: PullRequestRead): NonNullable<ManagerOutput["pullRequests"]>[number] {
  return { url: read.url, number: read.number, title: read.title, state: read.state };
}

/**
 * The output a wake settles with when the turn that held kept none (a record
 * from before it was kept): the run's place, and nothing it reported.
 */
function outputWithoutRun(state: ManagerState): ManagerOutput {
  return managerOutputSchema.parse({
    issue: state.issue,
    phase: state.phase,
    sessionId: state.previousSessionId,
    answer: null,
    branch: state.branch,
    commits: 0,
    commitsVerified: false,
    baseCommit: state.baseCommit,
    path: state.workspacePath,
  });
}

/**
 * The task's answered questions, oldest first, each with its answer: what a
 * phase's prompt builder is handed as `answers`. Read from the row, the one
 * place a question and its answer are kept.
 */
function answeredQuestions(row: Task | undefined): AnsweredQuestion[] {
  if (row === undefined) return [];
  const answered: AnsweredQuestion[] = [];
  for (const hold of row.holds ?? []) {
    if (!isOwnHold(hold)) continue;
    const steer = answerOf(row, hold.id);
    if (steer === undefined || !isAnswer(row, steer)) continue;
    answered.push({ question: hold.ask.prompt, answer: steer.message });
  }
  return answered;
}


/**
 * What a run provisions from: its source's answer, except that a run already
 * provisioned keeps the repository and base its record names, and a
 * run first provisioned with no repository stays on its kept files alone. The
 * answer's kept files still come from the source, which is the only thing
 * that can hand back a collection bound to this context.
 */
function pinnedAnswer(
  answer: RunSourceAnswer,
  pinned: { remote: string | null; baseRef: string | null; filesOnly: boolean | null },
): RunSourceAnswer {
  if (answer.kind === "refused" || answer.kind === "folder") return answer;
  const files =
    answer.kind === "files"
      ? { projectId: answer.projectId, files: answer.files }
      : answer.projectId !== undefined && answer.files !== undefined
        ? { projectId: answer.projectId, files: answer.files }
        : {};
  if (pinned.filesOnly === true) {
    if (files.projectId !== undefined && files.files !== undefined) {
      return { kind: "files", projectId: files.projectId, files: files.files };
    }
    return {
      kind: "refused",
      reason: "files-run-without-files",
      message:
        "this run started on its project's kept files alone, and its source no longer names " +
        "them, so there is nothing to put it back on.",
    };
  }
  if (pinned.remote === null) return answer;
  return {
    kind: "repo",
    repo: pinned.remote,
    ...(pinned.baseRef !== null ? { baseRef: pinned.baseRef } : {}),
    ...files,
    // Where held work goes is answered for THIS attempt, from its own
    // context, like the kept files: never pinned from the record.
    ...(answer.kind === "repo" && answer.heldPrefix !== undefined ? { heldPrefix: answer.heldPrefix } : {}),
  };
}

/** `answer`, cut from the pull request's head for a run started on one and not provisioned yet; a provisioned run's base is pinned. */
function onPullRequestBase<A extends RunSourceAnswer>(answer: A, pinnedRemote: string | null, pullRequest: ManagerState["pullRequest"]): A {
  return pullRequest === null || pinnedRemote !== null || answer.kind !== "repo" ? answer : { ...answer, baseRef: pullRequest.baseRef };
}

/**
 * What the run's source answers, pinned to its record ({@link pinnedAnswer}),
 * as the task asked to work: in an empty folder, in the repository's own
 * checkout only where the source allows this user it (`RepoRunSource.live`),
 * else a worktree. A source that refuses the run refuses it a folder too.
 */
function checkoutAnswer(answer: RunSourceAnswer, pinned: Parameters<typeof pinnedAnswer>[1], place: "worktree" | "live" | "folder"): RunSourceAnswer {
  if (place === "folder") return answer.kind === "refused" ? answer : { kind: "folder" };
  const at = pinnedAnswer(answer, pinned);
  if (at.kind === "refused") return at;
  if (place === "worktree") {
    if (at.kind !== "repo" || at.live !== "if-asked") return at;
    const { live: _allowed, ...worktree } = at;
    return worktree;
  }
  if (answer.kind !== "repo" || at.kind !== "repo" || answer.live === undefined || answer.live === false) {
    return {
      kind: "refused",
      reason: "current-branch-not-allowed",
      message: "this task asks to work in the current branch, and this app doesn't allow you that here. File it to work in a worktree.",
    };
  }
  return { ...at, live: true };
}

/** A source's or host's refusal, as the reason the run records. */
function refusedMessage(by: "source" | "host", refusal: { reason: string; message: string }): string {
  return `[harness-manager] the workspace ${by} refused this run (${refusal.reason}): ${refusal.message}`;
}

/** How often a running step's row is read for a steer. */
export const STEER_POLL_MS = 1_000;

/** What a harness step stopped for a steer hands on, in place of a handle. */
const STOPPED_FOR_STEER = "harness-manager:stopped-for-steer";

/** One harness step's watch for a steer. */
interface SteerWatch {
  /** Set when the watch stopped the step for a steer. */
  stopped: boolean;
  /** Why the watch failed the step, when it did: the checkout left the run's branch. */
  failed?: string;
  timer: ReturnType<typeof setTimeout> | undefined;
  /** The run's live steer while it offers one, else `null`. */
  steer: HarnessSteer | null;
  /** How many takes this step handed live: each names its read. */
  handed: number;
  /** Set while a poll runs, so a kick never starts a second one beside it. */
  polling: boolean;
  /** Schedule a poll now that the run offers a steer, unless one is due or running. */
  kick: () => void;
  /** Stop the step, as for a steer: marks it `stopped` and aborts it. An approval stops it this way too. */
  stop: () => void;
}

/** Lines taken together for a run, owed to its next step until the run takes them. */
interface PendingLine {
  readonly steers: ShownSteer[];
}

/** What a request owes its run's next step. */
interface OwedLines {
  /**
   * Lines owed, in the order they were taken: refused, or handed over with
   * no answer yet. A line the run took leaves.
   */
  readonly lines: Map<PendingLine, "pending" | "refused">;
  /** Live takes still writing the row: the next step waits for them before it counts. */
  readonly taking: Set<Promise<void>>;
}

/** The lead a run's first prompt shows the task's steers under. */
const STEERS_IN_BRIEF =
  "Since this task was filed, you were also sent the messages below about it, oldest first. They are part of the task: follow them.";

/** The lead a wake's words open with while the task's pull request is still open. */
const PULL_REQUEST_NEWS =
  "News on your pull request, which is still open. Your checkout and your earlier work are as you left them. " +
  "Act on what it says and commit what you change; your commits reach the pull request when you finish:";

/** Whether `steer` is words someone sent the run: a person's, or the filer's on their behalf. A service's delivery or the board's deadline is news, not a message to answer. */
function spokenToTheRun(steer: Pick<TaskSteer, "from">): boolean {
  return steer.from === "user" || steer.from === "filer";
}

/** Whether a person spoke on a pull-request wake: the steer that answered the wait, or one the wake took after it. */
function personSpokeOnWake(answer: TaskSteer | undefined, taken: readonly TaskSteer[]): boolean {
  return (answer !== undefined && spokenToTheRun(answer)) || taken.some(spokenToTheRun);
}

/**
 * The lead a person's words open with when the wake found the task's pull
 * requests merged or closed: what became of each, and that the run answers the
 * words rather than pushing to a branch that is done. The settle after the run
 * reads the pull requests again and ends the task.
 */
function settledPullRequestNews(read: readonly PullRequestRead[]): string {
  const each = read.map(
    (pr) => `Pull request #${pr.number} ${pr.state === "merged" ? "has merged" : pr.state === "closed" ? "was closed without merging" : "is still open"}.`,
  );
  return (
    `${each.join(" ")} Your checkout and your earlier work are as you left them. Answer the message below. ` +
    "Your tools are read-only this turn: you can read the checkout, but you can't change a file, run a command " +
    "that changes anything, or push. If the message asks for more changes, say they need a new task:"
  );
}

/** The lead a contained run's brief opens with: it writes only its checkout, and the host commits what it leaves. */
const CONTAINED_LEAD =
  "You are contained to your checkout: you can change files inside it, and nothing outside it. " +
  "Commit the files you changed, by name. If git can't write a commit from here, leave them: " +
  "the host commits what you left when your turn ends.";

/** The coding tools' own folders at a checkout's root, whose hooks a tool rewrites as a run starts. */
const TOOL_FOLDERS = /^\.(claude|codex|cursor)\//;

/**
 * The number of the pull request an accept on this task last landed on
 * (`landedPullRequests`), or `null` when none did or the record can't be read:
 * {@link destinationLead} words what it says so that it is true either way.
 */
async function lastLanded(ctx: CollectionHoldingContext, state: Pick<ManagerState, "topic">): Promise<number | null> {
  if (state.topic == null) return null;
  const keys = (await readRunRecord(ctx, state.topic).catch(() => undefined))?.landedPullRequests ?? [];
  const last = keys[keys.length - 1];
  return last === undefined ? null : pullRequestNumberOfKey(last);
}

/**
 * What a run is told, before its brief, of where it works and where its
 * commits go; nothing for a task that chose neither. A worktree run's commits
 * are pushed for it: onto the task's pull request while it is open, else into
 * a new one. `landed` names the one an accept last landed on
 * ({@link lastLanded}); it may have merged or closed since, so the run is told
 * both ways, never one that can turn out false.
 */
export function destinationLead(
  state: Pick<ManagerState, "folder" | "workspacePath" | "live" | "branch" | "landOn" | "pullRequest">,
  landed: number | null = null,
): string[] {
  if (state.folder !== null) {
    return [
      `You are in an empty folder of your own, ${state.workspacePath}, for work that changes no code. Write every file you make in it, and nothing outside it. ` +
        (state.folder.project === null
          ? ""
          : `The project is at ${state.folder.project}, the user's own checkout as it is now: read what you need there, and change nothing in it. `) +
        "There is no branch here and nothing to commit.",
    ];
  }
  if (state.live) {
    return [
      `You are in the user's own checkout, on the branch they have checked out (${state.branch}), and they may edit files here while you work. ` +
        "Commit only the files you changed, by name, on this branch. Never stage everything, switch or create a branch, stash, reset, " +
        "or undo a change you didn't make, and don't push or open a pull request. If you must change a file that has edits you didn't make, stop and ask first.",
    ];
  }
  if (state.landOn === null) return [];
  const goes =
    state.landOn === "local-branch"
      ? " Your commits stay on your branch: don't push them or open a pull request."
      : state.pullRequest !== null
        ? ""
        : " Don't push or open a pull request yourself: when you finish, your commits are pushed for you to " +
          (landed === null ? "this task's pull request if one is open" : `this task's pull request #${landed} if it is still open`) +
          ", and otherwise one is opened from your commits. Say that when you report, never that nothing is pushed. " +
          "Open your last message with a line `Title: …`, the title a reviewer should see for that pull request, under 72 characters; " +
          "your report becomes its description.";
  return [`Commit only the files you changed, by name: a tool may have rewritten its own files here as you started.${goes}`];
}

/**
 * Why a run in the user's own checkout can't go on there: it left the run's
 * branch. `undefined` while it is on it. With `during`, a checkout on no
 * branch isn't one that left: a rebase passes through that.
 */
async function movedCheckout(state: Pick<ManagerState, "branch"> & { workspacePath: string }, during?: "while it works"): Promise<string | undefined> {
  const now = await checkedOutBranch(state.workspacePath);
  if (now === state.branch || (now === null && during !== undefined)) return undefined;
  return (
    `${state.workspacePath} was switched from ${state.branch} to ${now ?? "no branch"} while this task worked in it, so it was stopped before it ` +
    `could commit to the wrong branch. What it committed is on ${state.branch}. Switch back to ${state.branch}, then try again.`
  );
}

/** The checkout this attempt still holds, when it holds one: the user's own is kept past the harness step. */
function heldLease(ctx: ManagerContext): CheckoutLease | undefined {
  const lease = managerState(ctx.sequencer?.state).live ? checkoutLeaseFromState(ctx.sequencer?.state) : undefined;
  if (lease === undefined || !holdsCheckout(lease)) return undefined;
  refreshCheckout(lease);
  return lease;
}

/** The note a person's words on a merged or closed pull request get when the harness can't run read-only there. */
const NOT_READ_ONLY_NOTE =
  "This task's harness can't answer once its work is done, because it can't keep a run read-only. " +
  "To change the work, start a new task.";

/** The lead the step after a stop for a steer opens with. */
const STOPPED_LEAD =
  "You were stopped so the messages below could reach you. The checkout keeps everything you wrote before you were " +
  "stopped. Carry on from where you were, following them.";

/** Added to a step's lead when a line handed live had no answer when its step was stopped. */
const MAYBE_HELD_NOTE =
  " Some of them were sent to you while you worked but you were stopped before it was clear they arrived, so your " +
  "conversation may already hold them: follow each one once.";

/** The lead the step after one that ended while steers arrived opens with. */
const ARRIVED_LEAD =
  "These messages about the task arrived while you were working. The checkout is as you left it. Carry on, following them.";

/** Why a step stopped for a steer goes no further: its task left this attempt meanwhile. */
const STALE_AFTER_STOP =
  "[harness-manager] the run was stopped for a steer, and its task is no longer this attempt's: it was cancelled, finished or claimed again.";

/** The prompt of a step after a stop whose steers another read took. */
const CONTINUE_AFTER_STOP =
  "You were stopped while you were working. The checkout keeps everything you wrote. Carry on from where you were.";

export { RUNS };
