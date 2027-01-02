/**
 * `@flow-state-dev/core/harness` — the coding-harness vocabulary, on one
 * documented subpath.
 *
 * Three records live here: the harness contract (what a harness block is
 * handed and hands back, and the hooks a host feeds it through), the run's
 * plan record (the to-do list every harness writes into), and the session's
 * pull-request record (the pull requests a session opened). With them, the
 * helpers a harness package calls: its child process's environment, live
 * steering, activity, and the pull-request recorder.
 *
 * Isomorphic: browser code reads the plan and pull-request keys from here
 * without importing the package root.
 */

// LAB-152.
/** The harness contract: the run's input, envelope and handle, and the hooks a host wires. */
export {
  HARNESS_ACCESS_LEVELS,
  harnessFailureKind,
  harnessModelId,
  harnessModelLabel,
  harnessModelSchema,
  harnessRunEnvelopeSchema,
  harnessRunHandleSchema,
  harnessRunInputSchema,
  harnessSchema,
  harnessUsageWindowSchema,
  estimateHarnessCost,
  narrowestAccess,
  ownLevelAccess,
  reportHarnessSpend,
} from "../types/harness";
export type {
  ClassifiedHarnessError,
  HarnessActivity,
  HarnessAccess,
  HarnessActivityHook,
  HarnessBilling,
  HarnessCredential,
  HarnessEventHook,
  Harness,
  HarnessBlock,
  HarnessCallbackContext,
  HarnessCostBasis,
  HarnessFailureKind,
  HarnessFeeds,
  HarnessModel,
  HarnessModelInfo,
  HarnessModelList,
  HarnessReadiness,
  HarnessReadinessCheck,
  HarnessResolver,
  HarnessRunCost,
  HarnessDeclinedCall,
  HarnessRunEnvelope,
  HarnessRunHandle,
  HarnessRunInput,
  HarnessRunOutcome,
  HarnessRunSpend,
  HarnessRunStatus,
  HarnessRunUsage,
  HarnessSessionHook,
  HarnessSource,
  HarnessSteer,
  HarnessSteerHook,
  HarnessToolApprovalDecision,
  HarnessToolApprovalHook,
  HarnessToolApprovalRequest,
  HarnessUsageHook,
  HarnessUsageLevel,
  HarnessUsageReader,
  HarnessUsageReading,
  HarnessUsageReport,
  HarnessUsageWindow,
} from "../types/harness";

// FIX-2519, FIX-2520.
/** A turn's files, as a harness reads and refuses them. */
export {
  HarnessAttachmentRefusedError,
  HarnessAttachmentUnavailableError,
  readHarnessAttachments,
  promptWithTurnText,
  readHarnessTurnFiles,
  refuseUnacceptedAttachments,
} from "../types/harness-attachments";
export type { HarnessAttachmentBytes, HarnessTurnFiles } from "../types/harness-attachments";

/**
 * The run's plan record: the shape every harness writes its to-do list into,
 * the per-run list marker, and the writer for whole-list plans.
 */
export {
  OBSERVED_PLAN,
  OBSERVED_PLAN_LIST,
  harnessConversationNamespace,
  harnessRunNamespace,
  observedOutcomeSchema,
  observedPlanCollection,
  observedPlanItemStateSchema,
  observedPlanListCollection,
  observedPlanListStateSchema,
  openHarnessPlanWriter,
  planKeySegment,
  planRecordResources,
  planResourcesPrefix,
  readPlanTarget,
  replacePlanList,
} from "../types/harness-plan";
export type {
  HarnessPlanWriter,
  ObservedOutcome,
  ObservedPlanListStatus,
  PlanListCollection,
  PlanListItem,
  PlanListMarkerCollection,
  PlanMarkerRead,
  ReplacePlanListResult,
} from "../types/harness-plan";

/**
 * The session's pull-request record: the rows, the rules that read a create
 * call, the one writer, and the recorder (a function harness blocks call, and
 * a block a flow adds as a step).
 */
export {
  DEFAULT_PULL_REQUEST_RULES,
  OBSERVED_PULL_REQUESTS,
  PULL_REQUEST_EVENT,
  githubPullRequestRule,
  observedPullRequestStateSchema,
  observedPullRequestsCollection,
  pullRequestKey,
  pullRequestNumberOfKey,
  pullRequestRefFromUrl,
  writePullRequests,
} from "../types/pull-requests";
export type {
  ObservedPullRequestState,
  PullRequestCollection,
  PullRequestLink,
  FollowingRun,
  PullRequestFollower,
  PullRequestRecordedCallback,
  RecordedPullRequest,
  PullRequestRef,
  PullRequestRule,
  PullRequestSource,
  PullRequestToolCall,
  WritePullRequestsOptions,
} from "../types/pull-requests";
export {
  followRecordedPullRequests,
  pullRequestRecordedOf,
  pullRequestRecorder,
  pullRequestWritesSettled,
  recordPullRequests,
  whenPullRequestRecorded,
} from "../helpers/pull-request-recorder";
export type { PullRequestRecorderContext, RecordPullRequestsOptions } from "../helpers/pull-request-recorder";

/** The allowlisted environment for a harness's child process, and the base every harness's list starts from. */
export { appendGitConfigEnv, DIRECT_API_KEY_NAMES, GH_TOKEN_CREDENTIAL_HELPER, gitHubAccountEnv, gitHubAccountFrom, HARNESS_BASE_PASS, harnessEnv, parseHarnessPass, PROXY_ENV_NAMES, withoutDirectApiKeys } from "../helpers/harness-env";
export type { GitHubAccount, HarnessEnvOptions, HarnessPassNames } from "../helpers/harness-env";
/** One flow's live steering: the hook its harness is handed, and the action that hands a line in. */
export { harnessSteering } from "../helpers/harness-steering";
export type { HarnessSteerActionOptions, HarnessSteerAnswer, HarnessSteering } from "../helpers/harness-steering";
/** A harness's activity events, read off its stream and reported to the host's hook. */
export { harnessActivityOf, reportHarnessActivity, reportHarnessEvent } from "../helpers/harness-activity";
/** A run's duration, formatted the way every harness reports it. */
export { formatRunDuration } from "../helpers/run-duration";
/** A harness run's stop: the `AbortError` at the root of its stop errors, and the race against its signal. */
export { harnessAbortRace, harnessStopCause } from "../helpers/harness-abort";
/** The mixin a harness package exports beside its agent block. */
export { harnessAgentMixin } from "../helpers/harness-mixin";
/** The item scaffolding every harness emitter shares: provenance, base fields, text items, tool items and the error item. */
export {
  appendHarnessText,
  closeHarnessTextItem,
  closeHarnessToolItems,
  emitHarnessError,
  HARNESS_ITEM_VISIBILITY,
  harnessItemBase,
  harnessItemFields,
  harnessItemProvenance,
  harnessToolErrorText,
  mintHarnessItemId,
  openHarnessTextItem,
  openHarnessToolItem,
  settleHarnessToolItem,
} from "../helpers/harness-items";
export type { HarnessOpenText, HarnessOpenTool } from "../helpers/harness-items";
