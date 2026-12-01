/**
 * The manager — a task becomes a watched, settled coding run.
 *
 * One dispatched worker on a conductor board:
 *
 *   open the run row → build the prompt & take the checkout → run the harness
 *   → read the verdict → settle or fail
 *
 * Two things make the supervision real. The checkout is the run's OWN, rather
 * than whatever directory the server happens to sit in. And **one step decides
 * the verdict**, before the row is settled, so a run that produced nothing can
 * never close as done.
 *
 * ## The phase surface is options, not a record type
 *
 * A manager is constructed with a prompt builder, a done-condition re-evaluated
 * on each wake, and the collections the phase may read. Three values. A record
 * type, a registry, or a second phase module would be abstraction for a set of
 * one; when the spec and review phases arrive there will be a second shape to
 * generalise from.
 *
 * ## Where the throws go
 *
 * `decide` is the only place that DECIDES, and the chain-level rescue is the
 * only place that RECORDS a failure. Everything that can fail before the
 * verdict — a deleted branch, a wedged checkout, a prompt that cannot be
 * built, a mid-stream throw out of the SDK — arrives at the same handler, is
 * written to the row, and is re-thrown so the board's own fenced failure
 * recorder still routes it (back to `pending` with the reason as `feedback`,
 * or to `errored` once the retry budget is spent). Conductor adds no settlement
 * path of its own.
 */
import { existsSync } from "node:fs";
import { rm } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleepFor } from "node:timers/promises";
import {
  SuspensionTimeoutError,
  defineCapability,
  handler,
  sequencer,
  type DefinedCapability,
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
  refuseUnacceptedAttachments,
} from "@flow-state-dev/core/harness";
import { withTimeout } from "@flow-state-dev/core/helpers";
import type { BlockContext, BlockDefinition, DeclaredResourceEntry, JsonObject, ResourceCollectionRef, StateRef } from "@flow-state-dev/core/types";
import {
  currentLeaseRenewal,
  renderSteers,
  showTakenSteers,
  STEERED_WHILE_RUNNING,
  answerOf,
  hasFrozenLedgerAssignee,
  isOwnHold,
  MAX_STEERS,
  readCommittedTask,
  shownSteer,
  steersTakenIn,
  taskClaimTicketSchema,
  untakenSteers,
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
  CHECKOUT_CLEANUP_TIMEOUT_MS,
  checkoutGitDirs,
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
import { branchCut, commitInPullRequestHead, switchedBranch } from "@flow-state-dev/workspace/internal";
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
  runChainOf,
  frozenRunSettingsSchema,
  readConfirmedSession,
  readModeRunRecord,
  readRunRecord,
  runRecordCollection,
  runRecordStateSchema,
  runTopic,
  writeRunRecord,
  type AttemptIdentity,
  type HeldRecord,
  type PlaceStatus,
  type RunRecordWrite,
} from "./run-record";
import { REVIEWS_OPEN, REVIEW_LANDING_EVERY_MINUTES, WORK_LANDED_EVENT, baseNameOf, openReviewSchedule, openReviewsCollection, workOnBase } from "./review-landing";
import type { ScheduleIndex } from "@flow-state-dev/scheduled/collection";
import {
  failedHeldRecord,
  heldPromptSection,
  heldRecordOf,
  mismatchQuestion,
  recordedHoldOf,
  withHoldRetries,
} from "./held";
import { askMarkerPath, readAskMarker } from "./ask";
import { gitSettingsDigest, ignoredInventory, planRunWrote, remadeWorktreeBaseline } from "./plan-postcheck";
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
import { HARNESS_USAGE, harnessUsageCollection, recordHarnessUsage } from "./harness-usage";
import { effectiveCut, headCommit, readRunCommits, readRunDiff, runCommitEntrySchema, runDiffSchema, type RunCommits, type RunDiff } from "@flow-state-dev/workspace";
import { commandCheckResultSchema, commandChecksSummary, readVerdict, type CommandCheckResult } from "./command-check";
import type { ReviewDetail, ReviewPullRequest, ReviewWorkPullRequest } from "./review-detail";
import { progressNoteOf, throttledNotes, type ProgressNotes } from "./progress-note";
import { keepReport } from "./run-report";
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
  releaseCheckout,
  runBoardSegment,
  worktreeNameFor,
  runIdentityKey,
  taskIssueSegment,
  followUpRootId,
  type RunLocation,
  type RunPrincipal,
  type OwnershipBounds,
} from "./workspace";
import { requestHostOf } from "@flow-state-dev/core/internal";

/** What a mode's instructions and done check are handed. */
export interface ModeRunContext {
  /**
   * The board's discriminator — see `RunLocation.epic`. A fixed board's id, or
   * for a board read from the claim, its ledger id and board-session digest
   * (`runBoardSegment`).
   */
  epic: string;
  issue: string;
  /** The segment the run is keyed by: its mode's name, or the older one it was found under ({@link ModeSpec.formerName}). */
  mode: string;
  /**
   * The tracker issue the task names (`ENG-142`), or `null` when it names
   * none. On a fixed board it is {@link issue}. On a board read from the
   * claim, `issue` is the row's own id and this is the issue its
   * `harnessFeature` key names, so a prompt can say what the work is for.
   */
  trackerIssue: string | null;
  /** Which attempt this is, as the board counted it. */
  attempt: number;
  /** The run's own checkout. */
  workspacePath: string;
  branch: string;
  /**
   * Whatever this mode's own {@link ModeDone.validate} returned, for THIS
   * manager.
   *
   * `unknown` because only the mode that produced it knows its shape — the
   * manager carries it and never reads it. Absent when the mode has no
   * `validate`.
   */
  validated?: unknown;
  /**
   * Why the LAST attempt stopped, as the board captured it when `fail()`
   * re-pended the row. This — not the run record — is the carry-forward:
   * without it a deterministic failure replays and the retry budget burns for
   * nothing.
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
 * claimed for, and the two things the ask adds.
 *
 * Separate from `ModeRunContext` rather than optional fields on it. The
 * done-condition needs none of them, and a field that is sometimes absent is the
 * silent-partial shape this lab exists to remove — a builder cannot tell "no
 * answers" from "nobody read them" if the same `undefined` means both.
 */
export interface PromptRunContext extends ModeRunContext {
  /**
   * The task this attempt was claimed for, as the board packed it: its `goal`,
   * and its `title`, `context`, `input`, `deps` and `priorWork` when the row has
   * them. A field the row lacks is an absent key, never `undefined`.
   *
   * The same on every attempt, so a retry or the attempt after a person's
   * message starts from the same work. Build the prompt from this rather than
   * from {@link ModeRunContext.issue}, which is only the row's identity.
   * `metadata` is left out: it is the board's bookkeeping, not the brief.
   *
   * A `Pick` of the board's worker-input schema, so its fields keep the
   * board's names and there is no second field list to drift.
   */
  task: Pick<
    z.infer<typeof taskWorkerInputSchema>,
    "goal" | "title" | "context" | "input" | "deps" | "priorWork"
  >;
  /**
   * The task's answered questions, read from its row, oldest first: the
   * questions it was filed with and the ones its runs asked, each paired with
   * the person's answer. A question closed at a deadline with no answer is not
   * here; its "no answer came" message reaches the run with the task's other
   * messages. Read the same on a replay, and correct whether the coding
   * session resumed or started cold.
   */
  answers: readonly AnsweredQuestion[];
  /** Where THIS run must write a question if it has one: a new path for every run. */
  askMarkerPath: string;
  /**
   * Where THIS run writes its replies to review comments, one file each
   * (`./replies`): set only when the manager has a poster (`replies`).
   */
  replyFolder?: string;
}

/**
 * What a done-condition gets on top of {@link ModeRunContext}: the one thing
 * the run's own report adds.
 *
 * Separate from `ModeRunContext` for the same reason {@link PromptRunContext}
 * is — a prompt builder has no use for it, and the two sides carry facts about
 * different attempts. `feedback` describes the attempt BEFORE this one and is
 * prompt-side only; `stopReport` describes THIS one and is completion-side
 * only. A single field meaning "this attempt" in one place and "the last one"
 * in another lies by position.
 */
export interface CompletionRunContext extends ModeRunContext {
  /**
   * How the run said it stopped, as it said it — the run's own three-way word
   * (`finished` / `stopped-at-limit` / `failed`), reached only on a clean
   * verdict.
   *
   * **Not the run record's `outcome`**, which is this manager's own
   * bookkeeping (`running` / `succeeded` / `failed`) and is never what a
   * phase reads. Two fields, two enums; the names are kept apart on purpose.
   *
   * **The word crosses as reported**, which is why `string` widens
   * {@link HarnessRunOutcome} here rather than the closed union being reused.
   *
   * A *conforming* harness can only report the three words:
   * `harnessRunHandleSchema` is a `z.enum`, so the union is the whole
   * vocabulary the contract offers. But this manager does not read a handle
   * through that schema — `decide` declares `outcome: z.string().nullable()`,
   * deliberately loose, so a harness that reports something else is seen
   * rather than rejected at the door. This type says what can actually arrive
   * at this seam. Narrowing it would not make the value narrower; it would
   * only stop a phase being able to notice, which is the silent partial
   * success this field exists to prevent, one layer down. `null` means no
   * terminal result was reported at all — a distinct fact from `"finished"`,
   * and a check that cannot tell them apart is the sometimes-absent shape
   * this contract already refuses.
   *
   * **No settlement decision is made on it here.** The manager's one read of
   * the same value is arm 3's failure text, chosen after the arm already was.
   * What "done" means is the phase's call, and a phase that ignores this
   * field settles exactly as one written before the field existed —
   * including on a run that committed half the job and ran out of road.
   */
  stopReport: HarnessRunOutcome | (string & {}) | null;
  /**
   * The run's final message, as it reported it; `null` when it reported
   * none. A phase whose work is an answer rather than a change reads it: a
   * run that ended with nothing to say has not answered.
   */
  answer: string | null;
  /**
   * The commit the run's branch was cut at, from the run's record (never read
   * off the checkout, whose refs the run can move). `null` when the run has no
   * recorded base, or works on files rather than a repository. A phase that
   * asks "did this run change anything?" compares the checkout against it.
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
 * done, why not, and the checks it ran (`commandCheck`).
 *
 * `reason` is added to the not-done message, which the board hands the next
 * attempt as its `feedback`. `checks` goes on the run record whatever the
 * verdict, and on the review's `data` when the run is done.
 */
export interface ModeDoneVerdict {
  done: boolean;
  /** Why it isn't done, in words the next attempt can act on. Read only when `done` is false. */
  reason?: string;
  /** The checks the mode ran, in order. */
  checks?: CommandCheckResult[];
}

/**
 * When a mode's run counts as done: the server-side check, how long it may
 * take, and what it needs from the workspace, checked at construction.
 */
export interface ModeDone {
  /**
   * Has the job actually been done? Re-evaluated now, and consulted ONLY after
   * a successful verdict — never as an alternative route to completion.
   *
   * **The carry-forward field is prompt-time only: `feedback` is absent here,
   * deliberately and always.** It describes the attempt BEFORE this one, which
   * is what a prompt needs and what a done check has no use for — the
   * question is whether the job is done now, not how the last attempt went. It
   * is also not reachable at this point: it arrives on the worker's input, and
   * the verdict handler is handed the run's own result instead. A mode whose
   * done check genuinely needs it wants it put on the manager's state
   * first; do that when such a mode exists rather than plumbing a field
   * nothing reads.
   *
   * **What it DOES get is {@link CompletionRunContext.stopReport}: how this
   * run said it stopped.** A clean end and a finished job are not the same
   * predicate, and a run that exhausted its turn or spend budget is where they
   * most reliably diverge — it commits the half it managed and reports
   * `stopped-at-limit`. A check that answers from the branch alone closes that
   * row as done, silently. Reading the field is the mode's call, and
   * declining to is a real choice with a real cost; the framework imposes
   * nothing, because only the mode knows what finishing means for it.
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
   * What this mode needs from the workspace, checked before anything is
   * claimed. Throws to refuse; absent means the mode needs nothing.
   *
   * **A mode's own preconditions are configuration, and configuration is
   * refused at startup.** The other guards at that door — the repository, the
   * base ref, the numbers — protect a *task* from paying for a shell typo: the
   * row is claimed, the attempt is charged, and the failure is permanent, so
   * every retry spends itself on it. A precondition belonging to the mode has
   * exactly that shape and could not use that door, because only the mode knows
   * what it needs and only the flow holds the workspace.
   *
   * The implement mode's completion probe reads the source repository's
   * `origin`; a checkout whose GitHub remote is called something else fails it
   * AFTER the paid agent run, once per retry. That is the case this exists for,
   * and it is why the hook takes the workspace rather than being a boolean.
   *
   * **Whatever it returns is handed back to this mode's own `check` and
   * `instructions` as {@link ModeRunContext.validated}, once per manager.**
   * That is the only way a mode can carry something it learned at
   * construction into a run: closing over it does not work, because one
   * `ModeSpec` can be given to two managers and the manager's snapshot copies
   * function references rather than what they close over. Three separate
   * defects came out of a mode that tried — a pin shared between managers, a
   * pin retained by a construction that then failed, and a comparison written
   * to paper over both.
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
  // BP-030.
  /**
   * The segment this mode's runs were stored under before it took {@link name},
   * when that differs. A run whose key under {@link name} is absent is looked
   * up under this one, and a run found there finishes there: its branch,
   * checkout, retries and session keep that segment. Nothing is copied or
   * moved. Absent: there is no older key to read.
   */
  formerName?: string;
  /** The run's prompt, rebuilt on every wake from current state, never computed when the row was filed. */
  instructions(run: PromptRunContext): string | Promise<string>;
  /** When the run counts as done. */
  doneWhen: ModeDone;
}

/**
 * Finds a board by the ledger id and the board session a task's claim names, or
 * answers `undefined` for a board this manager may not read. Typed as
 * orchestration's `taskLedgers` resolver, so one function can serve both.
 *
 * Resolve against `ctx`, at the running user's scope, never from a
 * process-wide map: the ledger id and board session arrive on the manager's input,
 * and the row the returned ref holds is what the attempt fence then checks.
 */
export type HarnessLedgers = (
  ledgerId: string,
  ctx: BlockContext,
  session: string | undefined,
) => Promise<TaskCollectionRef | undefined>;

/** What a {@link HarnessJudge}'s block is handed: the task, the run's answer, its commits, and what they changed. */
export const harnessJudgeInputSchema = z.object({
  /** The task's goal, as filed. */
  goal: z.string(),
  /** The run's final message, as its output carries it. */
  answer: z.string().nullable(),
  /** The commits the run made: how many, and their subjects, newest first (at most 20). */
  commits: z.object({ count: z.number().int().nonnegative(), subjects: z.array(z.string()) }),
  /**
   * What those commits changed against the run's base, file by file: each
   * file's added and removed lines, at most 200 files (`MAX_DIFF_FILES`)
   * listed, with totals over all of them. A subject alone can't show a judge
   * that a change was made. `null` for a run with no branch (kept files only)
   * or one whose commits couldn't be read.
   */
  diff: runDiffSchema.nullable().default(null),
});
export type HarnessJudgeInput = z.infer<typeof harnessJudgeInputSchema>;

/**
 * What a {@link HarnessJudge}'s block answers. `done` closes the task;
 * `not-done` fails the attempt with `reason` as the next attempt's feedback;
 * `ask` holds the task on `reason` as a question. A `not-done` or `ask`
 * under the judge's floor counts as `done`.
 */
export const harnessJudgeVerdictSchema = z.object({
  verdict: z.enum(["done", "not-done", "ask"]),
  /** How sure the judge is, from 0 to 1. Read against {@link HarnessJudge.floor}. */
  confidence: z.number(),
  /** Why: the next attempt's feedback on `not-done`, the question on `ask`. */
  reason: z.string(),
});
export type HarnessJudgeVerdict = z.infer<typeof harnessJudgeVerdictSchema>;

/**
 * The verdict as the manager reads it: a confidence outside 0 to 1 is not a
 * verdict. Kept off the exported schema, which a host may hand its evaluator
 * as an output schema, where a bound is one more keyword a provider can refuse.
 */
const judgeVerdictReadSchema = harnessJudgeVerdictSchema.extend({ confidence: z.number().min(0).max(1) });

/**
 * A second reading of a run that passed the phase's own check, on a board
 * read from the claim: did the answer meet the task's goal?
 *
 * The block is the host's, typically an evaluator; the manager names no
 * model. It runs after `isDone` passes, for a row with a goal, and its
 * output is read through {@link harnessJudgeVerdictSchema}. A judge that
 * throws, times out or answers something else is not a verdict: the task
 * settles on the phase's check alone, with `judged: false` in the output.
 */
export interface HarnessJudge {
  block: BlockDefinition<any, any, HarnessJudgeInput, unknown>;
  /** The confidence a `not-done` or `ask` must reach to count. Below it, the run is done. */
  floor: number;
}

/** How the manager is wired to its board and its host. */
export interface ManagerOptions {
  /**
   * The board's ledger collection id — the fence reads the live claim from it,
   * and every run's checkout folder, branch and run record are derived from it.
   *
   * Used as is: a dotted board id (`eng.feature.work`) is accepted with its
   * dots. Checked when the manager is built, so an id a git branch cannot carry
   * (a `.lock` ending, a doubled or trailing dot, a separator) is refused here
   * rather than after a row has been claimed.
   *
   * Give it with {@link boardCollection}, or give {@link ledgers}, or both.
   */
  boardCollectionId?: string;
  /**
   * The board's ledger declaration.
   *
   * Two things read it: the attempt fence, which resolves it as a plain
   * resource collection to read the live claim, and the ask step, which
   * resolves it as a `TaskCollectionRef` so a question holds the task through
   * the board's own write.
   */
  boardCollection?: DefinedTaskCollection;
  /**
   * Read each run's board from its claim instead of from one fixed board.
   *
   * A worker that takes tasks from many boards (each conversation keeps its
   * own) has no single board to name. With this, the manager reads the ledger
   * id and board session from the claim the entry adapter hands it on its input
   * (`claim`, next to the task's fields) and resolves the board through this
   * function. It never trusts that claim by itself: every read and write goes
   * through the attempt fence against the row at that ledger and session.
   *
   * A task whose claim names {@link boardCollectionId} with no board session is
   * that fixed board's row and runs exactly as it does without this option.
   * On every other board, two things differ: a refused run fails the row for
   * good instead of cancelling it, and the {@link judge} may read the answer.
   * A question holds its task the same way on both.
   *
   * Called on every fenced read and write, not once per run: a fence must read
   * the row fresh. Keep it cheap.
   */
  ledgers?: HarnessLedgers;
  /**
   * Read a run that passed the phase's check once more, against its task's
   * goal, before the row closes (see {@link HarnessJudge}). Only on a board
   * read from the claim: a fixed board's rows never reach it. Size a host's
   * shutdown with `harnessDrainBudgetMs({ ..., judge: true })` when given.
   */
  judge?: HarnessJudge;
  // FIX-2163; FIX-2384.
  /**
   * Hold a run that ends with commits on its branch for a person's review
   * before its task completes. Off by default: every run settles
   * on its verdict, as without it.
   *
   * On, a run the phase's check passed (and the {@link judge}, when one read
   * it, found done or was under its floor) that has commits over its base
   * waits through `ctx.suspendForUser({ kind: "review" })`, its prompt naming the
   * commits, the files they changed and the judge's verdict as information.
   * The stop's `data` carries each changed file's added and removed lines
   * (`files`); a screen reads one file's patch through
   * `harnessRunChangesView`. The answer is
   * `{ verdict: "accepted" }`, which completes the task with no further
   * harness run, or `{ verdict: "revise", words }`, whose words become the
   * user's steer: the run goes on in the same coding session on the same
   * attempt, and comes back for review. At the host's deadline for a user's
   * stop the task completes with `review: "deadline"` on its output, never
   * read as accepted. A run with no commits, or one that failed, is not
   * reviewed. Needs durable execution: a host without it is refused when the
   * request starts, before any harness run.
   */
  reviewChanges?: boolean;
  // FIX-2658.
  /**
   * How many times an accept that names a way to land tries it before the
   * review is asked again. Default 3. A landing that fails is handed to the
   * coding session as one more step, with the error and the person's note,
   * and tried again when that step comes back to review, without asking the
   * person. A failure no run can fix (the host can't land here, or its remote
   * is unusable) is asked of the person at once. `1` asks the person after
   * every failure, as before.
   */
  landAttempts?: number;
  // FIX-2578.
  /**
   * Keep a task whose run opened a pull request open until that pull
   * request merges or closes. Off by default: such a task
   * completes when its run passes, as without it.
   *
   * On, the settle (after the {@link judge} and the review) takes every pull
   * request on the session's record stamped with one of this task's
   * requests, whatever state it was seen in, and reads each from GitHub
   * through the host's `gh`. Any still open, or any it can't read, holds the
   * task on one external wait listing them (`actor: "system"`): the row stays
   * `in_progress` with no lease, and a line typed in the task's session, or a
   * message delivered to it, wakes it. A wake reads the pull requests first:
   * all merged completes the task with them on its output (`pullRequests`),
   * with no harness run; none open and some merged completes it the same way,
   * the closed ones noted there; all closed without merging cancels it,
   * *its pull request was closed without merging*; any open runs the wake's
   * words as one more step of the same coding session, on the same attempt,
   * and the run's end comes back to the same check; unreadable runs them
   * too, with a status note, and never settles the task. A run that opened no
   * pull request settles as without it.
   *
   * A judge's confident `not-done` doesn't fail a run that opened a pull
   * request: the task waits on it as above, the judge's reason said in a
   * status note. The person reviewing the pull request is its check.
   *
   * Only a host with a way to wake a waiting task should turn it on: until
   * one does, the task stays open.
   */
  awaitPullRequests?: boolean;
  // FIX-3022.
  /**
   * Check the base of each open review on a clock of its own: while a review
   * waits, a schedule in `index` fires every `everyMinutes` (default 5) and
   * ends the review once the run's commits reached its base outside it. The
   * flow its fires run on declares the same index (`reviewLandingSchedules`).
   * Omitted, only a delivered `landed` event or a pull request's news ends it.
   */
  reviewLanding?: { readonly index: ScheduleIndex; readonly everyMinutes?: number };
  // FIX-2535 D2.
  /**
   * Act on each pull request a run records for the first time, in the
   * request that records it: mid-turn, as the harness's create call settles,
   * or at the branch check or the accept that opened it. workforce's
   * `followPullRequest({ providers })` subscribes the run's session to the
   * pull request, so its reviews, comments and CI reach the session from that
   * moment, including a check that completes before the turn ends. Unset,
   * nothing follows a pull request. A follower that throws is a status note.
   */
  onPullRequestRecorded?: PullRequestFollower;
  // FIX-2831 D1.
  /**
   * The host's poster for a run's replies to review comments. Set, a run's
   * brief names its reply folder, and when its turn ends (after its push or
   * landing, before the settle) the manager reads the drafts there and hands
   * them to it, with the pull requests recorded for the task's run and the
   * task itself. Each draft ends as a line in the run's session: its reply's
   * link, or why it wasn't posted. A turn that only answers on a merged or
   * closed pull request posts nothing. Unset, nothing is read or posted.
   */
  replies?: ReviewReplyPoster;
  /**
   * Open the brief of a task that names an issue with the issue's spec, read
   * from the run's checkout once it is provisioned (`./issue-spec`). Off by
   * default: the brief is the phase's prompt alone.
   */
  issueSpec?: IssueSpecOption;
  // FIX-2878; BP-030.
  /**
   * On a board read from the claim: the tracker issue a task's `input` names
   * (`ENG-142`), or `undefined` for a task that names none. A task naming one
   * works on that issue's branch, in this manager's mode. A host whose tasks
   * declare their input reads its own field: the harness kit's coding flow
   * reads its task input's `issue`. Absent: the `harnessFeature` key, read
   * for a row stored before task input was declared.
   */
  trackerIssueOf?: (input: unknown) => string | undefined;
  // FIX-2389.
  /**
   * Ask a person before each tool call the harness hasn't pre-allowed.
   * Off by default: the feed is absent, and the harness's own
   * permission settings decide, as without it.
   *
   * On, the manager hands the harness an `onToolApproval` feed among its
   * feeds. A call no grant of this try covers stops the run with the call
   * unrun, and the run waits through `ctx.suspendForUser({ kind: "approval" })`,
   * which the claim gate mirrors as the task's hold and the Inbox lists. Its
   * prompt names the tool, the command or file it touches, and the folder.
   * The answer resumes the same coding session: a yes grants the call once,
   * or for the rest of the try with `{ scope: "run" }` (*Allow for this
   * run*: the same tool with the same command or file); a no, with an
   * optional `{ note }`, tells the session it may not, and the run goes on.
   * At the host's deadline for a user's stop it reads as a no. A cancel
   * resumes nothing.
   *
   * Only a harness that asks per call takes the feed (Claude Code); Codex and
   * Cursor ignore it. What the harness pre-allows (`allowedTools`,
   * `permissionMode`) never reaches it. Needs durable execution, and a
   * harness whose stop waits for its process (`stopsOnAbort`): a host
   * without durable execution is refused when the request starts.
   */
  approveTools?: boolean;
  /**
   * The tenant this conductor serves — the same value that partitions the
   * board's collection identity. Every request must resolve to it.
   */
  tenant: string | undefined;
  /** How each run is told what to do, when it counts as done, and the segment its key ends in. */
  mode: ModeSpec;
  /**
   * Where each run's files come from, and where it works.
   *
   * A workspace host from `@flow-state-dev/workspace`, which answers per run
   * from its run source: a branch of one repository on this machine
   * (`localRepoWorkspaceHost`), a branch of an allowed remote with kept files
   * beside it, or kept files alone (`localWorkspaceHost`).
   */
  workspace: WorkspaceHost;
  // FIX-2794.
  /**
   * How long the harness may send nothing, in ms, before its run is stopped
   * and the attempt fails saying so (`No output from Claude Code for 20
   * mins; stopped.`). Every event the harness sends (`onEvent`) starts the
   * window again, so a run that is still working is never stopped for how
   * long it has run. Default 20 minutes.
   */
  idleTimeoutMs?: number;
  /**
   * A cap on the harness run's wall-clock time, in ms, however busy it is.
   * Default 4 hours, so a run that loops while still sending events can't
   * spend forever; `0` turns the cap off, and a working run then goes on
   * until it ends or goes silent.
   */
  runTimeoutMs?: number;
  /**
   * What the harness is called in a person's words, for the error a silent run
   * fails with. Default `"the harness"`.
   */
  harnessLabel?: string;
  // FIX-2997.
  /**
   * The harness value's own level (`Harness.access`): every run is narrowed to
   * at most it, whatever its place sets. Composed with the place's level and
   * the turn's ask through `narrowestAccess`; it never widens a place.
   * Absent: no narrowing. `read-only` makes it a plan harness: each completed
   * turn is checked for what it wrote in its checkout, before a question is
   * read, and one that wrote fails its attempt by name (`./plan-postcheck`).
   */
  harnessAccess?: HarnessAccess;
  /**
   * What each run's branch starts with: the app's own name for its runs, such
   * as `teammates/`, so a branch says which app cut it. Lower-case letters and
   * digits with single `-` or `_`, ending in `/`; refused at construction
   * otherwise. Default `fsd/`. A run already recorded on a branch keeps it,
   * whatever this says now.
   */
  branchPrefix?: string;
  /**
   * How checkout contention is bounded. Defaults derive from the longest a live
   * attempt can hold the lock without marking it live — its silence window plus
   * the provisioning budget, not the window alone.
   */
  ownership?: Partial<OwnershipBounds>;
  /**
   * **The slot.** How this manager is pointed at a coding harness.
   *
   * Called ONCE, at construction, with the feeds the harness contract
   * declares — and the harness package closes over the ones it takes. That is the whole
   * coupling: this package imports no harness, names no vendor, and a second
   * harness needs no edit here.
   *
   * ```ts
   * harness: ({ cwd, resume, onSession, onUsage, onSteerable }) =>
   *   cursorAgent({ cwd, resume, onSession, onUsage, onSteerable }),
   * ```
   *
   * **What the host writes inside the factory is the host's**, deliberately.
   * `detached: true` is not decoration there: the harness becomes a child block
   * of the flow's gated task entry, and the claim gate refuses an entry that
   * authors session state anywhere beneath it. A non-detached harness therefore
   * fails at `defineFlow`, naming the entry — at startup, where a host can act
   * on it, rather than mid-run.
   *
   * **A factory rather than a block**, because the feeds are per-manager: they
   * read and write THIS manager's own run state, and a block built before the
   * manager exists cannot have been given them. Called once rather than per run
   * for the same reason a flow is built once — the feeds resolve per run, the
   * block does not.
   */
  harness: HarnessSlot;
  // FIX-2086; FIX-2312.
  /**
   * Stop a running step for a steer only when the harness's abort waits for
   * its process to exit. Otherwise two processes could share one
   * checkout. Off: the steer waits for the step's own end. The row is polled
   * ({@link STEER_POLL_MS}) while a step runs.
   *
   * Absent: what the harness block declares (`HarnessBlock.stopsOnAbort`), so Claude Code's runs are stopped and other harnesses' aren't.
   * Set it to override the harness either way.
   *
   * A run that offers a live steer (`onSteerable`) takes the line into its
   * turn instead, and is never stopped for one it took; the row is polled
   * while it offers one, with or without this.
   */
  stopsOnAbort?: boolean;
  /**
   * Capabilities installed on the blocks whose contexts a mode sees — the same
   * `uses` slot any other block takes.
   *
   * **This replaces a bespoke `readable` record on the mode**, which was a second
   * way to say what the framework already says. A mode that reads its own
   * collections ships them as a capability and the host puts it here; the
   * manager spreads it onto the blocks a mode's hooks run inside (the
   * instructions' and the done check's), so `ctx.resources` resolves for them
   * exactly as it does anywhere else.
   *
   * The reserved-accessor guard is unchanged in effect and re-aimed at this:
   * a capability claiming `runs`, the usage record or the board's own accessor
   * is refused at construction with the same message.
   */
  uses?: UsesSlot;
  name?: string;
}

/**
 * The `harness` option: a factory the manager calls once with {@link HarnessFeeds}.
 *
 * Returns a block conforming to the harness contract — `HarnessBlock` is core's
 * alias, and this slot is what makes that alias earn its place.
 */
export type HarnessSlot = (feeds: HarnessFeeds) => HarnessBlock;

/** The typed payload a conductor task carries. Not model-writable — see `./workspace`. */
export const harnessTaskInputSchema = z.object({
  /** The Linear issue this row drives. */
  issue: z.string(),
  /** Which phase of it. */
  phase: z.string(),
});

/**
 * What a task names under {@link HARNESS_FEATURE_KEY} on a board read from the
 * claim: the issue, and optionally the phase. A key naming only the issue runs
 * as the manager's own phase, so a lead filing "implement ENG-142" names the
 * issue and nothing it would have to know about the manager.
 */
export const harnessFeatureSchema = z.object({
  /** The tracker issue the task is for (`ENG-142`). */
  issue: z.string(),
  /** Which phase of it. Absent: the manager's own. */
  phase: z.string().optional(),
});

// FIX-2282; FIX-2878; BP-030.
/**
 * The key a task's `input` named feature work under on a board read from the
 * claim, before task input was declared: `{ [HARNESS_FEATURE_KEY]: { issue,
 * phase? } }`. **Internal, and read only as a legacy shape**: a manager given
 * no `trackerIssueOf` reads it, and the harness kit's coding flow maps a
 * stored row's onto its mode and issue. Nothing writes it any more.
 *
 * **Namespaced, because the rest of `input` is the filer's.** A model filing
 * from a conversation picks its own field names, and `issue` ("the problem")
 * is one it picks. Read from the plain fields, such a task was refused as half
 * a feature payload. Nothing but this key makes a task feature
 * work there; a fixed board's rows are feature rows by the board, and carry
 * the payload as {@link harnessTaskInputSchema} at the top of `input`.
 */
export const HARNESS_FEATURE_KEY = "harnessFeature";

/** True when a task's `input` names feature work, well formed or not. */
function namesHarnessFeature(input: unknown): boolean {
  return typeof input === "object" && input !== null && HARNESS_FEATURE_KEY in input;
}

/** The parse of the key's value, or `undefined` when `input` doesn't name it. */
function parseHarnessFeature(input: unknown) {
  return namesHarnessFeature(input)
    ? harnessFeatureSchema.safeParse((input as Record<string, unknown>)[HARNESS_FEATURE_KEY])
    : undefined;
}

// BP-031.
/**
 * The board a task was claimed on, as the trusted entry adapter hands it to
 * the manager: the gate's verified ticket's ledger id and board session, and its
 * incarnation when the adapter passes it.
 *
 * **Server-supplied, and still never trusted by itself**. The adapter
 * copies it from the gate's ticket, never from the task. The manager resolves
 * the board through its `ledgers` resolver at the running user's scope, and
 * then requires the row there to be this task, on this attempt, still running
 * (and of this incarnation, when one is named) before it opens a run, and
 * again on every write. A claim naming another board fails that check.
 */
export const harnessClaimSchema = z.object({
  collectionId: z.string().min(1),
  session: z.string().min(1).optional(),
  incarnationId: z.string().optional(),
});

/** The manager's input: the board's worker input, plus the claim a board read from the claim names. */
export const harnessManagerInputSchema = taskWorkerInputSchema.extend({
  claim: harnessClaimSchema.optional(),
  // FIX-2878 D1.
  /**
   * The run settings the host resolved for this task, from its run record's
   * frozen ones or, on its first claim, its own order. An attempt whose record
   * froze none writes these, and a session the record held from before is not
   * resumed (D2). Absent: nothing is frozen, as before.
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

/** The most of a run's final message its output carries. */
export const MAX_ANSWER_CHARS = 8_000;

/** Where an accepted run's work landed, as the workspace host's `land` reports it. */
const landedSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("pull-request"),
    url: z.string(),
    number: z.number().int(),
    branch: z.string(),
    base: z.string(),
    remote: z.string(),
    // FIX-2781; BP-030.
    /** `true` when the pull request was already open from the branch, which was pushed to it. Absent on one an accept opened. */
    existing: z.boolean().optional(),
    // FIX-2884; BP-030.
    /** What became of it, stamped by the settle that ended the task on it: absent while open, unread, or on records before it was. */
    state: z.enum(["merged", "closed"]).optional(),
    // FIX-2858; BP-030.
    /** The run's base, gone from the remote, when the pull request went into the default branch instead. */
    baseGone: z.string().optional(),
  }),
  z.object({ kind: z.literal("merge"), branch: z.string(), commit: z.string(), checkout: z.string(), from: z.string() }),
  // FIX-3022.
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
  /** The run's final message, cut by `keepReport` to keep its report; `null` when it reported none. */
  answer: z.string().nullable(),
  /** The run's branch; `null` for a run with no repository, only kept files. */
  branch: z.string().nullable(),
  /** How many commits the run's branch has that its base does not. */
  commits: z.number().int().nonnegative(),
  // BP-030.
  /**
   * Whether git read `commits` against the run's base. `false` when it
   * couldn't, and `commits` is a fallback zero: show the count as unknown.
   * `null` on an output kept before it existed.
   */
  commitsVerified: z.boolean().nullable().default(null),
  // BP-030.
  /**
   * The commit the run's branch was cut at, so `git log <baseCommit>..<branch>`
   * lists the run's commits. `null` for a run with no repository, or one whose
   * record names no base. Defaulted so an output kept before it parses.
   */
  baseCommit: z.string().nullable().default(null),
  // BP-030.
  /** The run's checkout, where its branch is checked out. `null` for a run with no repository. Defaulted. */
  path: z.string().nullable().default(null),
  /** Whether the host's judge read the run before it settled. */
  judged: z.boolean(),
  // BP-030.
  /**
   * How a person's review of the run's changes ended (`reviewChanges`):
   * `"accepted"` is the only value meaning a person accepted them;
   * `"deadline"` means nobody reviewed them before the host's deadline. `null`
   * when no review was asked. Defaulted so a decision kept before it parses.
   */
  review: z.enum(["accepted", "deadline"]).nullable().default(null),
  // FIX-2543; BP-030.
  /**
   * Where an accepted run's work went, when the person chose a
   * way to land it: the pull request opened from its branch, or the base
   * branch it was merged into and the commit that branch is at. `null` when
   * none was chosen. Defaulted so an output kept before it parses.
   */
  landed: landedSchema.nullable().default(null),
  // FIX-2578; BP-030.
  /**
   * The pull requests the task waited on (`awaitPullRequests`), as
   * last read when it settled: merged ones, and closed ones noted beside
   * them. `null` when it waited on none. Defaulted so an output kept before
   * it parses.
   */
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

// FIX-2543.
/**
 * A person's answer to the review of a run's changes: accept them, or ask for
 * changes in words. An accept may name how the work lands (`land`):
 * `pull-request` pushes the run's branch and opens a pull request; `merge`
 * merges it into the base branch of the person's checkout. Offered only on a
 * host that can land (`WorkspaceHost.land`), as the review's `data.lands`.
 * An accept that lands nothing may `close` the task at once: it completes
 * now rather than waiting on its pull requests to merge or close (the
 * review's `data.awaitsPullRequests`). `close` with a `land` is refused.
 */
export const harnessReviewAnswerSchema = z.union([
  // FIX-2658: the person's note on an accept, for a landing that fails.
  z.object({ verdict: z.literal("accepted"), land: z.enum(["pull-request", "merge"]).optional(), words: z.string().optional(), close: z.never().optional() }),
  // FIX-3023: closing lands nothing, so an answer with both `close` and `land` matches neither accept and is refused.
  z.object({ verdict: z.literal("accepted"), close: z.literal(true), words: z.string().optional(), land: z.never().optional() }),
  // A word, not just space: a revision with none is refused when it is given.
  z.object({ verdict: z.literal("revise"), words: z.string().regex(/\S/) }),
]);
export type HarnessReviewAnswer = z.infer<typeof harnessReviewAnswerSchema>;

/**
 * What `decide` hands the steps after it: what a judge reads, or `null` when
 * no judge runs. The output itself goes only on state (`decided`).
 */
const decisionSchema = harnessJudgeInputSchema.nullable();

// Persisted manager runs already require a nonnegative count. Session turns have historically accepted any integer.
const managerApprovalSchema = toolApprovalStateSchema.extend({ steps: z.number().int().nonnegative().default(0) });
const EMPTY_APPROVALS = managerApprovalSchema.parse({});

/**
 * The manager's per-run values.
 *
 * Sequencer state, not session state: `defineFlow` refuses a dispatched worker
 * that declares session state, because the entry runs in a child session it
 * may share with other rows, where two blocks choosing one key with different
 * shapes corrupt each other silently.
 */
const managerStateSchema = z.object({
  /**
   * The board this run's task was claimed on, when it was read from the claim
   * rather than from the fixed board. Recorded when the run opens; every read
   * and write of the board goes through it.
   */
  claim: stateClaimSchema.nullable().default(null),
  /** The board segment of the run's identity (`runBoardSegment`). */
  epic: z.string().nullable().default(null),
  issue: z.string().nullable().default(null),
  /** The tracker issue the task names (`ModeRunContext.trackerIssue`); `null` for none. */
  trackerIssue: z.string().nullable().default(null),
  phase: z.string().nullable().default(null),
  topic: z.string().nullable().default(null),
  taskId: z.string().nullable().default(null),
  attempt: z.number().nullable().default(null),
  // FIX-2133 D3.
  /**
   * The claim this run holds, as the claim gate (or the board's drain) stamped
   * it when it claimed the turn: the task, its attempt, and its turn
   * generation. Every write this run makes to the task presents
   * it, never a ticket minted from the row as it stands later. Two turns can
   * share an attempt (an answered question owes one more), so a write is this
   * run's only while the row is still on the ticket's turn.
   */
  ticket: taskClaimTicketSchema.nullable().default(null),
  /** Which run of the manager's on this issue-phase this is: the ask marker's second number (`./ask`). */
  run: z.number().nullable().default(null),
  workspacePath: z.string().nullable().default(null),
  branch: z.string().nullable().default(null),
  /**
   * When this run opened (epoch ms): the branch check writes only pull
   * requests created since, so a reused branch's older ones are not this
   * run's. `null` on a run recorded before it was kept: every pull request on
   * the branch counts.
   */
  openedAt: z.number().nullable().default(null),
  /**
   * The session the LAST attempt's harness confirmed it was in, captured before
   * this attempt's opening write clears the row's copy (see `openRun`).
   *
   * Read by exactly one thing: the `resume` resolver handed to the harness. It
   * reaches no phase and no prompt.
   */
  previousSessionId: z.string().nullable().default(null),
  // FIX-2878.
  /**
   * The model this attempt runs: the one the host's run settings name (the
   * task's frozen model). Read by one thing: the `model` resolver handed to
   * the harness. `null` with none: the harness's own options pick.
   */
  runModel: harnessModelSchema.nullable().default(null),
  // FIX-2878; BP-030.
  /**
   * The plan setting the task's first claim froze, as the claim hands it on
   * (`runSettings.plan`), so every turn knows whether it is a plan run without
   * a store read. `null` when no claim handed one (a fixed board, a record
   * frozen before plan was resolved, state from before it was kept): the run
   * record is read instead.
   */
  runPlan: z.boolean().nullable().default(null),
  /** The task's goal, as handed to this attempt: what a judge reads the answer against. */
  goal: z.string().nullable().default(null),
  // FIX-2578.
  /**
   * The external wait this turn is the wake of (`awaitPullRequests`): its answer reaches the run as news on its pull request.
   * `null` on any other turn.
   */
  wake: z.string().nullable().default(null),
  // FIX-2884.
  /**
   * What the wake found when a person's words woke it and its pull requests had
   * merged or closed: the lead those words reach the run under, in place of the
   * one for a pull request still open. Non-null only when `wake` is, and the
   * mark that this turn only answers (no review, no judge's verdict) and that
   * its run is fed `read-only`. A retry of the turn restores it
   * from the run record. `null` on any other turn.
   */
  wakeNews: z.string().nullable().default(null),
  // FIX-2086.
  /** How many more harness steps this request ran for a steer. Each names that read. */
  steerSteps: z.number().nullable().default(null),
  // FIX-2389.
  /**
   * This try's tool approvals (`approveTools`): the call the run
   * is stopped on, waiting for a person (`null` while none is), the grants
   * the answers left (per try, never on the task), and how many steps
   * an answer resumed. `null` until the first call is held.
   */
  approvals: managerApprovalSchema.nullable().default(null),
  /**
   * What `decide` decided, for the step that settles it once a judge (if
   * any) has read the run: the output to return, and whether the task is held
   * on the run's question (`asked`: nothing left to settle) or passed its
   * check (to complete, or not, on the judge's verdict).
   */
  decided: z
    .object({
      settle: z.enum(["asked", "complete"]),
      output: managerOutputSchema,
      /**
       * The commits read once by `decide`, for the review step's prompt and
       * its one test of "made changes": skipped only on a verified zero.
       */
      changes: z
        .object({ count: z.number().int().nonnegative(), subjects: z.array(z.string()), log: z.array(runCommitEntrySchema).optional(), verified: z.boolean() })
        .nullable()
        .default(null),
      // FIX-2384; BP-030.
      /**
       * What those commits changed, file by file, read once by `decide` when
       * the run will be reviewed, for the review's prompt and its
       * data. `null` when no review reads it, and on a decision kept before
       * it was read.
       */
      diff: runDiffSchema.nullable().default(null),
      // FIX-2782; BP-030.
      /**
       * This round's commits, read once by `decide` when the run will be
       * reviewed and the branch had commits before the round. `null` when the
       * round is the whole branch, when no review reads it, and on a decision
       * kept before it was read.
       */
      round: z
        .object({ count: z.number().int().nonnegative(), subjects: z.array(z.string()), log: z.array(runCommitEntrySchema).optional(), verified: z.boolean() })
        .nullable()
        .default(null),
      // FIX-2163.
      /**
       * How this decision's review ended: `accepted` or `deadline`
       * settle on it; `revise` and `cancelled` must not complete the run.
       * `null` when no person reviewed it: no review was asked, or (with
       * `landed` set) the work went onto a pull request already open, unasked.
       */
      reviewed: z.enum(["accepted", "deadline", "revise", "cancelled"]).nullable().default(null),
      /** The user's accept closed the task at once: it settles without waiting on its pull requests. */
      closed: z.boolean().default(false),
      // FIX-2543.
      /** Where an accept that named a way to land sent the work. `null` otherwise. */
      landed: landedSchema.nullable().default(null),
      /** The checks the phase's `isDone` ran (`commandCheck`), for the review's `data`. `null` when it ran none. */
      checks: z.array(commandCheckResultSchema).nullable().default(null),
    })
    .nullable()
    .default(null),
  // FIX-2658; BP-030.
  /**
   * An accepted landing handed to the coding session after it failed: how it
   * lands, the person's note, and each try so far. The review tries it again
   * when the session's step comes back, without asking. `null` otherwise.
   */
  landing: z
    .object({
      land: z.enum(["pull-request", "merge"]),
      words: z.string().nullable(),
      attempts: z.array(z.object({ land: z.enum(["pull-request", "merge"]), message: z.string() })),
    })
    .nullable()
    .default(null),
  // BP-030.
  /**
   * The checkout lease this attempt holds, as a VALUE — see
   * `CheckoutLease.token`.
   *
   * It lives here rather than in a module-level table because the release has
   * to be reachable from two exits that share nothing but this state: the
   * harness step's settle hook (synchronous, handed only a context) and the
   * chain's rescue. A live handle had nowhere to live but a process-wide map
   * keyed by request; a value has the run's own state.
   *
   * `.nullable().default(null)` on both, so a run row persisted before this
   * change still parses.
   */
  lockPath: z.string().nullable().default(null),
  leaseToken: z.string().nullable().default(null),
  // BR-19.
  /**
   * The repository and base this run was first provisioned from, read off its
   * run record when the attempt opened. A retry provisions from these rather
   * than from whatever its source answers now. `null` before the
   * first provision, and on a record written before they were kept.
   */
  remote: z.string().nullable().default(null),
  baseRef: z.string().nullable().default(null),
  baseCommit: z.string().nullable().default(null),
  // BP-030.
  /** The branch `baseRef` named when the run's branch was cut, off its record: what the base's tip is read from. */
  baseBranch: z.string().nullable().default(null),
  // FIX-2782; BP-030.
  /**
   * The commit the checkout was on when this attempt provisioned it: where
   * this round's commits start. It is the base on a new branch, and later on
   * one that already had commits, so a review can list this round's apart.
   * `null` before the provision, for a run with no repository, and on a run
   * recorded before it was kept.
   */
  roundStart: z.string().nullable().default(null),
  // FIX-2878; BP-030.
  /**
   * On a plan harness's run (`harnessAccess` `read-only`), the run record's
   * `planBaseline`: what the checkout ignored and its git settings when it was
   * made, which the plan-run check compares after the turn. `null` on any
   * other run, and on state from before it was kept.
   */
  planBaseline: runRecordStateSchema.shape.planBaseline,
  /** The run was first provisioned as kept files alone, read off its run record with them. */
  filesOnly: z.boolean().nullable().default(null),
  /**
   * The place this attempt was provisioned into, as the workspace host
   * described it — what a save hands back to the host. `null` until
   * provisioned, and again once its kept files were saved and released.
   */
  place: z.custom<WorkspacePlace>().nullable().default(null),
  /**
   * The run record's `place` when this attempt opened: the host the run was
   * last ready on. Handed to `provision` and never written back from here.
   */
  recordedPlace: z.object({ host: z.string(), state: placeStatusSchema }).nullable().default(null),
  /**
   * The run record's `held`, read when the attempt opened and kept current by
   * every hold this attempt writes: the key a new hold replaces.
   */
  held: heldSchema.nullable().default(null),
});


/**
 * An attempt failed. Carries only a message — the board captures it as
 * `feedback`, which is how the next attempt is told why this one stopped.
 */
export class HarnessAttemptFailed extends Error {
  constructor(message: string) {
    super(message);
    this.name = "HarnessAttemptFailed";
  }
}

/**
 * The run's workspace refused it: its source answered `refused`, or the host
 * would not provision what the source named. The same answer next time, so
 * the recorder ends the row on this attempt instead of retrying.
 */
export class HarnessRunRefused extends TaskEndsForGoodError {
  constructor(message: string, options: { taskId: string; ending: "errored" | "cancelled" }) {
    super(message, options);
    this.name = "HarnessRunRefused";
  }
}

/**
 * This attempt is no longer the live one.
 *
 * Distinct from {@link HarnessAttemptFailed} because it is not a failed
 * attempt — §9's taxonomy puts a lost claim in neither class: the attempt
 * writes nothing and leaves the row to be recovered. Throwing is still the
 * right exit, because the board's own fenced recorder declines a settlement
 * from a lost claim, so nothing is settled and no retry is spent.
 */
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
 * Write through the fence and **read the answer**.
 *
 * A fence whose refusal is discarded is not a fence. Every refusal here means
 * the same thing — a replacement holds the row — and the only correct response
 * is to stop: continuing spends paid agent execution on work that belongs to
 * another attempt, and can take the checkout ahead of its rightful holder,
 * which is obligation B's harm reached through the mechanism meant to prevent
 * it.
 *
 * This is the same shape as the SDK reporting an errored verdict that nobody
 * reads — the defect decision 1 exists to remove, occurring inside this lab's
 * own fence.
 */
async function fenced(
  write: Promise<RunRecordWrite>,
  where: string,
): Promise<void> {
  if ((await write) === "refused") throw new HarnessAttemptSuperseded(where);
}

/**
 * The tenant a request resolved to.
 *
 * **One derivation, exported, because two places enforce it.** The flow's
 * per-action gate refuses before the board is touched; the manager refuses
 * before the work executes. If they computed the tenant differently — one
 * defaulting, the other not — the gate would pass a request the manager then
 * rejects mid-run, which is the charged-attempt failure the gate exists to
 * remove, reintroduced by a second copy of one rule.
 *
 * **Absence is the value.** An untenanted request resolves to `undefined`, and
 * that is compared directly — it is not folded into a placeholder name. The
 * earlier version defaulted to a literal, which made a real tenant of that name
 * and no tenant at all the same fact: they shared a board while
 * `tenantSegment` kept them in different checkouts, so a task could execute
 * against a tree that was not its own. Presence is carried by the type here and
 * tagged by `tenantSegment` in every derived identity.
 */
export function requestTenant(ctx: RequestIdentityContext): string | undefined {
  return runPrincipal(ctx).tenantId;
}

/** How a tenant reads in a message. Absence is a fact, so it gets words. */
export function describeTenant(tenantId: string | undefined): string {
  return tenantId === undefined ? "no tenant" : `"${tenantId}"`;
}

/**
 * Read the typed payload off the worker input: the `{ issue, phase }` a
 * feature row carries, or `undefined` for a row that names no feature work (a
 * task a conversation filed), whose task id then stands in for the issue.
 *
 * On a board read from the claim, feature work is named by the host's
 * `trackerIssueOf` when it passes one, and otherwise only under
 * {@link HARNESS_FEATURE_KEY}; the rest of `input` is the filer's own, so a
 * plain `issue` or `phase` there says nothing. A row whose key holds anything
 * but both as strings is refused: such a row is never run as a task that
 * names no feature. A refusal, not a failed attempt, because a retry reads the
 * same row.
 *
 * A fixed board's rows are feature rows only, as they always were, with the
 * payload at the top of `input`: one without a usable payload is a failed
 * attempt there, never a task naming none.
 */
function taskPayload(
  input: { input?: unknown; taskId: string },
  fixedBoard: boolean,
  trackerIssueOf: ManagerOptions["trackerIssueOf"],
): { issue: string; phase?: string } | undefined {
  if (!fixedBoard && trackerIssueOf !== undefined) {
    const issue = trackerIssueOf(input.input);
    return issue === undefined ? undefined : { issue };
  }
  if (fixedBoard) {
    const parsed = harnessTaskInputSchema.safeParse(input.input);
    if (parsed.success) return parsed.data;
    throw new HarnessAttemptFailed(
      `[harness-manager] task ${input.taskId} carries no usable issue/phase payload: ` +
        `${parsed.error.issues.map((i) => `${i.path.join(".")} ${i.message}`).join("; ")}`,
    );
  }
  const parsed = parseHarnessFeature(input.input);
  if (parsed === undefined) return undefined;
  if (parsed.success) return parsed.data;
  throw new HarnessRunRefused(
    `[harness-manager] task ${input.taskId} names only part of a feature payload: ` +
      `${parsed.error.issues.map((i) => `${HARNESS_FEATURE_KEY}.${i.path.join(".")} ${i.message}`).join("; ")}. ` +
      `Feature work names an issue, and optionally a phase.`,
    { taskId: input.taskId, ending: "errored" },
  );
}

/**
 * The manager's per-run values, as the blocks that declare
 * {@link managerStateSchema} are handed them.
 */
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

// FIX-2163; FIX-2782.
/**
 * What a person reviewing a run's changes reads: what was asked and the
 * run's own summary, the commits (this round's first, when the branch had
 * earlier ones), or that they couldn't be read, where the pull requests are,
 * and the judge's verdict as information.
 */
function reviewPrompt(
  changes: RunCommits | null,
  branch: string | null,
  read: HarnessJudgeVerdict | null,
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
  lines.push(
    read === null
      ? "No judge read this run."
      : `The judge: ${read.verdict} (${read.confidence.toFixed(2)})${read.verdict === "done" ? "" : ", under its floor"}: ${read.reason}`,
  );
  lines.push("The judge's verdict is information, not approval. Accept the changes, or ask for changes in words.");
  return lines.join("\n");
}

/** What the feed says once an accepted run's work landed: where it went, and what comes next. */
function landedLine(landed: Landed): string {
  return landed.kind === "pull-request"
    ? landed.existing === true
      ? `Pushed ${landed.branch} to pull request #${landed.number}, already open into ${landed.base}: ${landed.url}. Next: review and merge it.`
      : `Opened pull request #${landed.number} from ${landed.branch} into ${landed.base}: ${landed.url}.` +
        (landed.baseGone === undefined ? "" : ` ${landed.baseGone} is gone from the remote, so it goes into ${landed.base}, the default branch.`) +
        ` Next: review and merge it.`
    : `Merged ${landed.from} into ${landed.branch} in ${landed.checkout}, now at ${landed.commit.slice(0, 12)}. Next: push ${landed.branch} when you're ready.`;
}

// FIX-2658, FIX-2858.
/**
 * Landing refusals no coding run can fix: the host can't land here, its
 * remote can't be used, or GitHub refused the pull request itself (the only
 * thing a run could do about that is open one on its own, outside the
 * landing). These go straight back to the person.
 */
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

// FIX-2781.
/** What a review asked again says about the pull request a run's work goes onto. */
function onPullRequestLine(open: ExistingPullRequest): string {
  return `The work goes onto pull request #${open.number}, already open from ${open.branch}: ${open.url}. No second pull request is opened.`;
}

/** An open pull request as the review card links it, or `null` when there is none or its link isn't a pull request's. */
function openPullRequestOf(open: ExistingPullRequest | null): ReviewPullRequest | null {
  const ref = open === null ? null : pullRequestRefFromUrl(open.url);
  return ref === null ? null : { number: ref.number, url: ref.url };
}

// FIX-3008.
/** The pull request a review names, as a task pull request: what its stop is ended by, and what that end reads. */
function reviewedPullRequest(open: ExistingPullRequest | null): TaskPullRequest | null {
  const link = open === null ? null : pullRequestRefFromUrl(open.url);
  if (link === null) return null;
  return { key: pullRequestKey(link), host: link.host, repository: `${link.owner}/${link.name}`, number: link.number, url: link.url, title: null };
}

// FIX-2920.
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

/** The most characters a pull request's title keeps. */
const PULL_REQUEST_TITLE_CHARS = 72;

/**
 * An accepted run's pull request text: its one commit's subject (or the
 * task's goal) as the title; the goal, the commits, the checks and the
 * judge's verdict as the body.
 */
function pullRequestText(
  state: ManagerState,
  decision: NonNullable<ManagerState["decided"]>,
  read: HarnessJudgeVerdict | null,
): { title: string; body: string } {
  const subjects = decision.changes?.subjects ?? [];
  const goal = (state.goal ?? "").trim();
  const first = subjects.length === 1 ? subjects[0]! : (goal.split("\n")[0] ?? "").trim() || (subjects[0] ?? `Changes on ${state.branch}`);
  const title = first.length > PULL_REQUEST_TITLE_CHARS ? `${first.slice(0, PULL_REQUEST_TITLE_CHARS - 1)}…` : first;
  const body: string[] = [];
  if (goal !== "") body.push(goal, "");
  if (subjects.length > 0) body.push("Commits:", ...subjects.map((subject) => `- ${subject}`), "");
  const checks = decision.checks ?? null;
  if (checks !== null && checks.length > 0) body.push(`${commandChecksSummary(checks)}.`, "");
  body.push(read === null ? "No judge read this run." : `The judge: ${read.verdict} (${read.confidence.toFixed(2)}): ${read.reason}`);
  body.push("", "Opened from a coding run a person reviewed and accepted.");
  return { title, body: body.join("\n") };
}

// FIX-2268.
/**
 * The pull request an accept opened, written to the run session's record
 * (`observed-pull-requests`) so every reader of the record shows
 * it. Never throws: a record that can't be written is a status note.
 */
async function recordLandedPullRequest(ctx: BlockContext, landed: Extract<Landed, { kind: "pull-request" }>): Promise<void> {
  const collection = ctx.resources?.[OBSERVED_PULL_REQUESTS] as PullRequestCollection | undefined;
  const link = pullRequestRefFromUrl(landed.url);
  if (typeof collection?.upsert !== "function" || link === null) return;
  try {
    await writePullRequests(collection, [{ ...link, state: "open", branch: landed.branch }], {
      source: "branch",
      requestId: ctx.request.identity.id,
      onRecorded: pullRequestRecordedOf(ctx.response),
    });
  } catch (error) {
    ctx.emit.status(`The pull request was not recorded: ${error instanceof Error ? error.message : String(error)}`, { transient: false });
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

/**
 * Everything one worker can legitimately spend, end to end.
 *
 * **The shutdown budget has to cover the whole worker, not the agent step.**
 * `dispatchDrainTimeoutMs` was set to `runTimeoutMs`, which is only one of four
 * things a claimed row does before it settles — and the engine carves its
 * cancellation reserve OUT of that budget rather than adding to it, so the
 * effective wait was already *less* than the agent's own deadline. A valid run
 * near its deadline was cancelled before it could produce a verdict, and the
 * row it was working settled on an outcome nothing had decided.
 *
 * The four terms, in the order a worker spends them:
 *
 * 1. `waitMs` — the lock wait. A worker queued behind another attempt's tree is
 *    working, not stuck, and cancelling it is the same defect.
 * 2. the provisioning budget — one deadline for all of git, see
 *    the workspace host's `provisionTimeoutMs`.
 * 3. `runTimeoutMs` — the agent. A run capped on time by its host is waited
 *    out to its cap. The default cap (4 hours) and no cap (`0`) are not a
 *    length a shutdown should wait out, so the host names how long a
 *    shutdown gives the run before cancelling it (`codingDrainBudgetMs` gives
 *    it 20 minutes). A shutdown can promise a run that much, not its end.
 * 4. the network calls after the agent: the completion check, the prompt
 *    builder, and the branch check for the run's pull requests
 *    (`checkBranchPullRequests`), each bounded by `NETWORK_CALL_TIMEOUT_MS`.
 *
 * **The margin is deliberate and is not a mirrored constant.** The engine
 * reserves a share of this budget for unwinding cancelled children — a fraction
 * capped by a flat value, both module-private. Copying either would be a silent
 * coupling to a number we do not own, so instead the budget is scaled past the
 * largest reserve that fraction can take and given absolute slack on top. If the
 * engine's reserve changes, this is generous rather than wrong; the failure mode
 * is a longer worst-case shutdown wait, which is bounded and visible, instead of
 * a cancelled run, which is neither.
 */
/**
 * Core's `withTimeout`, with the conductor's verdict on top.
 *
 * All this adds is *whose fault it is*: a hook that misses its deadline is a
 * failed attempt, not a conductor defect, so it rejects with
 * {@link HarnessAttemptFailed} and the board records that message as the next
 * attempt's feedback. The wording differs from core's for the same reason — a
 * person reading the feedback is being told the hook did not answer, not that a
 * timer expired.
 */
export async function withDeadline<T>(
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

/**
 * How long the manager waits, after the completion check's time is up and its
 * signal aborted, for the check to stop before it lets the checkout go.
 */
export const DONE_STOP_GRACE_MS = 5_000;

// FIX-2794.
/**
 * How often, at most, a run's events mark its checkout lock live. A run's
 * events can come many a second; one touch of the lock file in ten seconds
 * keeps it far inside the five minutes its stale window adds past the hold.
 */
const LOCK_REFRESH_MS = 10_000;

export function harnessDrainBudgetMs(options: {
  /** How long a shutdown waits for the agent: the run's cap when it has one, else the host's own wait. */
  runTimeoutMs: number;
  provisionTimeoutMs?: number | undefined;
  ownershipWaitMs: number;
  /** The manager was given a judge, which runs after the completion check, bounded the same way. */
  judge?: boolean | undefined;
  /** The phase's `doneTimeoutMs`, when it set one (`commandCheck`): the completion check's bound in place of a minute. */
  doneTimeoutMs?: number | undefined;
}): number {
  const work =
    options.ownershipWaitMs +
    (options.provisionTimeoutMs ?? GIT_TIMEOUT_MS) +
    options.runTimeoutMs +
    // The completion check, the prompt builder and the branch check for the
    // run's pull requests. Each is bounded by this constant, and the budget has
    // to reserve time for each — a bound the budget does not account for is as
    // wrong as no bound.
    NETWORK_CALL_TIMEOUT_MS * 2 +
    (options.doneTimeoutMs ?? NETWORK_CALL_TIMEOUT_MS) +
    DONE_STOP_GRACE_MS +
    (options.judge === true ? NETWORK_CALL_TIMEOUT_MS : 0);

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

/**
 * Resolve the ownership bounds and check them, once.
 *
 * Pure and exported because **two callers need the resolved numbers**: the
 * manager enforces them, and the flow needs `waitMs` to size the drain budget.
 * Re-deriving in the second place is how the last three defects on this branch
 * happened, so there is one derivation and it is called twice.
 */
export function resolveOwnership(options: {
  /** The longest the run step holds the lock without marking it live: a manager's silence window, or a holder's whole deadline. */
  runTimeoutMs: number;
  provisionTimeoutMs?: number | undefined;
  ownership?: Partial<OwnershipBounds> | undefined;
  /**
   * The phase's `doneTimeoutMs`, when it set one. The completion check holds
   * the lock again, fresh, for up to this long plus the stop grace, so it is
   * a third tail beside the run and the cleanup.
   */
  doneTimeoutMs?: number | undefined;
}): { ownership: OwnershipBounds; maxLockHeldMs: number } {
  // FIX-2794: for a manager this is its silence window, not a run's length.
  // A run marks the lock live on every event and is stopped once silent for
  // the window, so the window is the longest its lock goes unmarked (see the
  // manager's `resolveOwnership` call). A holder that never marks the lock
  // (the session door's talk turn) passes its whole deadline.
  const { runTimeoutMs } = options;
  // **How long a live attempt can legitimately hold the lock.**
  //
  // Not `runTimeoutMs`. The lock is acquired BEFORE the checkout is provisioned
  // — deliberately, so a displaced attempt cannot switch branches under its
  // replacement — and provisioning is git, which on a large repository takes
  // minutes. The run's own deadline only starts at the agent step, so a stale
  // window sized against it alone can elapse while the holder is still inside
  // `worktree add`: the replacement declares the lock stale, clears it, and two
  // agents mutate one checkout. Obligation B, defeated by arithmetic.
  //
  // `provisionBudget` is a bound and not an estimate — it is the same number
  // provisioning is given as a SINGLE deadline for the whole operation, so the
  // two cannot drift. That it is one deadline rather than one timeout per git
  // call is what makes this arithmetic true: provisioning runs up to three
  // commands back to back, so a per-call bound of N would let the real hold
  // reach 3N while this sum said N.
  //
  // **What follows provisioning is a fork, not a sequence — so the second term
  // is a maximum, not a sum.** Provisioning either refuses, in which case it
  // discards the checkout it just made and throws before any agent is
  // dispatched, or it succeeds, in which case the run happens and that cleanup
  // never does. One lock, two mutually exclusive tails.
  //
  // Both tails have to be counted, and leaving the cleanup one out was a real
  // gap: it cannot draw from `provisionBudget` — the case it exists for is that
  // budget running out — so on the refusal path the hold genuinely outlasts
  // provisioning. Unaccounted, a slow cleanup runs past the point a waiter may
  // call this lock stale, and two attempts prune the same worktree bookkeeping:
  // the same defeat-by-arithmetic the paragraph above describes, through the
  // door added to prevent a wedge.
  //
  // Adding all three instead would price a run and its own cancellation as if
  // they happened back to back. That is not conservatism with no cost — this
  // number is the floor `staleAfterMs` is REFUSED against, so every millisecond
  // of slack rejects deployments whose configuration is in fact safe.
  const provisionBudget = options.provisionTimeoutMs ?? GIT_TIMEOUT_MS;
  const doneHoldMs = (options.doneTimeoutMs ?? NETWORK_CALL_TIMEOUT_MS) + DONE_STOP_GRACE_MS;
  const maxLockHeldMs =
    provisionBudget + Math.max(runTimeoutMs, CHECKOUT_CLEANUP_TIMEOUT_MS, doneHoldMs);

  const ownership: OwnershipBounds = {
    // Sized against the lease-renewal lag that produces overlap, and well
    // inside the run's own deadline: an ordinary reclaim resolves in seconds.
    // **At least the stale bound**, or a waiter gives up on a lock it was about
    // to be allowed to take. With a dead host the board reclaims after the
    // lease, but the lock is not stale-eligible until `staleAfterMs` — so a
    // shorter wait times out, throws, and spends a retry, and repeated wakes
    // exhaust the budget on infrastructure long before takeover is permitted.
    //
    // The alternative — not charging lock waits as coding failures — needs an
    // exit that neither completes nor fails the row, and that third outcome is
    // exactly what this spec defers to LAB-139. So the bound moves instead: it
    // costs latency on a genuinely wedged tree and no design change.
    // **Strictly longer than the stale window, by at least one poll.** See the
    // check below for why equal is not enough; the default has to satisfy the
    // rule it is the reference for.
    waitMs:
      options.ownership?.waitMs ??
      maxLockHeldMs + 300_000 + (options.ownership?.pollMs ?? 1_000),
    pollMs: options.ownership?.pollMs ?? 1_000,
    // Past the longest legitimate hold — the run's deadline AND the
    // provisioning that precedes it — so a lock is declared stale only once no
    // live attempt could still hold it. That is what removes the need for a
    // heartbeat.
    staleAfterMs: options.ownership?.staleAfterMs ?? maxLockHeldMs + 300_000,
  };

  // The default satisfies this by construction; an override can break it, and
  // the breakage is silent and severe. A stale window inside the legitimate
  // hold — the run's deadline plus provisioning — means a live attempt's lock
  // ages past "stale" while it is still
  // working, so a replacement clears it and two coding agents mutate one
  // checkout — obligation B violated by configuration rather than by a race.
  // Refused at construction because there is no runtime moment at which the
  // mistake announces itself.
  // **Strictly longer, and by at least one poll — equal is a boundary that never
  // resolves.** `acquireCheckout` tests `age > staleAfterMs`, so a waiter whose
  // wait EQUALS the stale window reaches its deadline at the exact moment the
  // lock becomes eligible and times out instead of taking over. The defaults
  // were equal, so this was not an exotic override: the ordinary configuration
  // charged a coding retry for a dead holder it was about to be allowed to
  // reclaim.
  //
  // One poll interval of headroom, because eligibility is only observed on a
  // poll: a wait that ends between two passes is a wait that never looked.
  //
  // What this does NOT fix, stated so nobody reads more into it: a lock created
  // AFTER the waiter started can always age past the waiter's deadline. That
  // holder is fresh rather than dead, so timing out is the correct answer there
  // — the guarantee bought here is for a lock the waiter found already held.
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
 * Every collection the manager and its phase read, as ONE capability.
 *
 * A factory rather than a singleton, because the set is per-conductor: the
 * board ledger is registered under its own collection id, and that id
 * partitions by tenant and epic. The capability's name carries the same id for
 * the same reason — two conductors in one process are two capabilities, and a
 * shared name is a merge collision.
 *
 * **The widened return type is load-bearing, not decoration.** Left to
 * inference, the capability's resources are a literal object type, which
 * narrows `ctx.resources` AND `ctx.targets` on every block that lists it — and
 * a narrowed `BlockContext` is not assignable to a plain one, so all fourteen
 * helper calls in this file would need a cast to `BlockContext` back. That is the
 * invariance trap {@link RequestIdentityContext} describes, reached from the
 * `uses` side. The accessor set is genuinely open here (a phase brings its
 * own), so declaring it open is the honest type as well as the usable one.
 */
function createManagerCapability(options: {
  /** The capability's name: the fixed board's id, or the manager's name when it has none. */
  name: string;
  /** What the follower writes, declared beside the run's own collections. */
  followerResources?: Readonly<Record<string, DeclaredResourceEntry>>;
  /** What the reply poster reads. */
  replyResources?: Readonly<Record<string, DeclaredResourceEntry>>;
  /** The fixed board's ledger collection id — also the accessor the fence reads it under. */
  boardCollectionId: string | undefined;
  /** The fixed board's ledger declaration — the same object the board itself registers. */
  boardCollection: DefinedTaskCollection | undefined;
  /** The index the open reviews' schedules are mirrored into, when the host checks their base. */
  reviewLandingIndex: ScheduleIndex | undefined;
}): DefinedCapability<
  string,
  Record<string, never>,
  never,
  Record<string, PresetDef>,
  undefined,
  Record<string, DeclaredResourceEntry>
> {
  const { boardCollectionId, boardCollection } = options;
  return defineCapability({
    name: `harness-manager:${options.name}`,
    resources: {
      [RUNS]: runRecordCollection,
      // FIX-3022: the user's open reviews, one schedule each, whose fire checks the review's base.
      [REVIEWS_OPEN]: openReviewsCollection(options.reviewLandingIndex),
      // Where `onUsage` records the subscription windows a run reports, in the
      // run owner's row. The usage flow declares the same definition object.
      [HARNESS_USAGE]: harnessUsageCollection,
      // Where the branch check writes the pull requests on the run's branch.
      // The harness blocks declare the same definition object.
      [OBSERVED_PULL_REQUESTS]: observedPullRequestsCollection,
      // The user's list of worktrees: the host writes the run's row when it
      // provisions the checkout and reads it again when the run settles.
      [WORKTREES]: worktreesCollection,
      // Declared so the fence can read the LIVE claim off the board row. The
      // board declares the same definition object, so this is one registration
      // rather than a second storage slot that looks like the first. A board
      // read from the claim is resolved by the host's resolver instead.
      ...(boardCollectionId !== undefined && boardCollection !== undefined
        ? { [boardCollectionId]: boardCollection }
        : {}),
      ...(options.followerResources ?? {}),
      ...(options.replyResources ?? {}),
    },
  });
}


/**
 * The pull requests on the run's branch, added to the run session's record
 * where it lacks them, stamped with this request. The harness block records
 * the ones its create calls name as they settle; this catches one opened any
 * other way. A run with no repository, or with no checkout yet, has no branch
 * to check. Never throws: a missing or signed-out `gh` is a status note.
 */
async function checkBranchPullRequests(ctx: ManagerContext, host: WorkspaceHost, worktree?: string | null): Promise<void> {
  // Read raw, not through `managerState`: a run that failed before its checkout has none, and that is not an error here.
  const state = ctx.sequencer?.state;
  if (state?.workspacePath == null || state.branch == null || !existsSync(state.workspacePath)) return;
  const worktrees = worktreesOf(ctx);
  // The repository the host pinned for the run's base: `gh` is told it, and never reads the run's checkout.
  // A host that rejects is a host with no pinned repository: this check never throws.
  const repository = await host
    .pullRequestRepository?.({ cwd: state.workspacePath, baseRef: state.baseRef ?? null, remote: state.remote ?? null })
    .catch(() => undefined);
  const result = await recordBranchPullRequests(ctx, {
    cwd: state.workspacePath,
    branches: [state.branch],
    ...(repository === undefined ? {} : { repository }),
    openedSince: state.openedAt ?? undefined,
    // The whole check, however many branches, inside the one network-call bound the drain budget reserves.
    timeoutMs: NETWORK_CALL_TIMEOUT_MS,
    ...(worktree != null && worktrees !== undefined ? { worktree: { collection: worktrees, key: worktree } } : {}),
  });
  if (result.status === "unavailable") {
    ctx.emit.status(`Pull requests on the run's branch were not checked: ${result.reason}`, { transient: false });
  }
}

/**
 * The issue a run's branch leads with: a task's tracker issue, on a board read
 * from the claim only. A fixed board's branch is already named for its issue.
 */
function branchIssue(claimBoard: boolean, trackerIssue: string | null | undefined): Pick<RunLocation, "trackerIssue"> {
  return claimBoard && trackerIssue != null ? { trackerIssue } : {};
}

// FIX-2086.
/**
 * Build the manager: one dispatched worker for one mode.
 *
 * A steer on the task is in the attempt's first prompt, and one that arrives
 * while a step runs is the next step of the same request.
 */
export function harnessManager(options: ManagerOptions): TaskWorker {
  const {
    boardCollectionId,
    boardCollection,
    ledgers,
    judge,
    reviewChanges = false,
    landAttempts = 3,
    awaitPullRequests = false,
    reviewLanding,
    onPullRequestRecorded,
    replies,
    issueSpec,
    trackerIssueOf,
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


  // **A board to read, named one way or the other.** A fixed board needs both
  // halves; without one, the resolver is the only way to a board.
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

  if (judge !== undefined && !(Number.isFinite(judge.floor) && judge.floor >= 0 && judge.floor <= 1)) {
    throw new Error(`[harness-manager] the judge's floor is a confidence, from 0 to 1; got ${judge.floor}.`);
  }

  // **The board id is checked HERE, not first at an attempt.** It becomes a
  // path segment and a git ref component in every run. Refused at the attempt,
  // the row is claimed, the checkout fails, and the retry budget is spent on a
  // name no retry can fix; refused here, the host fails before anything is
  // hired. The attempt still derives through the same function, so the two
  // cannot disagree.
  if (boardCollectionId !== undefined) assertDerivedIdentity("boardCollectionId", boardCollectionId);

  // **A mode is caller-owned validated configuration, so it is snapshotted.**
  // Held by reference, a host could swap `implement` for `review` after this
  // returns and leave the implement prompt and completion check attached to
  // rows both runtime guards now accept. Two levels, which is all the shape needs.
  const mode: ModeSpec = Object.freeze({ ...callerMode, doneWhen: Object.freeze({ ...callerMode.doneWhen }) });

  // **The mode's own preconditions, at the manager's door.**
  //
  // This used to live in one host's flow builder, which meant a host
  // constructing this manager directly — the documented way — silently skipped
  // it. What that costs is exactly what `validate` exists to prevent: a
  // permanent precondition failure landing AFTER a paid agent run, once per
  // retry, until the budget is gone. A preflight only one caller runs is not a
  // preflight.
  //
  // **Captured, not left on the mode.** What `validate` learns belongs to THIS
  // manager; a mode that stored it on itself would hand it to the next one.
  const validated = mode.doneWhen.validate?.(workspace);

  // The mode this manager actually runs: this construction's `validated` bound
  // into every run context, by a closure that belongs to it and nothing else.
  // Two managers from one `ModeSpec` get two wrappers, so neither can reach the
  // other's value — the property the mode cannot give itself, since the
  // snapshot above copies function references and not what they close over.
  //
  // Gated on the VALUE rather than on `validate` being defined, and the two are
  // equivalent: binding `undefined` produces a context whose `validated` is
  // `undefined`, which is what an unwrapped mode already receives. So a
  // `validate` that only refuses costs no allocation per run.
  //
  // **Both hooks, because the type promises both.** `validated` lives on
  // `ModeRunContext`, which `PromptRunContext` extends — so the instructions are
  // told they receive the value. Binding it into the done check alone made the
  // type a lie for the other half: a mode whose prompt depends on what
  // `validate` found would read `undefined` and build the wrong prompt,
  // silently, after a construction that succeeded.
  const runMode: ModeSpec =
    validated === undefined
      ? mode
      : Object.freeze({
          ...mode,
          instructions: (run: PromptRunContext) => mode.instructions({ ...run, validated }),
          doneWhen: Object.freeze({ ...mode.doneWhen, check: (run: CompletionRunContext) => mode.doneWhen.check({ ...run, validated }) }),
        });

  const host: WorkspaceHost = workspace;

  // FIX-2794.
  // Checked here, before anything is claimed: a timer handed a bad number
  // fails the claimed attempt instead (`assertPositiveInt`).
  const idleTimeoutMs = assertPositiveInt("harnessManager's idleTimeoutMs", options.idleTimeoutMs ?? DEFAULT_IDLE_TIMEOUT_MS);
  const branchPrefix = options.branchPrefix === undefined ? undefined : assertBranchPrefix(options.branchPrefix);
  const runCapMs = resolveRunCap("harnessManager's runTimeoutMs", runTimeoutMs);

  // **The run's term is its silence window, not its length.** A run has no
  // length bound short of its cap (4 hours by default, or none), so its hold on
  // the checkout can't be priced by one. What can be: every event the harness
  // sends marks the lock live (`onEvent`), and a run silent for the window is
  // stopped. So the longest a live run's lock goes UNREFRESHED is the window
  // (from the step's start, or its last event, to its stop), and that is the
  // term the stale window has to outlast. A harness that sends no events at
  // all is stopped at the window too, so the bound holds for it as well. The
  // refresh is throttled (`LOCK_REFRESH_MS`), well inside the five minutes the
  // stale window adds past this hold.
  const { ownership } = resolveOwnership({
    runTimeoutMs: idleTimeoutMs,
    provisionTimeoutMs: host.provisionTimeoutMs,
    doneTimeoutMs: runMode.doneWhen.timeoutMs,
    ...(options.ownership !== undefined ? { ownership: options.ownership } : {}),
  });

  // **Three accessors are the manager's and a capability may not claim them.**
  //
  // A capability whose resources carried `runs` would send this manager's
  // bookkeeping into a collection the status surface never reads — the row
  // would be written, and every read of it would answer nothing. One carrying
  // the board's accessor is worse: the live-claim fence would consult unrelated
  // rows, quietly defeating the whole attempt-fence mechanism while every test
  // that does not stage two attempts still passes. The usage record is the
  // third: a run's usage windows would land where the usage view never reads.
  //
  // Merging the manager's entries LAST would prevent all three, and it is the
  // wrong fix: the host's declaration would simply not work, with nothing
  // anywhere saying why. This fails loudly, naming the key.
  const RESERVED_ACCESSORS = new Set([RUNS, REVIEWS_OPEN, HARNESS_USAGE, ...(boardCollectionId !== undefined ? [boardCollectionId] : [])]);

  /** Refuse a capability set that claims one of the manager's accessors. */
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
      `[harness-manager] a capability on \`uses\` declares collection(s) ` +
        `${claimed.map((k) => `"${k}"`).join(", ")}, which the manager owns (${when}) — ` +
        `"${RUNS}" is the run record, "${HARNESS_USAGE}" is the usage record` +
        (boardCollectionId !== undefined
          ? `, and "${boardCollectionId}" is the board ledger the attempt fence reads`
          : "") +
        `. All ` +
        `are already available to the phase; declaring them again would replace ` +
        `the manager's own.`,
    );
  };

  // **Static entries are checked here; DYNAMIC ones are checked when they
  // resolve, and skipping them would have been a hole rather than a limit.**
  //
  // A dynamic `uses` entry is a function the framework calls per invocation, so
  // its capabilities cannot be inspected at construction. Passing it through
  // unchecked would let a host override `runs`, the usage record or the board ledger at
  // run time through a documented framework feature — a guard a host bypasses
  // by using the framework normally is not a guard.
  //
  // Refusing dynamic `uses` outright would close it too, and costs more than it
  // saves: conditional capabilities are a real thing hosts need. So each dynamic
  // entry is wrapped instead, and the same rule runs on what it actually
  // returns. The wrapper is transparent — it returns the entry's own value —
  // and the cost is one array scan per invocation on a path that already builds
  // a context.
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

  const managerCapability = createManagerCapability({
    name: boardCollectionId ?? `${name}:by-claim`,
    boardCollectionId,
    boardCollection,
    reviewLandingIndex: reviewLanding?.index,
    ...(onPullRequestRecorded?.resources !== undefined ? { followerResources: onPullRequestRecorded.resources } : {}),
    ...(replies?.resources !== undefined ? { replyResources: replies.resources } : {}),
  });

  /**
   * The board's rows as the SUBSTRATE sees them, not as a resource collection.
   *
   * The fence reads the ledger as a plain collection because all it needs is
   * two fields off the persisted row. The ask step needs a write, and a write
   * has to be the substrate's: the claim fence, the hold, and the lease it
   * drops all hang off the board's own ask rather than off fields this
   * manager writes by hand.
   *
   * Composed from the two exported pieces rather than reached for through
   * `board.capability`, because the capability does not exist yet when this
   * manager is constructed — the board is built FROM this worker. It is the
   * same resolve the board's own drain and its accessor perform, including the
   * frozen-assignee policy, which is read off the shared declaration here
   * rather than captured as a boolean per call site.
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

  /**
   * The board a claim names, through the host's resolver, or `undefined` when
   * the resolver does not answer for it or answers with another ledger or
   * board session than the claim names. Every read of a board read from the claim
   * goes through here.
   */
  const claimLedger = async (ctx: BlockContext, claim: StateClaim): Promise<TaskCollectionRef | undefined> => {
    const session = claim.session ?? undefined;
    const resolved = await ledgers?.(claim.collectionId, ctx, session);
    if (resolved === undefined) return undefined;
    if (resolved.collectionId !== claim.collectionId || resolved.session !== session) return undefined;
    return resolved;
  };

  // FIX-3022.
  /** The user's open reviews, which this manager declares. */
  const reviewsOpen = (ctx: BlockContext) =>
    (ctx.resources as Record<string, ResourceCollectionRef<JsonObject> | undefined> | undefined)?.[REVIEWS_OPEN];

  // FIX-2086.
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
    if (row === undefined || row.status !== "in_progress") return { steers: [], taken: [] };
    let taken: readonly string[] = [];
    if (board.takeSteers !== undefined && untakenSteers(row).length > 0) {
      // The claim this run holds, never one minted from the row now: a later
      // turn of the attempt holds another ticket, and its steers are its own.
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
   * Say on the task which phase of the run this is (*Preparing worktree…*,
   * *Checking the work…*, *Judge reviewing…*), through the same fenced
   * `reportProgress` the harness step's notes take, so a replaced attempt's
   * note declines. A reading, never part of the work: a failure only warns.
   * Each phase writes once, so the row is written a bounded number of times.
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
      console.warn(`[harness-manager] noting the run's phase failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  };

  /**
   * The attempt identity every run-record write is fenced against. On a board
   * read from the claim, the fence reads the row through the resolver at the
   * claim's ledger and board session, and compares its incarnation too.
   *
   * Every caller holds a block or harness-callback context, both a
   * `BlockContext`, which is what the row resolver reads through.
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

  /**
   * The board this task was claimed on, from the claim on the manager's input:
   * `null` for the fixed board (no claim, or a claim naming it with no
   * board session), the claim otherwise. Refused when this manager cannot read
   * the board the input names.
   */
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
   * Save the run's kept files, and let them go once saved.
   *
   * A save that fails is recorded on the run record's `lastSave` and leaves
   * the files live, so the next save point tries again with nothing lost; it
   * answers `false` rather than throwing. Conflicted and contested paths were
   * left as they were by the flush and are named on the record. A place with
   * no kept files (a fixed repository) writes nothing and answers `true`.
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
      error = cause instanceof Error ? cause.message : String(cause);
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

  // BR-6; BR-7; BR-8; BR-9.
  /**
   * Hold the run's repository work, where the host holds it: write the pack,
   * then switch the record to it, then drop the pack the record named before.
   * Beside every save point: turn end, a question, failure.
   *
   * Answers `false` when the hold failed, after recording why and keeping the
   * last good hold on the record; the caller decides whether that fails
   * the attempt. The pack and the record write are each tried a few
   * times first. A displaced attempt's record write is refused like every
   * other one, and nothing is dropped. With holding off, nothing runs.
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
      const failed = failedHeldRecord(previous, identity.attempt, Date.now(), cause instanceof Error ? cause.message : String(cause));
      await writeHeld(failed, "a failed hold was recorded");
      await ctx.sequencer!.patchState({ held: failed });
      return false;
    }
    if (hold === null || hold.unchanged) return true;

    // **The record switches after the pack is stored, to a key no earlier
    // hold used**: a machine dying before this write leaves the record on the
    // last good pack, and one dying after it leaves an orphan, never a gap.
    const held = heldRecordOf(hold, identity.attempt, Date.now());
    await writeHeld(held, "the run's work was held");
    await ctx.sequencer!.patchState({ held });

    // **Last, and only the key the record named before**: never the one just
    // written, and never one that parked the run, which stays as evidence. A
    // failed drop leaves an orphan for the sweep, not a failed hold.
    if (previous?.key != null && previous.key !== held.key && !previous.parked) {
      await host.dropHeld(place, previous.key).catch(() => undefined);
    }
    return true;
  };

  /**
   * Write where the run's place stands, where the host holds work. With
   * holding off this is never called and the record gains no `place`.
   */
  const recordPlace = async (ctx: ManagerContext, placeHost: string, placeState: PlaceStatus): Promise<void> => {
    await fenced(
      writeRunRecord(ctx, identityOf(ctx, ctx.sequencer?.state), {
        place: { host: placeHost, state: placeState },
      }),
      `the place was recorded ${placeState}`,
    );
  };

  // BR-25.
  /**
   * Provision the run's place through the host, handing it what the record
   * says, and write `place.state` around it in the order the rules give:
   * `provisioning`, then `lost` and `restoring` when the host reports them,
   * then `ready` naming this host. Until it is ready the record keeps
   * naming the host the place was last ready on, so a machine that dies mid-
   * rebuild never reads as the run's live place.
   *
   * A refusal settles the row as before. Held work that disagrees with the
   * record holds the task on a question for the run's owner, before any
   * harness runs. The host's setup command, when it runs, is said on the
   * stream; a failed one is said with its tail and the run goes on.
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
    const name = worktreeNameFor(location);
    try {
      const place = await host.provision(answer, {
        ...(worktrees !== undefined
          ? {
              worktrees: {
                collection: worktrees,
                owner: { kind: "run" as const, id: state.taskId ?? placeFor(location).join("/") },
                // Its entry in the worktrees resource reads as the branch and folder do (FIX-2657).
                ...(name !== undefined ? { name } : {}),
              },
            }
          : {}),
        place: placeFor(location),
        branch: state.branch!,
        ignored: ASK_MARKER_IGNORED,
        ...(recorded !== undefined ? { recorded } : {}),
        ...(holding ? { progress: (reported: "lost" | "restoring") => recordPlace(ctx, before!, reported) } : {}),
        // The host's setup command in a fresh checkout: the run waits on it,
        // and the stream says so, then says what broke if it failed.
        onSetup: () => ctx.emit.status("Setting up the worktree…"),
      });
      if (place.setup?.status === "failed") {
        ctx.emit.status(`Setup failed: ${place.setup.tail}`, { transient: false });
      }
      // A checkout left on another branch with uncommitted changes is the
      // run's to sort out; running on it would commit to the wrong branch.
      if (place.repo?.offBranch !== undefined) {
        throw new WorkspaceRefusedError("checkout-moved", place.repo.offBranch.message);
      }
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

  // FIX-2878.
  /**
   * A plan run's cut when its first provision made the checkout and failed
   * before the cut was recorded: the commit its branch was created at, from
   * the branch's reflog. Read only while the record says no agent turn has run
   * in the checkout, so nothing of the run's could have written that reflog;
   * `undefined` otherwise, and the plan check then fails closed on no cut.
   */
  const recoveredPlanCut = async (ctx: ManagerContext, cwd: string): Promise<string | undefined> => {
    if (harnessAccess !== "read-only") return undefined;
    const state = managerState(ctx.sequencer?.state);
    if ((await readRunRecord(ctx, identityOf(ctx, state).topic))?.agentTurnRan !== false) return undefined;
    return branchCut(cwd, state.branch!).catch(() => undefined);
  };

  /**
   * Hold the run's task on `question`, through the ask step (`./ask-step`):
   * the manager's one way to stop for a person. Stops the run when its turn
   * no longer holds the row.
   */
  const holdOnQuestion = async (ctx: ManagerContext, question: string): Promise<void> => {
    if ((await askStep(ctx, await runBoard(ctx), question)) === "superseded") {
      throw new HarnessAttemptSuperseded("the run's question held its task");
    }
  };

  // BR-19, BR-29, D2.
  /**
   * Ask the run's owner: its held work cannot be used here. The place goes
   * `lost`, the pack is marked so nothing ever drops it, the task is held on
   * the owner's question through the ask step, and the operator's log names
   * the run and the field, never the work's contents.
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

  /**
   * Open the row — BEFORE the attempt waits for anything.
   *
   * The checkout path is derived here rather than read back, so a task woken in
   * a coordinator session that never saw the previous run still resolves the
   * same directory (see `./workspace`).
   */
  const openRun = handler({
    name: "harness-manager-open-run",
    inputSchema: harnessManagerInputSchema,
    outputSchema: z.void(),
    sequencerStateSchema: managerStateSchema,
    // The host's capabilities too: the workspace's run source is asked here,
    // and a source that reads a collection resolves it off this context.
    uses: [managerCapability, ...(guardedUses ?? [])],
    execute: async (input, ctx) => {
      // **Which board, from the claim, checked against the row before
      // anything else.** The claim on the input is the entry adapter's copy of
      // the gate's ticket; the row at that ledger and board session is the
      // authority. It must be this task, on this attempt, still running, and
      // of the claim's incarnation when it names one; the incarnation found is
      // kept, so every later write is fenced against it too.
      let claim = claimFrom(input);
      const board = claim === null ? await boardTasks(ctx) : await claimLedger(ctx, claim);
      if (board === undefined) {
        throw new Error(
          `[harness-manager] task ${input.taskId} was claimed on ledger "${claim!.collectionId}", ` +
            `which this manager's resolver does not answer for at that session.`,
        );
      }
      // **The claim this run holds: its attempt AND its turn** (FIX-2133 D3).
      // An answered question owes its task one more turn on the same attempt,
      // so the attempt alone no longer tells this run from the next. The
      // ticket is the one the claim gate stamped when it claimed this turn,
      // and every later write presents it: the opening write below is fenced
      // on its turn, so a turn that is already over stops there.
      const ticket = heldTicket(ctx, board, input);
      if (claim !== null) {
        const row = board.get(input.taskId);
        const sameIncarnation =
          claim.incarnationId === null || row?.incarnationId === undefined || row.incarnationId === claim.incarnationId;
        if (row === undefined || row.attempts !== input.attempts || row.status !== "in_progress" || !sameIncarnation) {
          throw new HarnessAttemptSuperseded("the run was opened (its claim names no live task of this attempt)");
        }
        claim = { ...claim, incarnationId: claim.incarnationId ?? row.incarnationId ?? null };
        assertDerivedIdentity("the claim's ledger id", claim.collectionId);
      }
      const epic = claim === null ? boardCollectionId! : runBoardSegment(claim.collectionId, claim.session ?? undefined);
      // On state before anything can refuse, so a refusal settles under this
      // attempt's own claim.
      await ctx.sequencer!.patchState({
        claim,
        epic,
        taskId: input.taskId,
        attempt: input.attempts,
        ticket,
        goal: input.goal,
        decided: null,
        wake: null,
        wakeNews: null,
        openedAt: Date.now(),
      });

      // A row naming no feature work (a task a conversation filed) runs as
      // this manager's phase, with its task id standing in for the issue
      // (encoded by `taskIssueSegment` when the grammar refuses it). So
      // does a feature row on a board read from the claim: such a board mints
      // its own task ids, unique on their board, so there the task id
      // keeps two rows with one payload out of one tree, as the derived id
      // does on a fixed board.
      const payload = taskPayload(input, claim === null, trackerIssueOf);
      // A legacy feature payload's own `phase` names the segment its run is keyed by.
      const segment = payload?.phase ?? mode.name;
      // **A follow-up continues its root's run**: the same checkout, branch,
      // run record and coding session, so it works on what the root did. Its
      // run is keyed by its follow-up root, as every reader keys it.
      const rootOf = (id: string) => followUpRootId({ id, followUpOf: board.get(id)?.followUpOf }, (other) => board.get(other));
      const rootId = rootOf(input.taskId);
      // **One task of a chain runs at a time**: two would share one checkout and
      // one coding session. The claim keeps a task waiting, unclaimed and
      // uncharged, while another task of its chain runs: Workforce's one-open-task
      // start test, or `followUpChainClaimOrder` (`./follow-up-chain`). This is the
      // backstop for a board wired with neither: it refuses after the claim, so
      // the attempt is spent, and it is refused before anything is opened.
      const running = chainTaskRunning(board.get(input.taskId) ?? { id: input.taskId, status: "in_progress", input: input.input }, board.list());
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
      // The issue the task is for, when it names one. On a board read from
      // the claim it also leads the branch (see `branchFor`), checked as an
      // identity segment first since it lands in a ref.
      const trackerIssue = payload?.issue ?? null;
      if (trackerIssue !== null && claim !== null) {
        try {
          assertSafeSegment("issue", trackerIssue);
        } catch (malformed) {
          throw new HarnessRunRefused((malformed as Error).message, { taskId: input.taskId, ending: "errored" });
        }
      }

      // **A conductor serves one tenant, and refuses any other.**
      //
      // The board's collection identity is partitioned by tenant at
      // construction, so a request resolved to a different tenant would be
      // reading and claiming rows that are not its own — the ledger half of the
      // isolation the checkout and branch already have. Refused here for the
      // same reason the phase is: this is where the wrong work would execute.
      const resolvedTenant = requestTenant(ctx);
      if (resolvedTenant !== tenant) {
        throw new HarnessAttemptFailed(
          `[harness-manager] this conductor serves ${describeTenant(tenant)}; the request resolved ` +
            `to ${describeTenant(resolvedTenant)}. Refusing rather than running one tenant's ` +
            `task in another's workspace.`,
        );
      }

      // **A review needs a host that can hold a wait** (FIX-2163), refused
      // before any coding run: a run whose changes it couldn't hold for review
      // would otherwise be spent, or completed unreviewed. A host with durable
      // execution offers `resumeWait`; one without leaves it absent.
      if (reviewChanges && requestHostOf(ctx)?.resumeWait === undefined) {
        throw runRefused(
          ctx,
          `[harness-manager] this manager reviews a run's changes (\`reviewChanges\`), which waits for ` +
            `a person, and this host has no durable execution to hold that wait. Turn durable ` +
            `execution on, or turn \`reviewChanges\` off.`,
        );
      }
      // **Nor can an approval** (FIX-2389): a held call waits for a person the same way.
      if (approveTools && requestHostOf(ctx)?.resumeWait === undefined) {
        throw runRefused(
          ctx,
          `[harness-manager] this manager asks a person before a run's tool calls (\`approveTools\`), ` +
            `which waits for them, and this host has no durable execution to hold that wait. Turn ` +
            `durable execution on, or turn \`approveTools\` off.`,
        );
      }

      // **On a board kept per organization, the run is its starter's** (see
      // `./run-owner`). Checked before anything is derived from this request's
      // principal, so a refused drain opens no record and takes no checkout.
      // The first run records its starter; a row another member owns is
      // refused here, which is the backstop for a board whose drain was not
      // wired with `runOwnerClaimOrder` — that dispatcher refuses before the
      // claim and so charges nothing, where this refusal comes after it. A
      // board read from the claim gets the same check through its own ref:
      // the manager cannot see that board's scope, and on a board one user
      // holds the starter is always that user.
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

      // **One location, three derivations.** The checkout, the branch and the run
      // topic all partition on the same thing — the principal so two users never
      // share a tree or a ref, and the epic so two boards never do either.
      // Building them from one object is what stops a discriminator reaching one
      // and missing another, which would leave the report partitioned and the
      // overwrite on disk.
      //
      // BP-030: a run of this mode stored under its former name before the
      // rename is found there, and finishes there: the segment it was found
      // under keys its branch, checkout and every later write. Nothing is
      // copied to the new key.
      // A payload naming the mode's own name reads it with its fallback; one
      // naming its former name (a row filed before the rename) is read, and
      // finishes, under that segment, as its derived id and branch already are.
      //
      // **The key is folded as the checkout and the task id are**, so `DEFAULT`
      // and `default`, which are one task, one checkout and one branch, are one
      // run record too. And the former key is read for this task only: a
      // record there of another row (another payload of the same issue) is not
      // this run, and is never adopted.
      const keyed = assertSafeSegment("mode", segment);
      const found = await readModeRunRecord(
        ctx,
        epic,
        issue,
        sameSegment(segment, mode.name)
          ? { name: keyed, ...(mode.formerName === undefined ? {} : { formerName: assertSafeSegment("mode", mode.formerName) }) }
          : { name: keyed },
        // A follow-up's run is its chain's: a record of an earlier task of the chain is this run.
        (recordedTaskId) => recordedTaskId === input.taskId || rootOf(recordedTaskId) === rootId,
        // BP-030: before the key folded, the payload's own spelling was the key.
        segment,
      );
      const phaseName = found.segment;
      const topic = found.topic;

      await ctx.sequencer!.patchState({
        issue,
        trackerIssue,
        // The state key keeps its name: a run held across a deploy reads it (BP-030).
        phase: phaseName,
        topic,
        taskId: input.taskId,
        attempt: input.attempts,
      });

      // **Where the run works, from the workspace host.** Its source is asked
      // now because the checkout's path is recorded on the row and named in
      // the prompt before anything is provisioned. A run already provisioned
      // keeps the repository its record names (see `pinnedAnswer`). On a
      // `localRepoWorkspaceHost` this is the path `checkoutPathFor` derives.
      const recorded = found.record;
      try {
        assertPlaceAndHeld(recorded);
      } catch (corrupt) {
        throw new HarnessAttemptFailed((corrupt as Error).message);
      }
      // The record is read first because a run it names an older branch for
      // keeps that branch and its tree (see `locationFor`).
      const pinned = {
        remote: recorded?.remote ?? null,
        baseRef: recorded?.baseRef ?? null,
        baseCommit: recorded?.baseCommit ?? null,
        baseBranch: recorded?.baseBranch ?? null,
        filesOnly: recorded?.filesOnly ?? null,
      };
      await ctx.sequencer!.patchState({
        ...pinned,
        place: null,
        recordedPlace: recorded?.place ?? null,
        held: recorded?.held ?? null,
      });
      const answer = pinnedAnswer(await host.source(ctx), pinned);
      if (answer.kind === "refused") throw runRefused(ctx, refusedMessage("source", answer));
      // The run is named from the task's title (FIX-2657). A run its record
      // names a branch for keeps that branch and its tree; a new one takes the
      // first spelling the host reserves for it: one no other run holds and no
      // worktree or branch here already has. A host without `reserve` takes the
      // derived name as it is.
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
        recorded?.branch,
      );
      if (recorded?.branch == null && host.reserve !== undefined) {
        const reserve = host.reserve;
        const holder = runIdentityKey(location);
        location = await freeRunLocation(location, (candidate) =>
          reserve(answer, { place: placeFor(candidate), branch: branchFor(candidate), holder }),
        );
      }
      const branch = branchFor(location);
      await ctx.sequencer!.patchState({ branch });
      const workspacePath = host.locate(answer, { place: placeFor(location) }).cwd;
      await ctx.sequencer!.patchState({ workspacePath });

      // **Read the session the LAST attempt confirmed, before opening clears it.**
      //
      // `openRunRecord` applies the attempt-scoped clear, which sets `sessionId` to
      // null — correctly, since the field describes the attempt now running and
      // this one has not reported yet. So the read has to happen here: after the
      // open, it is always `null`.
      //
      // What the value feeds is the harness's `resume` resolver at the bottom of
      // this file, and nothing else. No phase is handed it and no prompt names
      // it: a session id is not something a model can act on, and while the
      // prompt carried one, "the run resumed" and "the run was told" were the
      // same observation.
      //
      // `null` here is the whole self-heal. It means the previous attempt's
      // harness never confirmed a session — it was never sent one, or it was
      // sent one the vendor could not honour — so this attempt starts fresh
      // rather than asking for a dead id again.
      // **The first claim freezes the run settings** (FIX-2878 D1). A record that froze none and still
      // names a session is from before the freeze: that session may be another harness's, so this
      // attempt starts fresh, once (D2). A follow-up continues its chain's run, so what an earlier task
      // of its chain froze is its own: it neither freezes again nor starts fresh. Its chain is the
      // one it was filed with, never read off which rows are still on the board.
      const filed = board.get(input.taskId);
      const chain = runChainOf({
        id: input.taskId,
        incarnationId: ticket.incarnationId ?? null,
        ...(filed?.followUpOf === undefined ? {} : { followUpOf: filed.followUpOf }),
        ...(filed?.followUpOfIncarnationId === undefined ? {} : { followUpOfIncarnationId: filed.followUpOfIncarnationId }),
      });
      const freezing =
        input.runSettings !== undefined &&
        frozenRunSettingsOf(recorded, {
          taskId: input.taskId,
          incarnationId: ticket.incarnationId ?? null,
          ...(chain === undefined ? {} : { chain }),
        }) === undefined;
      const previousSessionId = freezing ? null : (recorded?.sessionId ?? null);
      // **Which run this is**, counted on the record and never reset: the
      // second number of the ask marker, so this run is never pointed at a
      // question an earlier turn already asked (`./ask`). A replay of this
      // run counts it once: the same request, on the same turn of the same
      // task. An inline drain runs the turn an answer owes in the request it
      // ran the asking turn in, so the request alone would reuse that run's
      // number, and its marker.
      const runKey = `${ctx.request.identity.id}:${ticket.turn}:${ticket.incarnationId ?? ""}`;
      const run = recorded?.runKey === runKey && recorded.runs != null ? recorded.runs : (recorded?.runs ?? 0) + 1;
      await ctx.sequencer!.patchState({ previousSessionId, run, runModel: input.runSettings?.model ?? null, runPlan: input.runSettings?.plan ?? null });

      // **Refusal stops the attempt.** The row can be reclaimed between the
      // runner's start gate and this call, and a discarded refusal let the
      // known-stale worker walk on into checkout preparation and paid agent
      // execution — taking the tree ahead of its replacement for roughly a
      // lease-renewal interval.
      // **This task's requests, kept across its turns** (FIX-2578): a pull
      // request on the session's record is the task's when one of them opened
      // it. A record of another task under the same id starts the list over.
      const sameTask =
        recorded !== undefined &&
        recorded.taskId === input.taskId &&
        (recorded.incarnationId == null || ticket.incarnationId == null || recorded.incarnationId === ticket.incarnationId);
      const requestIds = awaitPullRequests
        ? [
            ...(sameTask ? (recorded.requestIds ?? []).filter((id) => id !== ctx.request.identity.id) : []),
            ctx.request.identity.id,
          ].slice(-MAX_TASK_REQUESTS)
        : undefined;
      // The pull requests an accept on this task landed on (FIX-2781), kept the same
      // way whether or not this manager waits on pull requests.
      // A follow-up continues its root's branch, so a pull request an accept on an
      // earlier task of its chain landed on (the root, or an earlier follow-up) is open
      // from its branch too, and is the work's: kept as well. Only the pull requests:
      // the requests stay this task's own, and so do the attempt and turn fences.
      const sameChain = recorded?.taskId != null && rootOf(recorded.taskId) === rootId;
      const landedPullRequests = sameTask || sameChain ? (recorded.landedPullRequests ?? []) : [];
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
            ...(requestIds !== undefined ? { requestIds } : {}),
            ...(freezing ? { frozen: input.runSettings! } : {}),
            ...(chain === undefined ? {} : { chain }),
            // FIX-2878: a record no attempt opened before has had no agent turn in its checkout.
            ...(recorded === undefined ? { agentTurnRan: false as const } : {}),
          },
        ),
        "the run record was opened",
      );
    },
  });

  /**
   * Build the prompt, then take the checkout.
   *
   * Ownership is acquired LAST so nothing between the acquire and the harness
   * step can leak a held lock — the harness step's `onSettled` is what releases
   * it, and it only fires once the step has been dispatched.
   */
  /**
   * Provision the run's place, the one its record and prompt name, under the
   * lease the caller holds: asked of the source on this context, refused when
   * the source moved the run since it opened.
   */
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
      state.branch,
    );
    const answer = pinnedAnswer(await host.source(ctx), state);
    if (answer.kind === "refused") throw runRefused(ctx, refusedMessage("source", answer));
    if (host.locate(answer, { place: placeFor(location) }).cwd !== state.workspacePath) {
      throw new HarnessAttemptFailed(
        `[harness-manager] the run's workspace source changed between opening the run and ` +
          `provisioning it, so the place its prompt names is not where it would work. ` +
          `Stopping before the agent runs.`,
      );
    }
    return provisionPlace(ctx, answer, location);
  };

  /**
   * The run's worktree row, read again as the run settles: its branch and
   * commits, written by the host (`recordCheckout`). Its key, for the branch
   * check to add pull requests to; `null` for a run with no checkout or no
   * row. Never throws: a failed read is a status note.
   */
  const recordRunCheckout = async (ctx: ManagerContext): Promise<string | null> => {
    const state = ctx.sequencer?.state;
    const worktrees = worktreesOf(ctx);
    if (state?.workspacePath == null || state.branch == null || worktrees === undefined || host.recordCheckout === undefined) return null;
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
      // The run's base, so the row counts what the review counts (`WorkspaceHost.recordCheckout`).
      const read = await host.recordCheckout(
        { place, baseRef: state.filesOnly === true ? null : state.baseRef, baseBranch: state.baseBranch ?? null },
        { worktrees, by: { kind: "run", id: state.taskId ?? place.join("/") } },
      );
      // A null read means the place has no row.
      return read === null ? null : worktreeKey(host.hostId(), place);
    } catch (error) {
      ctx.emit.status(`The run's worktree resource was not updated: ${error instanceof Error ? error.message : String(error)}`, {
        transient: false,
      });
      return null;
    }
  };

  // FIX-3008.
  /**
   * Follow the session's recorded pull requests again, for this run's task:
   * a follow is bound to the task that made it, so it ended with that task, and
   * the record hands a pull request to the follower only the first time it is
   * seen. A follow-up task in the same session would otherwise run, and wait
   * on its review, deaf to its pull request's reviews, CI and merge. Each follow
   * is one subscription per session and thread, so following again rebinds it
   * here rather than adding one. A follow that fails is a status note, never a
   * failed run.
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
        ctx.emit.status(`The pull request ${pr.url} is not being followed: ${error instanceof Error ? error.message : String(error)}`, {
          transient: false,
        });
      }
    }
  };

  const prepare = handler({
    name: "harness-manager-prepare",
    inputSchema: taskWorkerInputSchema,
    outputSchema: harnessRunInputSchema,
    sequencerStateSchema: managerStateSchema,
    // The host's capabilities ride alongside the manager's own, so a phase's
    // prompt builder reads its collections off `ctx.resources` like any block.
    uses: [managerCapability, ...(guardedUses ?? [])],
    execute: async (input, ctx): Promise<HarnessRunInput> => {
      const state = managerState(ctx.sequencer?.state);
      // First, so a retried task never shows its last attempt's note while this one provisions.
      await notePhase(ctx, "Preparing worktree…");
      // FIX-2522; FIX-2519. The brief's files go to every run of the task, so
      // a re-run sees what the first run saw. A harness that declares what it
      // takes refuses any other type itself, by name, before its run starts;
      // one that declares nothing is refused here, before the checkout is
      // taken: it is never handed a file.
      const attachments = input.attachments ?? [];
      if (attachments.length > 0 && harnessBlock.accepts === undefined) {
        refuseUnacceptedAttachments("This worker's harness", undefined, attachments);
      }

      // **Two channels, two meanings, and they never carry each other.** The
      // board's `feedback` says why the LAST ATTEMPT FAILED; `answers` say what
      // a person answered. Handing an answer back through `feedback` is the
      // cheapest wiring and the one that already means something else — a run
      // would be told *"your last attempt stopped because: take the second
      // option."*
      //
      // Read from the task, where each answer is kept beside its
      // question (FIX-2133), and read here rather than inside the builder so
      // the ORDER is the manager's: a fold whose order depends on where a phase
      // happens to sort is a prompt that changes between replays.
      const answers = answeredQuestions(await committedRow(ctx));
      await refollowSessionPullRequests(ctx);

      const run: PromptRunContext = {
        epic: state.epic!,
        issue: state.issue!,
        trackerIssue: state.trackerIssue ?? null,
        mode: state.phase!,
        attempt: input.attempts,
        workspacePath: state.workspacePath,
        branch: state.branch!,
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
        // The prompt is the only place this path is named, which is what makes
        // the ask FORCED rather than spontaneous — the harness offers no seam
        // for a question to leave through (see `./ask`).
        askMarkerPath: askMarkerPath(state.workspacePath, input.attempts, state.run!),
        ...(replies === undefined ? {} : { replyFolder: replyFolderPath(state.workspacePath, input.attempts, state.run!) }),
      };

      // **Bounded for the same reason the completion check is.** This await
      // happens after the row is claimed and opened and before the agent's own
      // deadline starts, so an unbounded hook leaves the row `in_progress` with
      // nothing to settle it — past the budget a host sized its shutdown from.
      // `isDone` was bounded and this was not, which is the same enumeration
      // failure the rest of this branch keeps producing: two public hooks, one
      // rule, one of them carried through.
      //
      // Unlike `isDone`, the derived budget did NOT already reserve time here,
      // so `harnessDrainBudgetMs` gains the term. A bound the budget does not
      // account for would make the advertised number wrong in the other
      // direction, which is the defect being fixed, inverted.
      const prompt = await withDeadline(
        async () => runMode.instructions(run),
        NETWORK_CALL_TIMEOUT_MS,
        `the ${state.phase} mode's instructions`,
      );

      // **Ownership first, then provisioning.** Validating the worktree and
      // then waiting for the lock leaves a window in which the displaced
      // attempt — still running — switches branches, so the replacement
      // launches in a checkout whose HEAD no longer matches the branch it was
      // told about, and an existing pull request for that branch can satisfy
      // completion incorrectly. Acquiring first removes the window rather than
      // validating twice around it.
      //
      // Safe in this order because `acquireCheckout` needs only the path, not a
      // provisioned tree: it creates the parent directory and locks beside the
      // checkout.
      let waited: Promise<void> | undefined;
      const lease = await acquireCheckout(
        state.workspacePath,
        `${input.taskId}#${input.attempts}`,
        ownership,
        Date.now,
        // Cancellation stops the WAIT. A cancelled attempt that kept polling
        // could still acquire and provision a tree whose result it can no
        // longer record — and the wait is now long enough for that to cost a
        // replacement most of an hour.
        ctx.signal,
        // FIX-2995. A live holder makes this wait as long as its run: the task
        // says whose it is, not that it is still preparing.
        (holder) => {
          waited = notePhase(ctx, `Waiting for the worktree, held by ${holder.owner ?? `process ${holder.pid ?? "unknown"}`}`);
        },
      );
      // Back to preparing once the wait is over, after the wait note has landed so it can't overwrite this one.
      if (waited !== undefined) await waited.then(() => notePhase(ctx, "Preparing worktree…"));
      // **Persisted immediately, before anything that can throw.** The window
      // between taking the lock and recording how to release it is a window in
      // which a crash orphans the lock until the stale bound expires — the same
      // exposure the module-level map had when the process died, now bounded to
      // one `patchState` instead of the whole provisioning call.
      await ctx.sequencer!.patchState({
        lockPath: lease.lockPath,
        leaseToken: lease.token,
      });
      // **Provisioned through the host, under the lease.** The source is asked
      // again on THIS context, because a collection ref it hands back is bound
      // to the context that resolved it. If its answer moved the run since
      // the row was opened, the prompt already names the old place, so the
      // attempt stops rather than running the agent somewhere else.
      // The branch the run opened on decides the derivation, so this step
      // derives the place the open step did.
      const place = await provisionRunPlace(ctx);
      // Where this round's commits start (FIX-2782): read before the agent runs, so none of its commits are behind it.
      await ctx.sequencer!.patchState({ place, roundStart: place.repo === undefined ? null : await headCommit(place.cwd) });
      // FIX-2878: what a plan run's checkout ignores and its repository's git settings before it runs,
      // setup's output included, so only its own writes are named. Taken once per record, while its
      // `agentTurnRan` says no agent turn has run (a new record, or a first attempt that failed in
      // setup), and kept: a checkout handed back keeps it whole, and a worktree made again refreshes
      // only its own part (its ignored files and its own git dir), since the shared repository's
      // config, info files and hooks outlive it. A record a turn may have run in with none (one stored
      // before baselines were kept, `agentTurnRan` `null`) gets none: its check fails closed.
      if (harnessAccess === "read-only" && place.repo !== undefined) {
        const identity = identityOf(ctx, ctx.sequencer?.state);
        const record = await readRunRecord(ctx, identity.topic);
        const recorded = record?.planBaseline ?? null;
        const made = place.origin !== undefined && place.origin !== "live";
        const now = async () => ({ ignored: await ignoredInventory(place.cwd), settings: await gitSettingsDigest(place.cwd) });
        const planBaseline =
          recorded !== null
            ? made
              ? remadeWorktreeBaseline(recorded, await now())
              : recorded
            : record?.agentTurnRan === false
              ? await now()
              : null;
        if (planBaseline !== null && planBaseline !== recorded) await fenced(writeRunRecord(ctx, identity, { planBaseline }), "the plan run's baseline was recorded");
        await ctx.sequencer!.patchState({ planBaseline });
      }
      // Where the checkout's git lives, for a later talk turn's git dirs.
      // Written once: a retry or a later round finds it already recorded.
      if (place.repo !== undefined) {
        const identity = identityOf(ctx, ctx.sequencer?.state);
        if ((await readRunRecord(ctx, identity.topic))?.repository !== place.repo.clone) {
          await fenced(writeRunRecord(ctx, identity, { repository: place.repo.clone }), "the run's repository was recorded");
        }
      }
      // FIX-2997: the turn's level is known once the place is; a level the harness doesn't hold gets no run.
      const level = turnAccess(managerState(ctx.sequencer?.state));
      if (level !== undefined && !holds(level)) throw runRefused(ctx, notHeldNote("task", level, harnessLabel));
      // A checkout rebuilt or started over on another machine has no vendor
      // conversation to continue: that lives on the machine it ran on.
      if (place.origin === "held" || place.origin === "base") {
        await ctx.sequencer!.patchState({ previousSessionId: null });
      }

      // **The repository and base the run started on, kept on its record**
      // the first time it is provisioned, so a later change to its source
      // applies to new rows and never moves this one. A run with no
      // repository is kept as one, so a repository added later does not
      // move it off the files it saved.
      if (state.remote == null && state.filesOnly !== true) {
        const pin =
          place.repo !== undefined
            ? {
                remote: place.repo.remote,
                baseRef: place.repo.baseRef ?? null,
                baseCommit: place.repo.baseCommit ?? (await recoveredPlanCut(ctx, place.cwd)) ?? null,
                baseBranch: place.repo.baseBranch ?? null,
              }
            : { filesOnly: true };
        await fenced(
          writeRunRecord(ctx, identityOf(ctx, ctx.sequencer?.state), pin),
          "the run's source was recorded",
        );
        await ctx.sequencer!.patchState(pin);
      }

      // Steers after the phase prompt, once the checkout exists (FIX-2086):
      // a third channel beside `feedback` and `answers`, so a failure and a
      // person's answer stay their own sections. An answer is the phase's
      // (`answers`), so it is not shown here a second time.
      let news: ShownSteer[] = [];
      const steers =
        (
          await takeSteersFor(ctx, `brief:${ctx.request.identity.id}`, ctx.request.identity.id, (row) => {
            const mine = (row.steers ?? []).filter((steer) => steer.takenBy === row.attempts && !isAnswer(row, steer));
            // What woke this turn's pull-request wait (FIX-2578) is news on the pull request, under its own lead.
            const woke = (steer: TaskSteer) => state.wake !== null && steer.answers === state.wake;
            news = mine.filter(woke).map((steer) => shownSteer(row, steer));
            return mine.filter((steer) => !woke(steer));
          })
        )?.steers ?? [];
      const restored = heldPromptSection(place, state.held);
      const withRestored = restored === undefined ? prompt : `${prompt}\n\n${restored}`;
      // With `issueSpec` on, a task naming an issue opens its brief with the
      // issue's spec, read from the checkout just provisioned: the prompt
      // builder ran before it existed. Every attempt, since one may start cold.
      const specSection =
        specOptions === undefined || state.trackerIssue == null
          ? undefined
          : await readIssueSpecSection(place.cwd, state.trackerIssue, specOptions);
      const briefed = specSection === undefined ? withRestored : `${specSection}\n\n${withRestored}`;
      const withSteers = steers.length === 0 ? briefed : `${briefed}\n\n${renderSteers(steers, STEERS_IN_BRIEF)}`;
      const briefPrompt = news.length === 0 ? withSteers : `${withSteers}\n\n${renderSteers(news, state.wakeNews ?? PULL_REQUEST_NEWS)}`;
      // FIX-2878: the last step before the harness starts. From here a turn may write in the
      // checkout, so a later attempt never takes a fresh plan baseline over it.
      if (harnessAccess === "read-only" && place.repo !== undefined) {
        const identity = identityOf(ctx, ctx.sequencer?.state);
        if ((await readRunRecord(ctx, identity.topic))?.agentTurnRan !== true) {
          await fenced(writeRunRecord(ctx, identity, { agentTurnRan: true }), "the plan run's turn was recorded as started");
        }
      }
      return {
        // A contained run can't commit, and is told so before anything else.
        prompt: level === "contained" ? `${CONTAINED_LEAD}\n\n${briefPrompt}` : briefPrompt,
        ...(attachments.length > 0 ? { attachments: [...attachments] } : {}),
      };
    },
  });

  /**
   * Read the verdict, then decide. **Three outcomes, in this order, and the
   * order is the design. Every arm is a conjunction.**
   *
   * 1. **The verdict did NOT fail AND this run's marker holds a question →
   *    hold the task on it** (the ask step), then return normally. A held
   *    row settles only by cancel, so the child session's request ends with
   *    the task waiting on the question and the run costs nothing while a
   *    person thinks. The answer owes the task one more turn on this attempt.
   * 2. **The verdict succeeded AND the done-condition holds → return.**
   * 3. **Anything else → throw.** A question a failed run wrote is never
   *    asked: the attempt is over, so nobody would be waiting on its answer.
   *
   * **The question is asked FIRST, and the order is the whole guarantee.** The
   * done-condition is not attempt-scoped and cannot be: the branch is derived
   * from (epic, issue, phase), so every attempt on a task shares it, and the
   * implement phase's probe reports on the branch. Attempt 1 opens a pull
   * request and fails; attempt 2 asks a question and stops having produced
   * nothing; the probe still says done. Consulted first, that reading drops
   * a question a person was about to be shown and records the phase as
   * succeeded — a silent wrong success arriving through the completion check.
   *
   * A question marker is the run stating outright that it needs a decision.
   * That statement is about THIS attempt and nothing else, so it is the one to
   * believe when the two disagree. The cost is a run that asked, unblocked
   * itself and finished anyway: it now waits for one human round trip instead
   * of completing. Rejected alternative: keep the old order but scope the probe
   * to this attempt, which needs a pull-request timestamp compared against a
   * locally-stamped attempt start — a clock-skew race guarding a rarer case
   * than the one it opens.
   *
   * **Completion is a conjunction.** A run can open the pull request and THEN
   * exhaust its turn budget — the SDK reports that as an errored handle rather
   * than a throw, which is this whole lab's premise. So a done-condition
   * consulted alone would complete the row for a run that failed. A successful
   * verdict whose done-condition does not hold is a failed attempt too.
   *
   * **Arm 1's FIRST half is the one easy to drop, and dropping it is the same
   * defect from the other side.** A question is only worth holding the board
   * for if the run is still in a position to use the answer, and a run that
   * asked and then failed is not — the SDK reports its most common failures by
   * *returning*. An arm gated on the marker alone matches that run, holds its
   * task, and waits on a person for an attempt that is already dead: the row
   * never re-pends, the retry budget is never spent, and nothing reports it. A
   * silent stall, which is the mirror of the silent success arm 2 exists to
   * kill.
   *
   * The run record's `outcome` stays `running` while its task waits on the
   * question, deliberately: the attempt is not over, and **the board row is the
   * authority on the job's state** while this record is the manager's own
   * bookkeeping. A fourth outcome here would be a second answer to a question
   * the board already answers.
   */
  // FIX-2997 D1.
  /**
   * Commit what a contained turn changed in its checkout, as the host
   * (`commitTurn`): one commit for a turn that changed files, none for one
   * that didn't, named for the task. A checkout the host can't commit in
   * safely (its `.git` file moved, no git directory recorded) refuses the run,
   * with the reason, and its changes stay in the checkout.
   */
  // A files-only place has no repository to commit to: its turn's changes stay as files, uncommitted.
  const commitContainedTurn = async (ctx: ManagerContext, state: ManagerState): Promise<void> => {
    if (state.place?.repo === undefined || state.filesOnly === true) return;
    const message =
      `${state.issue ?? "Task"}: turn ${state.attempt ?? 1} of task ${state.taskId ?? "?"}\n\n` +
      "Committed by the host: the run was contained to its checkout, so it couldn't commit.";
    try {
      const made = await commitTurn(state.place, { message });
      if (made.commit !== null) ctx.emit.status(`The host committed this turn's changes (${made.commit.slice(0, 12)}).`, { transient: false });
    } catch (cause) {
      if (cause instanceof WorkspaceRefusedError) throw runRefused(ctx, refusedMessage("host", cause));
      throw cause;
    }
  };

  const decide = handler({
    name: "harness-manager-decide",
    // **The NEUTRAL contract's fields, and no vendor field at all.** This used
    // to read `resultSubtype` — the SDK's own enum — so the manager could only
    // classify runs from one vendor, which is the coupling the harness contract
    // exists to remove. `outcome` is the framework's three-way reading of the
    // same fact, and every harness owes it.
    //
    // The contract names four optional fields beyond identity and status —
    // terminal text, usage, cost, outcome — so this reads four. An attempt that
    // reports three would otherwise leave the fourth showing the previous
    // attempt's value, silently and only on the attempts that could not report
    // it.
    //
    // `sessionId` is read for nothing: it is on the handle, and it is
    // deliberately NOT what the row records. See the write below.
    inputSchema: z.object({
      status: z.string(),
      sessionId: z.string().nullable(),
      // Which harness produced this handle. Recorded beside the session; the
      // CHECK that a resumed session belongs to the harness now dispatched
      // belongs to the issue that introduces per-task harness choice.
      source: z.string(),
      outcome: z.string().nullable(),
      finalMessage: z.string().nullable(),
      usage: z
        .object({ inputTokens: z.number(), outputTokens: z.number() })
        .nullable(),
      cost: z
        .object({ usd: z.number(), basis: z.string() })
        .nullable(),
    }),
    outputSchema: decisionSchema,
    sequencerStateSchema: managerStateSchema,
    // The done-condition runs in here, and it sees a phase's collections too.
    uses: [managerCapability, ...(guardedUses ?? [])],
    execute: async (handle, ctx) => {
      const state = managerState(ctx.sequencer?.state);
      const identity = identityOf(ctx, state);
      const succeeded = handle.status === "completed";
      // FIX-2997 D1: a contained run can't commit, so its turn's changes are committed here, before anything reads them.
      if (turnAccess(state) === "contained") await commitContainedTurn(ctx, state);
      followRecordedPullRequests(ctx, onPullRequestRecorded, followingRun(ctx));
      await checkBranchPullRequests(ctx, host, await recordRunCheckout(ctx));

      /**
       * The cut every read below starts from, resolved once per settle
       * ({@link effectiveCut}): the base branch's tip now, as the host fetches
       * it (`WorkspaceHost.baseTip`), when the base came into the run's branch
       * after the recorded cut, so a run that merged the moved-on base in is
       * read as its pull request would be; else the recorded cut. Commit reads
       * leave out the recorded cut's history too (`readRunCommits`'s `cut`). A host that can't say, or
       * fails, keeps the cut. The record's `baseCommit` stays the cut itself:
       * landing and the completion check read it as that.
       */
      let resolvedCut: Promise<string | null> | undefined;
      const settleCut = (): Promise<string | null> =>
        (resolvedCut ??=
          state.filesOnly === true || host.baseTip === undefined
            ? Promise.resolve(state.baseCommit ?? null)
            : Promise.resolve()
                // The branch the base named at the cut; for one named only as `HEAD` with no upstream, the remote's default.
                .then(() => host.baseTip!({ cwd: state.workspacePath, baseRef: state.baseRef, baseBranch: state.baseBranch ?? null }))
                .then(
                  (tip) => effectiveCut(state.workspacePath, state.baseCommit ?? null, tip ?? null),
                  () => state.baseCommit ?? null,
                ));

      /**
       * What this attempt hands back, kept on state for `settle`: the run's
       * answer (cut), its branch (none for a run with only kept files) and
       * the commits it made. `judged` is the settle step's to set.
       */
      const keep = async (
        settle: "asked" | "complete",
        commits: RunCommits,
        judgeInput: HarnessJudgeInput | null = null,
        checks: CommandCheckResult[] | null = null,
        read: RunDiff | null = null,
      ): Promise<HarnessJudgeInput | null> => {
        const output: ManagerOutput = {
          issue: state.issue!,
          phase: state.phase!,
          sessionId: handle.sessionId,
          answer: handle.finalMessage === null ? null : keepReport(handle.finalMessage, MAX_ANSWER_CHARS),
          branch: state.filesOnly === true ? null : state.branch!,
          commits: commits.count,
          commitsVerified: commits.verified,
          baseCommit: state.filesOnly === true ? null : state.baseCommit,
          path: state.filesOnly === true ? null : state.workspacePath,
          judged: false,
          review: null,
          landed: null,
          pullRequests: null,
        };
        // Read once here, so the review's prompt and data come from state alone.
        const diff: RunDiff | null =
          reviewChanges && settle === "complete" && state.filesOnly !== true && commits.verified && commits.count > 0
            ? (read ?? (await readRunDiff(state.workspacePath, state.baseRef, await settleCut())))
            : null;
        // This round's commits, apart from the branch's earlier ones (FIX-2782): only when the round began past the base.
        const round: RunCommits | null =
          diff !== null && state.roundStart != null && state.roundStart !== state.baseCommit
            ? await readRunCommits(state.workspacePath, state.baseRef, await settleCut(), { since: state.roundStart, cut: state.baseCommit, log: true })
            : null;
        // The cut this settle read against, on every settle, so a file's patch read later reads as the review's files and the judge's did.
        await fenced(writeRunRecord(ctx, identity, { effectiveCut: await settleCut() }), "the cut the run was read against was recorded");
        await ctx.sequencer!.patchState({ decided: { settle, output, changes: commits, diff, round, reviewed: null, landed: null, closed: false, checks } });
        return judgeInput;
      };
      // A run of kept files alone has no branch, so nothing on one to review: a verified none.
      const commitsOf = (): Promise<RunCommits> =>
        state.filesOnly === true
          ? Promise.resolve({ count: 0, subjects: [], verified: true })
          : settleCut().then((cut) => readRunCommits(state.workspacePath, state.baseRef, cut, { cut: state.baseCommit, log: true }));

      // Everything the run reported goes on the row before anything is decided,
      // so a failed attempt's row is as complete as a successful one's.
      //
      // **`sessionId` is deliberately absent from this write.** The row's
      // session id means one thing — the session the harness CONFIRMED it was
      // in — and the harness's own `onSession` hook is its sole writer, firing
      // the moment the vendor names it. Writing the handle's id here would put
      // back the path that re-persisted a dead one: a resume the vendor
      // refuses can return a handle still carrying the id that was SENT, and
      // recording that makes the next attempt resume it again, forever.
      // Leaving it to the opening clear is what makes the retry self-heal.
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

      // **The run's kept files, saved at the end of its turn** — before any
      // arm, so a run that asks a question, completes, or fails its check
      // has saved what it wrote either way. Its repository work is held first,
      // while the place is still in hand: a save lets the place go.
      const held = await holdWork(ctx);
      const saved = await saveKeptFiles(ctx);

      // **The ask, before any arm.** Reading THIS run's marker path — never
      // a fixed one: the checkout survives a retry and an answered question's
      // next turn, so an earlier run's question file is still on disk, and a
      // fixed path makes a run that quietly did nothing look exactly like a run
      // that asked.
      const question = await readAskMarker(state.workspacePath, identity.attempt, state.run!);
      // Why the phase's check said not done, when it said (`ModeDoneVerdict.reason`).
      let notDoneReason: string | undefined;

      // ── Arm 1: the verdict did NOT fail AND this run asked ──────────────────
      if (succeeded && question !== undefined) {
        // After the verdict and the saves: the run's work is held and its kept
        // files saved before the turn ends, and the checkout lease is free.
        // Returning normally is the point: the request ends with the task held
        // on the question, which nothing but its answer or a cancel ends.
        await holdOnQuestion(ctx, question);
        return keep("asked", await commitsOf());
      }

      // ── Arm 2: succeeded AND done ──────────────────────────────────────────
      if (succeeded) {
        // **Bounded, because the whole-worker budget already says it is.**
        // `harnessDrainBudgetMs` reserves `NETWORK_CALL_TIMEOUT_MS` for this
        // step. `isDone` is a public seam, so another phase's check was
        // unbounded and could outlive the budget a host sized its shutdown
        // from, leaving the row `in_progress` with nothing to settle it. The
        // bound is the constant the budget already spends, so it makes the
        // advertised number true rather than adding one.
        //
        // **Under the checkout's lease again.** The agent step let it go when
        // the agent stopped, but a check may run the project's own commands
        // here (`commandCheck`), and they write to the tree. Taking the lease
        // back keeps a replacement attempt from provisioning the checkout
        // under them. The wait for it counts against the same bound, so the
        // drain budget stays true; a wait that outlives it means this attempt
        // was displaced, and it fails rather than check another's tree.
        const doneBoundMs = runMode.doneWhen.timeoutMs ?? NETWORK_CALL_TIMEOUT_MS;
        const doneStarted = Date.now();
        const doneLease = await acquireCheckout(
          state.workspacePath,
          `${identity.taskId}#${identity.attempt}`,
          ownership,
          Date.now,
          AbortSignal.any([ctx.signal, AbortSignal.timeout(doneBoundMs)]),
        );
        await ctx.sequencer!.patchState({ lockPath: doneLease.lockPath, leaseToken: doneLease.token });
        // **Still the live attempt, now that it holds the lease.** The lock
        // knows only who holds the files, and the wait for it can outlast a
        // reclaim or a cancel: a replacement's checkout must not get this
        // attempt's commands. Read from the committed row, as the steer watch
        // does, since the request's own reads can be older than the wait.
        const rowNow = await committedRow(ctx);
        if (
          rowNow === undefined ||
          rowNow.status !== "in_progress" ||
          rowNow.attempts !== identity.attempt ||
          (state.ticket != null && (rowNow.turn ?? 0) !== state.ticket.turn) ||
          // A task deleted and filed again under the same id can be on the same attempt and turn.
          (identity.incarnationId !== undefined && rowNow.incarnationId != null && rowNow.incarnationId !== identity.incarnationId)
        ) {
          releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
          throw new HarnessAttemptSuperseded(`its completion check started (the task is ${rowNow?.status ?? "gone"})`);
        }
        // **Stopped before the lease goes.** `withDeadline` rejects on time
        // but cannot stop the check, so the check gets a signal the deadline
        // aborts, and the lease is let go only once the check has stopped or
        // the grace has passed. A check that honours the signal (`commandCheck`)
        // kills its running command and starts none after it.
        // The harness step's notes stopped with it; until the check ends, the task says it is being checked.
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
            branch: state.branch!,
            // **Crossed as reported, and compared on by nothing here.** This
            // block's own input schema reads `outcome` as a plain string
            // deliberately, so a harness that reports outside the contract's
            // three words is seen here rather than refused at the door;
            // narrowing it or defaulting it to `finished` would put the
            // silent partial success back, one layer down. `null` stays
            // `null`: "reported nothing" is its own fact.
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
          releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
        }
        const verdict = readVerdict(doneAnswer);
        // **The checks it ran go on the run record, whatever the verdict**, so
        // a failed attempt's row says which command was red and how.
        if (verdict.checks !== undefined) {
          await fenced(writeRunRecord(ctx, identity, { checks: verdict.checks }), "the checks were recorded");
        }
        notDoneReason = verdict.done ? undefined : verdict.reason;
        if (verdict.done) {
          // **Not completed on files it could not save.** Completing is the
          // last save point a run has, so a failed save here would settle the
          // row with the run's work only on this machine. Failing the attempt
          // makes the retry the next save point (`lastSave` names why).
          if (!saved) {
            throw new HarnessAttemptFailed(
              `the ${state.phase} phase is done, but the run's kept files could not be saved, ` +
                `so it is not completed on work that exists only in its workspace`,
            );
          }
          // **Nor on work held nowhere** (BR-8): the retry holds it.
          if (!held) {
            throw new HarnessAttemptFailed(
              `the ${state.phase} phase is done, but the run's work could not be held, ` +
                `so it is not completed on work that exists only on this machine`,
            );
          }
          // Arm 1 returned on every run that asked, so reaching here with a
          // succeeded verdict means the marker was empty. The row is completed
          // by `settle`, once the judge (when this
          // run gets one) has read it: only a board read from the claim, and
          // only a task with a goal to read the answer against.
          const commits = await commitsOf();
          const judged = judge !== undefined && state.claim !== null && (state.goal ?? "").trim() !== "";
          // The judge reads what the commits changed, read once and kept for the review too.
          const diff =
            judged && state.filesOnly !== true && commits.verified
              ? await readRunDiff(state.workspacePath, state.baseRef, await settleCut())
              : null;
          const judgeInput = judged
            ? {
                goal: state.goal!,
                answer: handle.finalMessage === null ? null : keepReport(handle.finalMessage, MAX_ANSWER_CHARS),
                commits: { count: commits.count, subjects: commits.subjects },
                diff: diff?.verified === true ? diff : null,
              }
            : null;
          // The judge step runs next on exactly this input: the task says so while it reads.
          if (judgeInput !== null) await notePhase(ctx, "Judge reviewing…");
          return keep("complete", commits, judgeInput, verdict.checks ?? null, diff);
        }
      }

      // ── Arm 3: anything else, INCLUDING a failed verdict with a question ───
      if (!succeeded) {
        // **Named in the framework's vocabulary, plus whatever the run said.**
        // The outcome word is what a reader can act on across harnesses; the
        // closing text is the only part carrying what actually went wrong, and
        // this string becomes the next attempt's feedback.
        //
        // `null` here is the contract's "no terminal result arrived" — a
        // distinct fact from `"failed"`, which is a terminal result that
        // failed, including one whose vendor subtype this framework version
        // does not recognise.
        const because = handle.outcome ?? "no result reported";
        throw new HarnessAttemptFailed(
          `the run stopped without finishing: ${because}` +
            (handle.finalMessage === null ? "" : ` — ${handle.finalMessage}`),
        );
      }
      // **Phrasing, not a decision.** The arm was already chosen — the check
      // refused — and all this reads the stop report for is to say WHICH kind
      // of clean end the phase refused, because this string becomes the next
      // attempt's feedback and "still not done" alone loses the one fact that
      // explains it. A run that ran out of road and one that finished and got
      // it wrong want different next prompts.
      //
      // **Every clean end gets its own words, not two.** `status` and `outcome`
      // are independent fields, so terminating normally while reporting
      // `failed` — or reporting nothing at all — is a pairing this contract
      // permits. Folding those into "finished cleanly" would tell the next
      // attempt the run succeeded and simply missed the target, which is the
      // same narrator-says-it-went-fine defect this field exists to close, one
      // layer up.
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

  /**
   * The one place a failure is written down — and it re-throws.
   *
   * A rescue handler receives the thrown error as its input and runs with the
   * sequencer's context, so it reaches the same state and the same fence every
   * other write uses. Re-throwing is what keeps settlement the board's: swallow
   * it here and the row would complete for an attempt that failed.
   */
  const recordFailure = handler({
    name: "harness-manager-record-failure",
    inputSchema: z.unknown(),
    outputSchema: z.never(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerCapability],
    execute: async (error: unknown, ctx): Promise<never> => {
      // A failed attempt's owed lines go with it: the next attempt's brief carries every steer.
      owedLines.delete(ctx.request.identity.id);
      // And its held call and spent grants: a retry asks again.
      heldCalls.delete(ctx.request.identity.id);
      spentGrants.delete(ctx.request.identity.id);
      // **Release the tree on the way out, whatever failed.**
      //
      // The only other release is the agent step's `onSettled`, which never
      // fires if the throw happened before that step was dispatched — a git
      // timeout, a deleted branch, a worktree on the wrong branch. The lock and
      // its map entry then outlived the attempt, and the next retry waited for
      // the stale window to expire before it could even start.
      //
      // Raising that window to cover provisioning made this strictly worse: it
      // went from the run's deadline to the deadline PLUS the git budget, so
      // the fix for one defect lengthened this one. Released here rather than
      // around `provisionCheckout`, because the rule is "any failure after the
      // lock is taken releases it" — a `try` around today's one throwing call
      // is the same fix aimed at the instance, and the next step added between
      // acquire and dispatch would not be covered.
      //
      // Idempotent: the release is token-guarded, so the harness path's
      // `onSettled` having already released makes this a no-op, and it can
      // never remove a replacement's lock.
      releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));

      // **A failed run keeps what it wrote.** Saved after the lease is let go:
      // the save touches only the run's kept files, never the checkout. A
      // failure before provisioning has no place, and one after `decide`
      // already saved has released it, so this is a no-op for both. Its own
      // failure, a superseded attempt's refusal included, must not replace
      // the error this handler is unwinding.
      // Its repository work is held the same way, first, while the place is
      // in hand; a hold `decide` already wrote is unchanged and writes nothing.
      await holdWork(ctx).catch(() => undefined);
      await saveKeptFiles(ctx).catch(() => undefined);
      // A failed run's pull requests are still its own.
      followRecordedPullRequests(ctx, onPullRequestRecorded, followingRun(ctx));
      await checkBranchPullRequests(ctx, host, await recordRunCheckout(ctx));

      const reason = error instanceof Error ? error.message : String(error);
      const state = ctx.sequencer?.state;
      // **A run held on its owner's question is waiting, not failed.** The
      // task is already held, and a held row settles only by cancel; the
      // record's outcome stays `running`, as on any question.
      if (error instanceof HeldOnQuestion) throw error;
      // A failure BEFORE the row was opened has no identity to fence against —
      // and cannot have left stale metadata either, since nothing was written.
      if (state?.topic != null && state.taskId != null && state.attempt != null) {
        // **The one refusal that is deliberately not read.** This handler is
        // already unwinding and re-throws below whatever happens, so a refusal
        // means only that a superseded attempt recorded nothing — which is the
        // correct outcome. Every other call site stops on refusal.
        await writeRunRecord(
          ctx,
          identityOf(ctx, state),
          { outcome: "failed", reason },
        );
      }
      // A refusal's task is ended by the recorder, not retried (see
      // `HarnessRunRefused`); this handler updates only the run record above.
      throw error;
    },
  });

  // FIX-2389.
  /**
   * The calls each running step was stopped on for a person's approval,
   * by request, until the step's stop hands it on in its kept output; and the
   * `once` grants a step spent, by their index in the sequencer state's
   * grants, dropped there by the held-call step.
   */
  const heldCalls = new Map<string, HeldToolCall>();
  const spentGrants = new Map<string, Set<number>>();

  /**
   * The `onToolApproval` feed. A call a grant of this try covers is allowed
   * (a `once` grant is spent on it). Any other is held: recorded for the
   * approval step, and the step stopped through its steer watch's stop, so
   * the step's end, its rescue and its lease are a steer stop's. A harness
   * whose stop doesn't wait for its process is never stopped for one: its
   * call is denied instead, so nothing runs that nobody allowed.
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

  // FIX-2794.
  /** Each running step's stops (silence, and the cap when set), and when its checkout lock was last marked live, by request. */
  const harnessStops = runStops(idleTimeoutMs, harnessLabel, runCapMs);
  const lockRefreshedAt = new Map<string, number>();

  // BP-031.
  /**
   * **The slot, called once.**
   *
   * Every feed reads or writes MANAGER state — never the block's input.
   * A model holding the harness as a tool can choose neither where
   * the run writes nor what conversation it continues, and that is structural
   * rather than a convention this manager keeps: a resolver is handed the
   * context alone, so the caller's prompt is not reachable from here at all.
   */
  // FIX-2900, FIX-2997.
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
    // FIX-2878: the model the task's first claim froze, from manager state and never from the prompt.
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
    // FIX-2794: each event starts the step's silence window again, and marks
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
    // The step's notes, throttled, onto the task's `statusNote`.
    onActivity: (activity, ctx) => {
      const note = progressNoteOf(activity);
      if (note !== null) progressNotes.get(ctx.request.identity.id)?.report(note);
    },
    // FIX-2900, FIX-2997: the turn's level (`turnAccess`), from the place and never from the prompt.
    access: (ctx) => turnAccess(managerState(ctx.sequencer?.state)),
    // Each call the harness asks about (FIX-2389): one a grant of this try
    // covers runs; any other is held, and the step is stopped for it.
    ...(approveTools ? { onToolApproval: askAboutToolCall } : {}),
  });
  // FIX-2312.
  /** The host's word, else what the harness declares. */
  const stopsOnAbort = options.stopsOnAbort ?? harnessBlock.stopsOnAbort === true;
  // FIX-2900, FIX-2997.
  /** The harness's word that it holds a run fed `level`: without it, such a turn runs no harness. */
  const holds = (level: HarnessAccess): boolean => harnessBlock.enforcesAccess?.includes(level) === true;

  // FIX-2290.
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

  /**
   * **The judge, as a step, never failing the run by failing itself.** Its
   * output is read through the verdict schema; a throw, a timeout or an
   * answer of another shape becomes "no verdict", and the run settles on the
   * phase's check alone (`judged: false`). Absent when no judge was given, so
   * a manager without one runs the chain it always ran.
   */
  //
  // Wrapped in a sequencer of the manager's own, whose chain-level rescue
  // catches a failure anywhere beneath it: a block-level rescue on the host's
  // block does not reach a failure inside a composite judge (a sequencer
  // around an evaluator, which is what a judge usually is).
  const judgeStep =
    judge === undefined
      ? undefined
      : sequencer({ name: `${name}-judge`, inputSchema: harnessJudgeInputSchema })
          .step(judge.block)
          .step(
            handler({
              name: `${name}-judge-verdict`,
              inputSchema: z.unknown(),
              outputSchema: z.object({ verdict: harnessJudgeVerdictSchema }),
              execute: (verdict: unknown) => ({ verdict: judgeVerdictReadSchema.parse(verdict) }),
            }),
          )
          .rescue([
            {
              block: handler({
                name: "harness-manager-judge-unavailable",
                inputSchema: z.unknown(),
                outputSchema: z.object({ verdict: z.null() }),
                execute: (error: unknown) => {
                  console.warn(
                    `[harness-manager] the judge gave no verdict (${error instanceof Error ? error.message : String(error)}); ` +
                      `settling on the phase's check alone.`,
                  );
                  return { verdict: null };
                },
              }),
            },
          ]);

  /** Read the task's pull requests from GitHub, in the run's checkout when it still has one, inside the one network-call bound. */
  const readTaskPullRequests = (ctx: ManagerContext, prs: readonly TaskPullRequest[]) => {
    const path = managerState(ctx.sequencer?.state).workspacePath;
    return readPullRequestStates(ctx, prs, {
      cwd: existsSync(path) ? path : process.cwd(),
      timeoutMs: NETWORK_CALL_TIMEOUT_MS,
    });
  };

  // FIX-2578.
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
      // FIX-2884.
      landed: "unreadable" in reads ? output.landed : withSettledState(output.landed, reads.read),
    };
    // A wake that settles runs no harness, and its open cleared the session the run confirmed:
    // put it back, so a later message to the finished task still resumes it.
    const confirmed = woken !== undefined ? { sessionId: state.previousSessionId } : {};
    if (verdict === "complete") {
      // A wake that settles here took what it was owed before choosing to: nothing is left owed.
      await fenced(writeRunRecord(ctx, identity, { outcome: "succeeded", reason: null, ...confirmed }), "the run record was completed");
      return settled;
    }
    const board = await runBoard(ctx);
    if (verdict === "cancel") {
      if (woken !== undefined) await fenced(writeRunRecord(ctx, identity, confirmed), "the run's session was kept");
      // A person closed the work (D2): a cancel, by the claim holder, which reaches the filer through the task notice.
      const cancelled = await cancelFromTurn(ctx, board, CLOSED_WITHOUT_MERGING);
      if (cancelled.outcome === "declined" && cancelled.reason !== "terminal") {
        throw new HarnessAttemptSuperseded("its pull request was closed without merging");
      }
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

  // FIX-2578.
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
    uses: [managerCapability],
    execute: async (_input, ctx) => {
      if (!awaitPullRequests) return;
      const row = await committedRow(ctx);
      const state = managerState(ctx.sequencer?.state);
      const recorded = await readRunRecord(ctx, state.topic!);
      const wait = row === undefined ? undefined : wokenWait(row);
      if (wait === undefined) return;
      // Each wait is woken once: a later turn of the task (a retry) is not its wake. FIX-2900: it keeps what
      // the wake found, read back from the record since its own state starts empty, so the woken words stay
      // under the wake's lead and a turn the wake made read-only stays read-only. A record from before the
      // finding was kept reads as full access (BP-030).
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
      // FIX-2884.
      // Words a person sent, or the filer on their behalf, always reach the run, told what became of the pull
      // requests; the settle after it reads them again and ends the task. Only news from outside (the pull
      // request's own merge or close, a deadline) settles here with no run. Everything owed is taken first, in
      // one write, and the choice reads what that write took: a line sent while GitHub was read is never taken
      // with a settle that doesn't answer it. A taken steer is this attempt's, so the brief still shows it.
      const take = await takeSteersFor(ctx, `pull-request-wake:${ctx.request.identity.id}`, ctx.request.identity.id, () => []);
      const now = await committedRow(ctx);
      if (personSpokeOnWake(now === undefined ? undefined : answerOf(now, wait.id), take?.taken ?? [])) {
        // FIX-2900 D1: that run is read-only, so a harness that can't hold one there gets no run.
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
   * Settle what `decide` decided. A task held on the run's question has
   * nothing left to settle. A run that passed its check completes, unless a
   * judge read it and, at or over its floor, said `not-done` (the attempt fails
   * with its reason, which is the next attempt's feedback) or `ask` (the task
   * is held on its reason, through the ask step every question takes). With
   * `awaitPullRequests`, a run that opened a pull request settles on it
   * instead, a `not-done` included.
   */
  const settle = handler({
    name: "harness-manager-settle",
    // `null` when no judge ran (`decide`'s output, passed through), the judge
    // step's verdict when one did.
    inputSchema: z.object({ verdict: harnessJudgeVerdictSchema.nullable() }).nullable(),
    outputSchema: managerOutputSchema,
    sequencerStateSchema: managerStateSchema,
    uses: [managerCapability],
    execute: async (input, ctx) => {
      const state = managerState(ctx.sequencer?.state);
      const decision = state.decided!;
      if (decision.settle === "asked") return decision.output;
      // Cancelled while it waited for review: the run records nothing more.
      if (decision.reviewed === "cancelled") return decision.output;
      // Changes asked for and no step took them (the steer check found none to
      // take): never completed over the request.
      if (decision.reviewed === "revise") {
        throw new HarnessAttemptFailed("the review asked for changes, and no step of this run took them");
      }
      const read = input?.verdict ?? null;
      const identity = identityOf(ctx, state);
      // **A task whose work is a pull request is done when it merges** (FIX-2578), read
      // before the judge: a run that opened one settles on it, not on a reading of its last message (FIX-2579).
      const prs = awaitPullRequests
        ? await taskPullRequests(ctx, (await readRunRecord(ctx, state.topic!))?.requestIds ?? [ctx.request.identity.id])
        : [];
      // FIX-2884.
      // A turn that only answered a person on a merged or closed pull request settles on it, whatever a judge read.
      if (state.wakeNews !== null && prs.length > 0) {
        return settleOnPullRequests(ctx, prs, { ...decision.output, judged: read !== null, review: null, landed: decision.landed ?? null });
      }
      if (read !== null && read.verdict !== "done" && read.confidence >= judge!.floor) {
        if (read.verdict === "not-done") {
          if (prs.length === 0) throw new HarnessAttemptFailed(`the judge found the task not done: ${read.reason}`);
          // The person reviews the pull request; the judge's reading goes with it, as information.
          ctx.emit.status(`The judge found the task not done (${read.confidence.toFixed(2)}): ${read.reason}. It waits on its pull request.`, {
            transient: false,
          });
          const output: ManagerOutput = { ...decision.output, judged: true, review: null, landed: decision.landed ?? null };
          return settleOnPullRequests(ctx, prs, output);
        }
        await holdOnQuestion(ctx, read.reason);
        return { ...decision.output, judged: true };
      }
      const review = decision.reviewed === "accepted" || decision.reviewed === "deadline" ? decision.reviewed : null;
      const output: ManagerOutput = { ...decision.output, judged: read !== null, review, landed: decision.landed ?? null };
      // A user who closed the task on accept doesn't wait on its pull requests: they stay as they are.
      if (prs.length > 0 && decision.closed !== true) return settleOnPullRequests(ctx, prs, output);
      await fenced(
        writeRunRecord(ctx, identity, { outcome: "succeeded", reason: null }),
        "the run record was completed",
      );
      return output;
    },
  });

  // FIX-2163; FIX-2543; FIX-2781.
  /**
   * **The review of a run's changes**, between the judge and the
   * steer check before the settle; a pass-through unless `reviewChanges` is
   * on. A run that passed its check (and that a judge found done, or read
   * under its floor, or that no judge read) waits for a person's review when
   * its branch has commits over its base, or when they couldn't be read: only
   * a verified zero skips it. The manager's one suspension; questions hold.
   *
   * A run whose branch already has a pull request open from it, one this
   * task opened, is not asked about: its commits are pushed to that pull
   * request, which is
   * where a person reviews them, as an accept with `pull-request` lands it,
   * with no review recorded. That landing only ever pushes to that pull
   * request: one that fails asks the person (it is never handed to the coding
   * session), offering that pull request alone, never a second one or a
   * local merge; one closed since it was found asks as if there were none.
   * When GitHub can't say whether one is open, the feed says so and the
   * person is asked as usual.
   *
   * - **accepted**: the settle completes the task, with no harness run.
   *   An accept that names how the work lands (`land`) first
   *   lands it through the host: `pull-request` pushes the run's branch and
   *   opens a pull request (recorded in the session's `observed-pull-requests`),
   *   `merge` merges it into the base branch of the person's checkout. Where
   *   it went is on the output's `landed` and said on the stream. A landing
   *   that fails (a refused push, a merge conflict, which is never resolved
   *   here) asks the review again with the error, so the person can retry or
   *   choose the other way; the run's branch and checkout are kept as they are.
   * - **revise**: the words are written as the user's steer, so the steer
   *   check after this takes them into one more step of the same coding
   *   session, on the same attempt, which comes back here. A run whose harness
   *   confirmed no session can't be continued: the try fails, and the steer
   *   stays on the row for the next try's brief.
   * - **the host's deadline**: the task completes with `review: "deadline"`.
   * - **cancelled**: nothing more is recorded, and no run starts.
   *
   * The prompt is read from state alone, so a resume, which runs this step's
   * code again up to the wait, reads nothing new before it.
   */
  const reviewStep = handler({
    name: `${name}-review`,
    inputSchema: z.object({ verdict: harnessJudgeVerdictSchema.nullable() }).nullable(),
    outputSchema: z.object({ verdict: harnessJudgeVerdictSchema.nullable() }).nullable(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerCapability],
    execute: async (input, ctx) => {
      const state = managerState(ctx.sequencer?.state);
      const decision = state.decided;
      if (!reviewChanges || decision?.settle !== "complete") return input;
      // FIX-2884.
      // A turn that answered a person after the pull request merged or closed has nothing to review;
      // the settle reads the pull request again and ends the task.
      if (state.wakeNews !== null) return input;
      const read = input?.verdict ?? null;
      // The judge's not-done fails the try and its ask holds a question, at the settle, as without review.
      if (read !== null && read.verdict !== "done" && read.confidence >= judge!.floor) return input;
      const changes = decision.changes;
      if (changes?.verified === true && changes.count === 0) return input;
      // Its work already landed (with no review when it went onto an open pull
      // request unasked): a step run again neither lands it nor says so twice.
      if (decision.landed != null) return input;
      // Written only as the step ends, with the landing handed to the run (or
      // none), so a resume that runs this step again reads the state it started on.
      const reviewed = async (
        outcome: "accepted" | "deadline" | "revise" | "cancelled" | null,
        landed: Landed | z.infer<typeof landedSchema> | null = null,
        landing: ManagerState["landing"] = null,
        closed = false,
      ) => {
        // FIX-3022: no longer open, so its schedule stops.
        if (reviewLanding !== undefined) await reviewsOpen(ctx)?.delete(state.topic!).catch(() => undefined);
        return ctx.sequencer!.patchState({ decided: { ...decision, reviewed: outcome, landed, closed }, landing });
      };

      // The ways this host can land this run, as the host says (`landWays`): none where landing
      // can't work, and then the review offers the plain accept. Asked once, so a replay offers the same.
      const probe = async (): Promise<LandHow[]> =>
        host.land === undefined || host.landWays === undefined || decision.output.branch === null || state.branch == null
          ? []
          : await host.landWays({ cwd: state.workspacePath, branch: state.branch, baseRef: state.baseRef }).catch(() => []);
      const ways: LandHow[] = ctx.runOnce === undefined ? await probe() : await ctx.runOnce(`review:lands:${state.steerSteps ?? 0}`, probe);
      // **A branch with a pull request open from it lands there, unasked** (FIX-2781): its
      // commits are pushed to that pull request, which is where a person reviews them, and
      // neither a second pull request nor a local merge is offered. Only a pull request a
      // person's accept on this task landed on (`landedPullRequests` on its record): one seen
      // on the branch or opened by the coding session may be someone else's, and is never
      // pushed to unasked; the person is asked, and an accept still reuses it. Asked once, as the ways are.
      type Probed = { open: ExistingPullRequest | null; unread: string | null; notOurs: ExistingPullRequest | null };
      const probeOpen = async (): Promise<Probed> => {
        if (host.existingPullRequest === undefined || !ways.includes("pull-request")) return { open: null, unread: null, notOurs: null };
        try {
          const target = { cwd: state.workspacePath, branch: state.branch!, baseRef: state.baseRef, baseCommit: state.baseCommit };
          const open = await host.existingPullRequest(target);
          if (open === null) return { open: null, unread: null, notOurs: null };
          const link = pullRequestRefFromUrl(open.url);
          const landed = (await readRunRecord(ctx, state.topic!))?.landedPullRequests ?? [];
          const ours = link !== null && landed.includes(pullRequestKey(link));
          return ours ? { open, unread: null, notOurs: null } : { open: null, unread: null, notOurs: open };
        } catch (error) {
          return { open: null, unread: error instanceof Error ? error.message : String(error), notOurs: null };
        }
      };
      const probed =
        ctx.runOnce === undefined ? await probeOpen() : await ctx.runOnce(`review:open-pull-request:${state.steerSteps ?? 0}`, probeOpen);
      // Not knowing is not "none": the feed says so, and the person is asked as without one.
      if (probed.unread !== null) {
        ctx.emit.status(`Couldn't tell whether a pull request is already open from ${state.branch}: ${probed.unread}`, { transient: false });
      }
      // One the run opened from a branch it switched to is never pushed to, whoever opened it: the prompt says so.
      if (probed.notOurs !== null && probed.notOurs.unreachable !== true) {
        ctx.emit.status(
          `Pull request #${probed.notOurs.number} is open from ${probed.notOurs.branch}, but this task didn't open it, so nothing was pushed to it unasked.`,
          { transient: false },
        );
      }
      let onPullRequest = probed.open;
      // The pull request the review names for a user's `pull-request` accept (FIX-2920): it goes only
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
      // **Where a person looks at the work** (FIX-2782): the task's recorded pull requests, as the settle
      // reads them, and the one open from its branch, whoever opened it (FIX-2920); each once. Read once, as the ways are.
      // Only shown on the card: a failed read shows none rather than failing the review.
      const readPullRequests = async (): Promise<ReviewPullRequest[]> => {
        const recorded = await readRunRecord(ctx, state.topic!)
          .then((record) => taskPullRequests(ctx, record?.requestIds ?? [ctx.request.identity.id]))
          .catch(() => []);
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
      // person asked it the first time (FIX-2658).
      const pending = state.landing ?? null;
      // Whether a person answered this review (a pending landing is one they
      // answered): a landing nobody was asked about records no review.
      let askedPerson = pending !== null;
      // The last landing that failed, shown on the review asked again, with a retry.
      let failed: { land: LandHow; message: string } | null = null;
      let attempts: Array<{ land: LandHow; message: string }> = pending?.attempts ?? [];
      let again: HarnessReviewAnswer | null =
        pending !== null
          ? { verdict: "accepted", land: pending.land, ...(pending.words !== null ? { words: pending.words } : {}) }
          : onPullRequest !== null
            ? { verdict: "accepted", land: "pull-request" }
            : null;
      // FIX-3008: whether an end of the review already read its pull request still open.
      let releasedOpen = false;
      // FIX-3022: the task's recorded pull requests, each named among what ends the review, so a merge of any reaches it.
      const readRecorded = () =>
        readRunRecord(ctx, state.topic!)
          .then((record) => taskPullRequests(ctx, record?.requestIds ?? [ctx.request.identity.id]))
          .catch((): TaskPullRequest[] => []);
      const recorded = ctx.runOnce === undefined ? await readRecorded() : await ctx.runOnce(`review:recorded:${state.steerSteps ?? 0}`, readRecorded);
      // Pull requests read closed without merging since the review was first asked: no longer named.
      const closedSince = new Set<string>();
      // As an accept onto a pull request closed since it was named (FIX-2920): asked again without it, with every way to land the work.
      const withoutClosed = (number: number) => {
        ctx.emit.status(`Pull request #${number} was closed without merging, so the review is asked again without it.`, { transient: false });
        named = null;
        onPullRequest = null;
        workPullRequest = null;
        lands = ways;
      };
      // What ends the review unanswered: each of the task's pull requests (recorded, or open from the branch and named),
      // and the run's work reaching its base.
      const endedBy = (reviewedOn: TaskPullRequest | null) => {
        const all = [...recorded, ...(reviewedOn === null ? [] : [reviewedOn])].filter((pr) => !closedSince.has(pr.key));
        const prs = all.filter((pr, i) => all.findIndex((other) => other.key === pr.key) === i);
        return { prs, closedBy: [...prs.map((pr) => ({ event: PULL_REQUEST_EVENT, key: pr.key })), { event: WORK_LANDED_EVENT, key: state.topic! }] };
      };
      // FIX-3022: what had already landed when the review was first asked. The run held the credentials that
      // push and merge, so a landing from before the card may be its own: only one that appears while the card
      // waits ends it. Read from the run's checkout alone: a pull request's merge time says when it merged.
      const readLandedAtAsk = async (): Promise<{ inBase: boolean; askedAt: number }> => {
        const cwd = state.workspacePath;
        const askedAt = Date.now();
        return { inBase: cwd != null && (await workOnBase(host, cwd, state.baseBranch ?? state.baseRef)) !== null, askedAt };
      };
      const landedAtAsk =
        ctx.runOnce === undefined ? await readLandedAtAsk() : await ctx.runOnce(`review:landed-at-ask:${state.steerSteps ?? 0}`, readLandedAtAsk);
      // FIX-3022: a schedule of its own checks the base, and delivers the landed event the review names; never
      // for work that was on the base before the card.
      if (reviewLanding !== undefined && state.workspacePath != null && !landedAtAsk.inBase) {
        const claim = ctx.sequencer?.state.claim ?? null;
        const collectionId = claim?.collectionId ?? boardCollectionId;
        const taskId = managerState(ctx.sequencer?.state).taskId;
        if (collectionId !== undefined && taskId !== null) {
          const review = {
            topic: state.topic!,
            taskId,
            collectionId,
            session: claim?.session ?? null,
            cwd: state.workspacePath,
            baseRef: state.baseBranch ?? state.baseRef ?? null,
          };
          await reviewsOpen(ctx)?.create(state.topic!, openReviewSchedule(review, reviewLanding.everyMinutes ?? REVIEW_LANDING_EVERY_MINUTES), { replace: true });
        }
      }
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
        // FIX-3008: the pull request the review names, whose merge or close ends the review unanswered.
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
              reviewPrompt(changes, decision.output.branch, read, decision.diff ?? null, decision.checks ?? null, {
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
              // Each changed file's lines, when they were read (FIX-2384); `null` when they couldn't be.
              files: decision.diff?.verified === true ? decision.diff.files : null,
              fileCount: decision.diff?.verified === true ? decision.diff.fileCount : null,
              added: decision.diff?.verified === true ? decision.diff.added : null,
              removed: decision.diff?.verified === true ? decision.diff.removed : null,
              judge: read,
              checks: decision.checks ?? null,
              lands: lands.filter((land) => (land === "merge" ? mergeOffered() : pullRequestOffered())),
              landFailed: failed,
              // Every try of the last landing, oldest first (FIX-2658).
              landAttempts: attempts,
              // What a person decides on, beside the commits (FIX-2782).
              goal: state.goal ?? null,
              answer: decision.output.answer,
              pullRequests,
              // The pull request a `pull-request` accept puts the work on, rather than opening one (FIX-2920).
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
          return input;
        }
        if (asked.cancelled) {
          // FIX-3008; FIX-3022: ended by a pull request's merge or close, or by the work reaching its base,
          // with the task still this run's.
          const ended = await reviewEnded(ctx, state, round, ends.prs, reviewedOn, landedAtAsk);
          if (ended !== null && "merged" in ended) {
            ctx.emit.status(`Pull request #${ended.merged.number} was merged, so the review is closed: the work landed there.`, {
              transient: false,
            });
            // Shown as the task's landing: merged in that pull request. Nobody answered, so no accept is recorded.
            const pr = ended.merged;
            await reviewed(null, {
              kind: "pull-request",
              url: pr.url ?? `https://${pr.host}/${pr.repository}/pull/${pr.number}`,
              number: pr.number,
              branch: pr.branch ?? state.branch ?? "",
              base: pr.base ?? baseNameOf(state.baseBranch ?? state.baseRef),
              remote: `https://${pr.host}/${pr.repository}`,
              existing: true,
              state: "merged",
            });
            return input;
          }
          if (ended !== null && "inBase" in ended) {
            ctx.emit.status(`The run's commits are already on ${ended.inBase.base}, so the review is closed: the work landed there.`, {
              transient: false,
            });
            await reviewed(null, ended.inBase);
            return input;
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
          return input;
        }
        answer = harnessReviewAnswerSchema.parse((asked as { answer: unknown }).answer);
        askedPerson = true;
        // A person's answer starts the landing's tries over.
        attempts = [];
        }
        if (answer.verdict === "accepted" && answer.land === undefined) {
          await reviewed("accepted", null, null, answer.close === true);
          return input;
        }
        if (answer.verdict === "accepted") {
          // The landing onto an open pull request nobody was asked about goes
          // only there: it never opens one, should that pull request be gone.
          const unasked = !askedPerson;
          const onNamed = !unasked && answer.land === "pull-request" && named !== null;
          // Once per round, so a resume that runs this again doesn't push or merge twice.
          const outcome = await landOnce(ctx, state, decision, read, answer.land!, `land:${state.steerSteps ?? 0}:${round}`, unasked || onNamed);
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
              const handed = await handLandingToRun(ctx, state, answer.land!, answer.words ?? null, attempts);
              if (handed !== null) {
                // "revise" because the run takes one more step through the steer
                // loop; the pending `landing` it carries lands again when that step stops.
                await reviewed("revise", null, handed);
                return input;
              }
            }
            // Asked again with the error and a retry; the feed says so through the review's prompt.
            continue;
          }
          // Kept on the task's record before the review is written as done, so a
          // resume (which skips a done review) never loses it.
          if (outcome.landed.kind === "pull-request") await rememberLandedPullRequest(ctx, state, outcome.landed);
          await reviewed(askedPerson ? "accepted" : null, outcome.landed);
          ctx.emit.status(landedLine(outcome.landed), { transient: false });
          if (outcome.landed.kind === "pull-request") {
            followRecordedPullRequests(ctx, onPullRequestRecorded, followingRun(ctx));
            await recordLandedPullRequest(ctx, outcome.landed);
          }
          return input;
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
        return input;
      }
    },
  });

  // FIX-3008; FIX-3022.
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
    landedAtAsk: { readonly inBase: boolean; readonly askedAt: number },
  ): Promise<
    | null
    | { readonly merged: PullRequestRead }
    | { readonly inBase: InBase }
    | { readonly closed: readonly TaskPullRequest[] }
    | { readonly reads: PullRequestRead[] }
  > => {
    const read = async () => {
      const committed = await committedRow(ctx);
      if (committed === undefined || committed.status !== "in_progress" || committed.attempts !== state.attempt) return null;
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
      const onBase = live === null || landedAtAsk.inBase ? null : await workOnBase(host, live, state.baseBranch ?? state.baseRef);
      if (onBase !== null) return { inBase: { kind: "in-base" as const, ...onBase } };
      // Named pull requests read closed without merging, read with or without the checkout.
      const closed = prs.filter((pr) => reads.find((read) => read.key === pr.key)?.state === "closed");
      if (closed.length > 0) return { closed };
      return { reads };
    };
    return ctx.runOnce === undefined ? read() : ctx.runOnce(`review:released:${state.steerSteps ?? 0}:${round}`, read);
  };

  // FIX-2781.
  /**
   * Add a pull request an accept landed on to the task's record, so a later turn
   * of the task pushes to it unasked. Refused, a later attempt holds the task,
   * and this one stops as any fenced write's does.
   */
  const rememberLandedPullRequest = async (
    ctx: BlockContext,
    state: ManagerState,
    landed: Extract<Landed, { kind: "pull-request" }>,
  ): Promise<void> => {
    const link = pullRequestRefFromUrl(landed.url);
    if (link === null) return;
    const key = pullRequestKey(link);
    const known = (await readRunRecord(ctx, state.topic!))?.landedPullRequests ?? [];
    if (known.includes(key)) return;
    await fenced(
      writeRunRecord(ctx, identityOf(ctx, state), { landedPullRequests: [...known, key] }),
      "the pull request the accept landed on was kept",
    );
  };

  // FIX-2658.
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
    return { land, words, attempts };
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
    read: HarnessJudgeVerdict | null,
    how: LandHow,
    key: string,
    onlyExisting = false,
  ): Promise<{ landed: Landed } | { error: string; reason?: string }> => {
    const attempt = async (): Promise<{ landed: Landed } | { error: string; reason?: string }> => {
      try {
        if (host.land === undefined) throw new WorkspaceRefusedError("land-unsupported", "this host can't push or merge a run's branch");
        // The base commit lets the host land the branch the checkout is on when
        // the run moved its work off its own (FIX-2658). A pull request open from that
        // branch is pushed to only when an accept on this task landed on it (FIX-2973): one seen
        // on the branch or opened by the coding session may be someone else's, as above.
        const ownPullRequests = (await readRunRecord(ctx, state.topic!))?.landedPullRequests ?? [];
        const target = { cwd: state.workspacePath, branch: state.branch!, baseRef: state.baseRef, baseCommit: state.baseCommit, ownPullRequests };
        const landed =
          how === "merge"
            ? await host.land(target, { kind: "merge" })
            : await host.land(target, {
                kind: "pull-request",
                ...pullRequestText(state, decision, read),
                ...(onlyExisting ? { onlyExisting: true } : {}),
              });
        return { landed };
      } catch (error) {
        return {
          error: error instanceof Error ? error.message : String(error),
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
        const row = await committedRow(ctx);
        if (!live()) return;
        const ours =
          row !== undefined &&
          row.status === "in_progress" &&
          row.attempts === state.attempt &&
          // This turn's own row (FIX-2133 D3): a later turn of the attempt is another run's.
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
            // the row: these lines are the next step's, never dropped (D2).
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

  // FIX-2254 D2.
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
   * counts it refused, never drops it** (D2): `refused` is owed to the next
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
    if (!watch.stopped) steerWatches.delete(requestId);
  };

  // FIX-2878.
  /**
   * Whether this run is a plan run: its harness is a plan harness (its own
   * level is `read-only`), or its record froze `plan: true`, which a later
   * deploy of the same harness id at full access doesn't undo.
   */
  const isPlanRun = async (ctx: ManagerContext): Promise<boolean> => {
    if (harnessAccess === "read-only") return true;
    const state = managerState(ctx.sequencer?.state);
    if (state.runPlan != null) return state.runPlan;
    // No plan setting on the run's state: the record's. A read that fails fails the turn, never passes it as no plan run.
    return state.topic != null && (await readRunRecord(ctx, state.topic))?.frozenPlan === true;
  };

  /**
   * **Before every harness turn**, the first, a steer's and an approval's
   * resume alike: a run frozen as a plan run never runs a turn on a harness
   * that is no longer a plan harness. Refused by name, as the claim refuses
   * `plan: true` on one (`plan_unsupported`).
   */
  const planHarnessGuard = handler({
    name: `${name}-plan-guard`,
    inputSchema: z.unknown(),
    outputSchema: z.void(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerCapability],
    execute: async (_input, ctx) => {
      if (harnessAccess === "read-only" || !(await isPlanRun(ctx))) return;
      throw new HarnessAttemptFailed(
        `plan_unsupported: this task runs as a plan run, and harness "${harnessLabel ?? "of this run"}" isn't a plan harness any more, so its run could write. ` +
          `File it again for a plan harness, or ask the user. Nothing ran.`,
      );
    },
  });

  // The harness step, with what a steer's stop does to it: a step stopped for
  // a steer ends with a marker, not an error, so the request goes on.
  const harnessStep = sequencer({ name: `${name}-harness-step`, inputSchema: z.object({ prompt: z.string() }).passthrough() })
    .tap(planHarnessGuard)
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
        releaseCheckout(checkoutLeaseFromState(ctx.sequencer?.state));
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
            // FIX-2794: a run stopped for silence, or at its cap, failed, in the
            // stop's own words. Not the harness's error, whose cause is the
            // abort: such a run was stopped by no one, and must not read as a stop.
            const fired = harnessStops.takeFired(ctx.request.identity.id);
            // The guard's refusal ran no turn: nothing of the run's to check.
            const refusedBeforeTurn = error instanceof HarnessAttemptFailed && error.message.startsWith("plan_unsupported:");
            if (watch?.stopped !== true && !refusedBeforeTurn) {
              // FIX-2878: a plan turn that wrote and then threw is named, its own error kept beside it.
              const reported = fired?.message ?? (error instanceof Error ? error.message : String(error));
              const failed = await planWriteFailure(ctx as ManagerContext, reported);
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

  // FIX-2086.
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
      row.status === "in_progress" &&
      row.attempts === state.attempt &&
      // A later turn of the attempt claimed since is another run's (FIX-2133 D3).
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
    const lease = await acquireCheckout(state.workspacePath, `${state.taskId}#${state.attempt}`, ownership, Date.now, ctx.signal);
    await ctx.sequencer!.patchState({ lockPath: lease.lockPath, leaseToken: lease.token, previousSessionId: session, steerSteps: loop });
    // A step after the verdict for a review's "Ask for changes" starts a new round where the reviewed one
    // ended (FIX-2782), so the next review sets the revision's commits apart from the ones already reviewed.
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

  // FIX-2389.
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
    uses: [managerCapability],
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

  // FIX-2878.
  /**
   * **The plan-run check, after every turn of a plan harness** (one whose own
   * level is `read-only`): before a held tool call can suspend the run for an
   * approval, before a steer loops into another turn that could undo a
   * write, and before the verdict. A turn that wrote fails its attempt, by
   * name; an errored turn's own words are kept beside it. A reused checkout
   * with no baseline fails closed. A pass-through on any other harness.
   */
  const planTurnCheck = handler({
    name: `${name}-plan-check`,
    inputSchema: z.unknown(),
    outputSchema: z.void(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerCapability],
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

  /**
   * What a plan harness's turn wrote, as the attempt's failure, or `undefined`
   * when it wrote nothing (or this isn't a plan harness). `harnessSaid` is the
   * turn's own error, kept beside the violation. Run after a turn that
   * returned ({@link planTurnCheck}) and before a turn that threw rethrows.
   */
  const planWriteFailure = async (ctx: ManagerContext, harnessSaid: string | undefined): Promise<HarnessAttemptFailed | undefined> => {
    if (!(await isPlanRun(ctx))) return undefined;
    const state = managerState(ctx.sequencer?.state);
    if (state.filesOnly === true || state.branch == null) return undefined;
    const wrote =
      state.planBaseline == null
        ? "has no baseline for a reused checkout, so what earlier turns wrote there can't be told apart"
        : await planRunWrote(
            { workspacePath: state.workspacePath, branch: state.branch, baseCommit: state.baseCommit },
            state.planBaseline.ignored,
            state.planBaseline.settings,
          );
    if (wrote === undefined) return undefined;
    return new HarnessAttemptFailed(`plan run ${wrote}, and a plan run writes nothing.${harnessSaid === undefined ? "" : ` The harness also reported: ${harnessSaid}.`}`);
  };

  const approvalStep = handler({
    name: `${name}-tool-approval`,
    inputSchema: z.unknown(),
    outputSchema: z.unknown(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerCapability],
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
      const lease = await acquireCheckout(state.workspacePath, `${state.taskId}#${state.attempt}`, ownership, Date.now, ctx.signal);
      await ctx.sequencer!.patchState({ lockPath: lease.lockPath, leaseToken: lease.token, previousSessionId: session });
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
    uses: [managerCapability],
    execute: async (value: unknown, ctx) => {
      // An answered approval already resumes the session: its step goes round as it is.
      if ((value as { again?: unknown } | null)?.again === true) return value;
      // A step that ended on its own after its watch stopped it leaves the watch: it goes here.
      steerWatches.delete(ctx.request.identity.id);
      return (await stepForSteer(ctx, value === STOPPED_FOR_STEER)) ?? value;
    },
  });

  /**
   * Before the settle: a steer that landed while the verdict, the judge or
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
    uses: [managerCapability],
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

  // FIX-2831 D1.
  /**
   * **The run's replies, when its turn ends**: after its push or landing,
   * before the settle. A pass-through unless the host hands a poster
   * (`replies`). The drafts this run wrote are read from its checkout
   * (`readReplyDrafts`: a link out, or an oversized file, is refused unread),
   * removed so a replay never posts one twice, and handed to the poster with
   * the task's pull requests and the task itself. Those are the ones its
   * landings opened or pushed to, and the one GitHub says is open from the
   * run's own branch (not a fallback one) on the pinned remote (`existingPullRequest`), on github.com;
   * never one the recorder took from the run's own output. At most once, deliberately: a draft
   * GitHub then fails to take is gone from the checkout, and its session line
   * says why it wasn't posted. Each ends as a line in the session. A
   * turn that only answers on a merged or closed pull request (`wakeNews`)
   * posts nothing, and says so. Never fails the run.
   */
  const postReplies = handler({
    name: `${name}-post-replies`,
    inputSchema: z.unknown(),
    outputSchema: z.void(),
    sequencerStateSchema: managerStateSchema,
    uses: [managerCapability],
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
            const found = await host.existingPullRequest({ cwd: state.workspacePath, branch: state.branch, baseRef: state.baseRef, baseCommit: state.baseCommit });
            // Only from the run's own branch: with it gone, the lookup falls back to whatever branch the
            // checkout is on, and `gh pr list --head` matches by name, so an unrelated pull request's
            // branch checked out here would otherwise count as this task's.
            const ref = found === null || found.branch !== state.branch ? null : pullRequestRefFromUrl(found.url);
            if (ref !== null) open = { host: ref.host, repository: `${ref.owner}/${ref.name}`, number: ref.number };
          } catch (error) {
            say(`Couldn't tell whether a pull request is open from ${state.branch}, so replies go only to one this task landed on: ${error instanceof Error ? error.message : String(error)}`);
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
        say(`The run's replies were not posted: ${error instanceof Error ? error.message : String(error)}.`);
      }
    },
  });

  const chain = sequencer({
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
    .step(decide);
  const worker = (
    judgeStep === undefined
      ? chain
      : chain.stepIf(
          (judgeInput: HarnessJudgeInput | null) => judgeInput !== null,
          (judgeInput: HarnessJudgeInput | null) => judgeInput!,
          judgeStep,
          // Bounded like the phase's own hooks, and reserved for by
          // `harnessDrainBudgetMs({ judge: true })`.
          { abortSignal: () => AbortSignal.timeout(NETWORK_CALL_TIMEOUT_MS) },
        )
  )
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
 * A feature row's identity checks: the row's segment is the manager's mode, by
 * its name or its former name (a row filed before the rename), and, on a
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
  mode: Pick<ModeSpec, "name" | "formerName">,
  fixedBoard: boolean,
): void {
  const configuredPhase = mode.name;
  // **A manager runs exactly one phase, and it must be the one on the row.**
  // Without this the caller's phase names the checkout, the branch and the
  // run record while the CONFIGURED phase supplies the prompt and the
  // done-condition — so a row seeded `review` would be handed implement's
  // instructions, judged by implement's completion check, and settled as a
  // completed review. That is the silent wrong success this lab exists to
  // remove, wearing the phase surface as a disguise.
  //
  // Refused here as well as at `seed`, because a task can reach this board
  // by any route that can write a row, and this is where the wrong
  // semantics would actually execute.
  // **Compared canonically, because the identity it guards is.** A durable
  // row outlives the process that filed it, so a restart with the phase
  // spelled differently — `IMPLEMENT` for `implement` — meets rows already
  // on the board. `harnessTaskId` folds case, so those are the SAME task,
  // the same checkout and the same branch; a raw comparison here called them
  // different and refused, after `wake` had claimed the row and charged it.
  // Once per wake, until a valid task's budget was gone, for a mismatch its
  // own identity says does not exist.
  // BP-030: a row filed under the mode's former name is the same mode.
  if (!sameSegment(phaseName, configuredPhase) && !(mode.formerName !== undefined && sameSegment(phaseName, mode.formerName))) {
    throw new HarnessAttemptFailed(
      `[harness-manager] task ${taskId} is a "${phaseName}" task on a manager ` +
        `configured for "${configuredPhase}". Refusing rather than running ` +
        `${configuredPhase}'s prompt and completion check against it.`,
    );
  }

  // **And the row's ID must be the one its payload derives**, for the same
  // reason and by the same route. A follow-up's own id is not: it continues
  // its root's run, so its root's id is the one compared. The board
  // capability this flow returns lets a sibling or outer block add a row
  // with an ID of its choosing, and
  // every partition below — checkout, branch, run topic — is built from the
  // PAYLOAD. Two rows carrying one `{ issue, phase }` under two different
  // IDs therefore both pass every guard here and land on one tree, one
  // branch and one run record: duplicate paid model work on a single
  // artifact, one run's record overwritten by the other, and either run's
  // pull request satisfying the other's completion check. "Separate trees
  // pushing one ref is not isolation" is the rule `branchFor` states; this
  // is the same collapse reached through the row id instead. A board read
  // from the claim builds those partitions from the task id rather than the
  // payload, so the collapse can't happen there, and its ids are minted.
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

// FIX-2578.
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

// FIX-2578.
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

// FIX-2578.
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
    judged: false,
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


// BR-19.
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
  if (answer.kind === "refused") return answer;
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
    // context, like the kept files (BR-15): never pinned from the record.
    ...(answer.kind === "repo" && answer.heldPrefix !== undefined ? { heldPrefix: answer.heldPrefix } : {}),
  };
}

/** A source's or host's refusal, as the reason the run records. */
function refusedMessage(by: "source" | "host", refusal: { reason: string; message: string }): string {
  return `[harness-manager] the workspace ${by} refused this run (${refusal.reason}): ${refusal.message}`;
}

// FIX-2086.
/** How often a running step's row is read for a steer. */
export const STEER_POLL_MS = 1_000;

/** What a harness step stopped for a steer hands on, in place of a handle. */
const STOPPED_FOR_STEER = "harness-manager:stopped-for-steer";

/** One harness step's watch for a steer. */
interface SteerWatch {
  /** Set when the watch stopped the step for a steer. */
  stopped: boolean;
  timer: ReturnType<typeof setTimeout> | undefined;
  // FIX-2254.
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

// FIX-2254 D2.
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

// FIX-2578.
/** The lead a wake's words open with while the task's pull request is still open. */
const PULL_REQUEST_NEWS =
  "News on your pull request, which is still open. Your checkout and your earlier work are as you left them. " +
  "Act on what it says, then push your changes to the pull request's branch:";

// FIX-2884.
/** Whether `steer` is words someone sent the run: a person's, or the filer's on their behalf. A service's delivery or the board's deadline is news, not a message to answer. */
function spokenToTheRun(steer: Pick<TaskSteer, "from">): boolean {
  return steer.from === "user" || steer.from === "filer";
}

// FIX-2884.
/** Whether a person spoke on a pull-request wake: the steer that answered the wait, or one the wake took after it. */
function personSpokeOnWake(answer: TaskSteer | undefined, taken: readonly TaskSteer[]): boolean {
  return (answer !== undefined && spokenToTheRun(answer)) || taken.some(spokenToTheRun);
}

// FIX-2884.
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

// FIX-2997.
/** The lead a contained run's brief opens with: it writes only its checkout, and the host commits for it. */
const CONTAINED_LEAD =
  "You are contained to your checkout: you can change files inside it, and nothing outside it. " +
  "You can't commit, since git's own directory is outside the checkout, so don't run `git commit`: " +
  "the host commits your changes when your turn ends.";

// FIX-2900.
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
