/**
 * `@flow-state-dev/core/internal` — core's one hidden entry, for our own
 * packages only.
 *
 * It holds the runtime seams that engine, orchestration, workforce and the
 * harness packages share: the request host and the internal context type the
 * engine builds, the wait gate, the dispatch, request-end, spend, resume and
 * board-notice seams, the request's side-chain pool, the replay read model,
 * and the internal item surface (the `ref` block value and the runtime item
 * union, from `@flow-state-dev/contracts/items/internal`).
 *
 * Not for apps: none of these names is on core's root or `core/types`, and an
 * app, example or docs page that imports any `@flow-state-dev/<pkg>/internal`
 * path fails the import census in CI. A name an app author needs belongs on a
 * public entry with a README line instead.
 */

/** The internal context type: the public `BlockContext` plus the runtime's wiring. */
export type { InternalBlockContext } from "../types/block";

/** The running session's identity, or `undefined` in a context that runs with none. */
export { runningSessionOf } from "../helpers/running-session";

/** Every page of a collection read across the running owner's sessions. */
export { entriesAcrossSessions } from "../helpers/entries-across-sessions";
export { untilAborted } from "../helpers/with-timeout";

// FIX-999.
/**
 * The request host: how a framework package reaches facilities only
 * the runtime can provide. `requestHostOf` reads it, `undefined` when none is
 * wired; `requireRequestHost` throws by name.
 */
export { NoRequestHostError, requestHostOf, requireRequestHost } from "../types/request-host";
export type {
  LivenessAnswers,
  ParentTaskOutcome,
  RequestHost,
  RequestSessions,
  RequestWaits,
  RequestWakes,
  ResumeWaitInput,
  ResumeWaitResult,
  SessionHistory,
  SessionHistoryQuery,
  SessionList,
  SessionListQuery,
  ListedSession,
  SessionTurn,
  SessionTurnsQuery,
  UserSuspensionPage,
  UserSuspensionsQuery,
  PeerSessionView,
  SettleParentTaskInput,
  SettleParentTaskResult,
  SuspensionAddress,
  WaitDeadlines,
  WakeSettleResult,
  WakeView,
} from "../types/request-host";

/**
 * The wait gate: what a request parks on while work it started runs
 * elsewhere, and how the wait ends: the work's ending, its deadline, or a stop.
 */
export {
  MAX_WAIT_DEPTH,
  WAIT_DEADLINE_ENTRY,
  WAIT_DEADLINE_OUTCOME,
  WAIT_GATE_REASON,
  canHoldWait,
  continuesAtExpiry,
  isWaitGate,
  parkOnWait,
  parseWaitOutcome,
  recordedWaitOutcome,
  waitGateDataOf,
} from "../types/wait-gate";
export type {
  ParkOnWaitInput,
  WaitEndingErrorCode,
  WaitGateBinding,
  WaitGateData,
  WaitOutcome,
  TaskAddress,
} from "../types/wait-gate";
export { waitOnRequest } from "../blocks/wait-on-request";
export type { RequestWaitOutcome, WaitOnRequestInput } from "../blocks/wait-on-request";

// FIX-2519.
/** The harness attachment seam: the request's file reader, under a symbol slot. */
export { ATTACHMENT_SEAM } from "../types/attachment-seam";
export type { AttachmentSeam } from "../types/attachment-seam";

// FIX-2522.
/** The user attachment seam: copies of a turn's files, and new files a block made, kept in the user's own scope. */
export {
  USER_ATTACHMENT_SEAM,
  UserAttachmentsUnavailableError,
  discardAttachmentsForUser,
  keepAttachmentsForUser,
  keepBytesForUser,
} from "../types/user-attachment-seam";
export type { NewUserFile, UserAttachmentSeam } from "../types/user-attachment-seam";

// FIX-367.
/** The resource file seam: what file a resource's content is, without its bytes. */
export { RESOURCE_FILE_SEAM, resourceFileInfo } from "../types/resource-file-seam";

// FIX-2686.
/** A task board's reads of a session the server recorded, in a run untrusted input started. */
export { HELD_SESSION_SEAM, heldSessionReach } from "../types/held-session-seam";
export type { HeldSessionSeam } from "../types/held-session-seam";
export type { ResourceFileInfo } from "../types/resource-file-seam";

/** The dispatch seam: the runtime's dispatch operation, under a symbol slot. */
export { DISPATCH_SEAM, NoDispatchSeamError, dispatchThroughSeam } from "../types/dispatch";
export type { DispatchSeam } from "../types/dispatch";

// FIX-2077; FIX-2145.
/** The request-end seam and the request's spend ledger. */
export {
  REQUEST_END_SEAM,
  REQUEST_SPEND_SEAM,
  SESSION_REQUEST_END_HOOK,
  addRequestSpendSource,
  onRequestEnded,
  readRequestSpend,
  readRequestTotalSpend,
  requestSpendByAccount,
  requestSpendSources,
} from "../types/request-end";
export type {
  BackgroundFailure,
  RequestAccountSpend,
  RequestEndHook,
  RequestEndHookOptions,
  RequestEndSeam,
  RequestEndStatus,
  RequestEndVerdict,
  RequestEnding,
  RequestSpend,
  RequestSpendSeam,
  RequestSpendAccountSource,
  RequestSpendSource,
  SessionRequestEndHook,
} from "../types/request-end";

// FIX-3430.
/** The last four characters of a key, the only part of one ever kept. */
export { keyEnding } from "../models/model-account";

// FIX-2129.
/** How the running request resumed: read where a resumed request is admitted. */
export { REQUEST_RESUME_SEAM, requestResumeOf } from "../types/request-resume";
export type { RequestResume } from "../types/request-resume";

/** The board-notice seam: a task board's change reaches the change bus. */
export { BOARD_NOTICE_SEAM, BOARD_READ_SEAM, publishBoardChange, publishBoardInsert, recordBoardRead } from "../types/board-notice";
export type { BoardChange, BoardInsert, BoardNoticeSeam, BoardRead, BoardReadSeam } from "../types/board-notice";

/** The request's side-chain pool: detached work a request drains before it ends. */
export type {
  RequestSideChainPool,
  RequestSideChainPoolDrainAllOptions,
  RequestSideChainPoolDrainOptions,
  RequestSideChainPoolDrainToQuiescenceOptions,
  RequestSideChainPoolResult,
  RequestSideChainTaskMeta,
} from "../execution/request-side-chain-pool";

// FIX-811.
/**
 * The resume read model: the server builds a `ReplayLog` from a
 * request's persisted items at re-entry and assigns it to `ctx._replayLog`.
 */
export { buildReplayLog } from "../blocks/internal/replay-log";
export type { ReplayLog } from "../blocks/internal/replay-log";

/**
 * The SDK version gate every harness package calls: its range match, the
 * installed-version reader, the readiness half, and the one error class.
 */
export {
  HarnessSdkVersionMismatchError,
  assertTestedSdkVersion,
  readInstalledSdkVersion,
  satisfiesSdkRange,
  sdkVersionReadiness,
} from "../helpers/harness-sdk-version";
export type { InstalledSdkVersion, InstalledSdkVersionReader, TestedSdk } from "../helpers/harness-sdk-version";

/** Scope schema collection shared by flow definitions and stand-alone block tests. */
export { mergeFlowScopeStateSchemas } from "../flow/scope-state-schemas";
export { walkBlockGraph } from "../helpers/block-graph";

/** Runtime helpers the engine shares with core. */
export { resolveActiveStatusMessage } from "../blocks/internal/resolve-active-status-message";
export { resolveAllowedActions } from "../errors/resolve-allowed-actions";
export { cacheTokensOf } from "../helpers/cache-tokens";
export { runRecordingModelResult } from "../blocks/internal/record-model-result";
/** The in-memory tool-result cache store a task board binds for its run. */
export { createInMemoryToolCacheStore } from "../blocks/tool-cache";
export { firedRecordKey, isFiveFieldCron, latestScheduledTime, nextScheduledTime } from "../types/schedules";
/** The one place a flow's entry is looked up by its coordinate, for the engine's routes and dispatch. */
export { resolveEntry, type EntryCoordinate, type EntryMaps } from "../flow";

/** Whether a module-level key is seen for the first time in this process. */
export { firstInProcess } from "../helpers/once-per-process";

/** A once-per-process warning that, unlike `warnOnceDev`, still prints in production. */
export { warnOnce } from "../helpers/deprecation";

/**
 * The internal item surface: the `ref` block value, the runtime item union
 * and their resolvers.
 */
export * from "../items/internal";

/**
 * Runtime helpers our packages share and no app imports: the block-instance-id
 * builders the engine stamps traces with, the reactive-binding normalizer, the
 * slash-command grammar, the evaluator check, the binding cache, error and
 * abort readers, and the trace-observability switch.
 */
export {
  ROOT_BLOCK_PATH,
  blockPathObserver,
  buildBlockInstanceId,
  logicalBlockIdOf,
} from "../blocks/internal/block-instance-id";
// FIX-742.
/** Block-level rescue, for the engine's top-level `executeBlock` on a bare action-root block. */
export { runRescue } from "../blocks/sequencer";
/** Hooks: the engine's list runner dispatches a lifecycle point's fills as children, and reads a flow's resolved fills. */
export { executeBlock as executeChildBlock, joinSideChainPool, sideChainTaskCtx } from "../blocks/sequencer";
export { hookIdentityOf, type HookFills } from "../hooks/resolve";
/** The message a hook block's failed fill writes on the request's logger. */
export { HOOK_FILL_FAILED } from "../blocks/hook-block";
/** A hook block a collection carries, raised by the package that defines the collection. */
export { raiseCarriedHook } from "../blocks/hook-block";
export type { HookDeclaration } from "../hooks/define-hook";
export { normalizeReactiveBinding } from "../types/resource-change";
export type { ReactiveBindingKind } from "../types/resource-change";
export { SLASH_COMMAND_PATTERN } from "../helpers/slash-command";
export { assertEvaluatorBlock } from "../blocks/evaluator";
export { createBindingCache } from "../bindings";
export { errorDetailsWithCause } from "../errors";
export { serializeError } from "../errors/serialize-error";
export { isTraceObservabilityEnabled } from "../helpers/trace-observability";
// FIX-2894: a delegate's task input, as `listDelegates` shows it to a model.
export { inlinedJsonSchema } from "../helpers/inlined-json-schema";
/** Hold every generator to one model, for `fsdev --model` and the benchmark. */
export { forceModelResolver } from "../models/force-model-resolver";

/**
 * The change-notice and push-delivery wire the engine and the node host serve,
 * and the manifest-domain guard workforce reads, from `@flow-state-dev/contracts`.
 */
export { PUSH_CLOSE_CODES, PUSH_MINT_MAX_TOPICS, isManifestDomain, wireTopicKey } from "@flow-state-dev/contracts";
// FIX-2625: the one cap and union rule for a notice's ids, shared by the engine's fold and the client's merge.
export { NOTICE_MAX_IDS, noticeIdsOf, noticePartitionOf, unionNoticeIds } from "@flow-state-dev/contracts/types/push-delivery";
export type { ChangeKind, PushCapability, PushMintAnswer, PushServerFrame, TopicScope } from "@flow-state-dev/contracts";

/**
 * Merge two flat resource maps by the flow-build rule: the same accessor with
 * the same `defineResource()` reference dedupes; the same accessor with a
 * different one throws. For a package that assembles a flow's `resources` from
 * more than one source before `defineFlow` sees them.
 */
export { mergeDeclaredResources } from "../blocks/internal/build-block";
/** A kit's hook fills: the session-config slot they ride into a flow, and a hooks slot's key codec. */
export { SESSION_HOOK_FILLS } from "../hooks/kit-fills";
export type { SessionHookFills } from "../hooks/kit-fills";
export { parseHookSlotKey } from "../kit/define-kit";
export {
  REQUEST_STARTED,
  REQUEST_FINISHED,
  ACTION_ERRORED,
  BLOCK_COMPLETED,
  BLOCK_ERRORED
} from "../hooks/lifecycle";

/**
 * Split a `uses` list so each preset of a fill-carrying mixin lands on
 * one block: its hooks presets on the block that declares the point, its
 * generator surface on the generator.
 */
export { splitHookMixins } from "../mixin/split";
/**
 * The two answer points, for the packages that declare or fill them (Workforce
 * declares them on `agent-run`, memory's `capture` preset fills
 * `answerCompleted`). An app's own sequencer declares one from
 * `@flow-state-dev/core/hooks`.
 */
export { answerStarted, answerCompleted } from "../hooks/points";
/** Whether a mixin preset carries fills: `hooks` set, with at least one point. */
export { presetFills } from "../mixin/merge";
export type { SplitHookMixins } from "../mixin/split";

// FIX-2174.
/**
 * The one recognizer of a provider's context-overflow message: the generator
 * raises `ContextLengthError` from it at the model call, and the engine's
 * provider-error classifier reports the same class through the same function.
 * The pattern is exported for the goal check that grades a real overflow.
 */
export { CONTEXT_LENGTH_PATTERN, contextLengthErrorFrom } from "../errors/context-length-error";

// FIX-861.
/**
 * The one recognizer of a model call that passed a limit on it (`timeout` on a
 * generator): the AI SDK adapter names the limit from it, the fallback list
 * moves past a model that sent nothing with it, and the engine's
 * provider-error classifier gives the turn `timeout_error` through it.
 */
export { describeModelStall, modelStallOf } from "../errors/model-stall";
export type { ModelStall, ModelStallLimit } from "../errors/model-stall";
/**
 * A cut-off answer (a streamed call that finished `interrupted`): the AI SDK
 * adapter raises it, and the engine's provider-error classifier gives the turn
 * `provider_unavailable_error` through it.
 */
export { cutOffAnswerError, isCutOffAnswer } from "../errors/cut-off-answer";

// FIX-3453.
/**
 * What a coding agent's own tool brought from outside: which tools count, the
 * line beside it, and the line at the start of a task about what nothing
 * checks. For the Claude Code, Codex and Cursor packages and the harness manager.
 */
export { ALL_OWN_READS, outsideSourceOf, uncheckedReadsLine, warnBesideTool } from "../utility/outside-tool-text";

/** What a failed model call says is out: the account, the model on it, or the model for the moment. */
export { moveOnFor } from "../models/move-on";
