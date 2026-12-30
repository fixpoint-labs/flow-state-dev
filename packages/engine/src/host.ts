/**
 * `@flow-state-dev/engine/host`: what a host, transport or store adapter author
 * needs — the inbound transport contract and host, the stream bridge and flow
 * runner, the store contracts, the lease and concurrency planners, the
 * crash-safe file write a file-backed store uses, and the types the root's
 * functions take and return. Public and semver-covered.
 * App code imports from `@flow-state-dev/engine`.
 */
export { atomicWriteFile, type AtomicWriteFileOptions } from "./utils/atomic-write";
export { createKeyedAsyncGate, type GateLease, type KeyedAsyncGate } from "./utils/keyed-async-gate";
export {
  ensureSessionRecord,
  ReadonlySessionStateError,
  refuseReadonlyStateChange,
  refuseServerOwnedState,
  SessionCreateRefusedError,
  type SessionCreateRequest,
  type SessionRecordSeed
} from "./context/session-birth";
export { type Principal } from "./context/principal";
export {
  type CreateExecutionContextOptions,
  type ExecutionContext,
  type RequestRuntime
} from "./context/types";
export {
  type ActiveRequestEntry,
  type ActiveRequestRegistry,
  type CheckpointStore,
  type ConditionalRequestFields,
  type ConditionalStatusTransition,
  type ConditionalWriteResult,
  type ContentScopeType,
  type ContentStore,
  type LeaseStore,
  type OrgListOptions,
  type OrgRecord,
  type OrgStore,
  type RequestActionResult,
  type RequestListOptions,
  type RequestRecord,
  type RequestStore,
  resolveSharedUserCellKey,
  type ResourceIndexBuildEntry,
  type ResourceIndexPage,
  type ResourceIndexBuildStatus,
  type ResourceIndexEntry,
  type ResourceStateIndexes,
  type ResourceStateRow,
  type ResourceStateSetOptions,
  type ResourceStateStore,
  type AcrossSessionsOwner,
  type AcrossSessionsQuery,
  type AcrossSessionsStoredRow,
  type SessionListOptions,
  type SessionParentage,
  type SessionRecord,
  type SessionStore,
  type SetResult,
  type StorageScopeType,
  type StorageSize,
  type SubscribeToEventsOptions,
  type SuspensionStore,
  type TraceEvent,
  type TraceStore,
  type UserListOptions,
  type UserRecord,
  type UserStore,
  type VersionedResourceState,
  type WakeInput,
  type WakeKey,
  type WakeRecord,
  type WakeStore,
  withStoredAbortRequested
} from "./stores";
/** The registry factories and per-store constructors behind `inMemoryStores` and `filesystemStores`. */
export {
  createFilesystemContentStore,
  createFilesystemOrgStore,
  createFilesystemRequestStore,
  createFilesystemResourceStateStore,
  createFilesystemSessionStore,
  createFilesystemStores,
  createFilesystemTraceStore,
  createFilesystemUserStore,
  createFilesystemWakeStore,
  createInMemoryContentStore,
  createInMemoryLeaseStore,
  createInMemoryOrgStore,
  createInMemoryRequestStore,
  createInMemoryResourceStateStore,
  createInMemorySessionStore,
  createInMemoryStores,
  createInMemorySuspensionStore,
  createInMemoryTraceStore,
  createInMemoryUserStore,
  createInMemoryWakeStore
} from "./stores";
export { createInMemoryBus } from "./bus/in-memory-bus";
export { resourceContentOf } from "./resources/resource-content";
export { installBuiltIns } from "./resources/default-write-flow";
export { withChangeBus } from "./bus/publish-writes";
// FIX-2695: a host that writes a scope's state outside a run (fsdev run's --seed-session) publishes it as a run would.
export { publishScopeChange, type ScopeChange } from "./bus/scope-changes";
export {
  enablePushDelivery,
  type EnablePushDeliveryOptions,
  type PushDelivery
} from "./push/push-delivery";
export { type PushSocket, type PushSocketIO } from "./push/socket-session";
export {
  type BusTopic,
  type ChangeBus,
  type ChangeListener,
  type ChangeNotice
} from "./bus/types";
export { isFlowState } from "./flowstate/createFlowState";
export {
  type CreateFlowStateOptions,
  type DevToolConnectionConfig,
  type FlowStateModelsConfig,
  type FlowStateRuntime,
  type FlowStateVoiceConfig,
  type JobQueueAdapter,
  type ProcessingHandle,
  type JobQueueMode,
  type SchedulerAdapter,
  type ScheduleTicker,
  type ScheduleTickReport
} from "./flowstate/types";
export {
  createResponseEmitter,
  type CreateResponseEmitterOptions,
  type LiveRequestStream,
  type RequestStreamEventWithId,
  ResponseEmitter
} from "./streaming";
export {
  abortRequest,
  type ContinueRequestOptions,
  type ContinueRequestResult,
  type ExecuteBlockResult,
  type ExecutionResult,
  type RunActionOptions,
  type RuntimeLogger,
  type RuntimeLoggerLevel,
  settleUnstartedRequest,
  type UnstartedRequestEnding
} from "./execution";
export {
  type FlowRegistry,
  type SharedSchemasDescription,
  type SharedScopeDescription
} from "./registry";
export {
  type CreateFlowApiRouterOptions,
  dispatchDedicatedRoute,
  type FlowApiRouter,
  type InProcessFetch,
  type InProcessFetchOptions,
  type ParsedFlowRoute,
  parseFlowRoute
} from "./routes";
export {
  type ConcurrencyLeaseBackend,
  ConcurrencyLeaseLostError,
  ConcurrencyQueueTimeoutError,
  ConcurrencyRejectedError,
  type CreateBearerSecretPrincipalResolverOptions,
  type CreateHmacVerifierOptions,
  type CreateHs256JwtVerifierOptions,
  createInboundTransportHost,
  type CreateInboundTransportHostOptions,
  type CreateWebhookTransportAdapterOptions,
  type CreateWebhookVerifierOptions,
  type DeferWaitStep,
  type DispatchEnvelope,
  type FlowRunner,
  guardSecretRoute,
  type HmacAlgorithm,
  type HmacEncoding,
  type HmacSignatureParser,
  type HmacVerifier,
  holdLeasePlace,
  type Hs256JwtVerifier,
  type InboundDispatchHandle,
  type InboundRequestEnvelope,
  type InboundTransportAdapter,
  type InboundTransportHost,
  type InProcessPrincipal,
  type InProcessPrincipalQuestion,
  isDefaultBodyUserIdPrincipalResolver,
  type JwtPayload,
  type LeasePlace,
  type LeasePlaceHold,
  type LeaseTakeInput,
  type LeaseTakeResult,
  type LeaseTurn,
  OrgRequiredError,
  type ParsedHmacSignature,
  planDeferWait,
  planQueueWait,
  type PrincipalResolver,
  type QueueWaitStep,
  resolveInProcessPrincipal,
  type RunnerHandle,
  type SecretRouteGuard,
  SessionRequiredError,
  type SlackWebhookVerifierOptions,
  type StreamBridge,
  type StreamBridgeEvent,
  type StreamPublisher,
  type StreamSubscriber,
  type TransportBindings,
  type TransportRoute,
  type WebhookProviderDefinition,
  type WebhookVerifier
} from "./transports";
export { type RuntimeConfig } from "./runtime-config";
export { type ErrorCaptureHandler } from "./errors/error-capture";
export {
  STORE_SUBSCRIPTION_ERROR_CODES,
  StoreSubscriptionError,
  type StoreSubscriptionErrorCode
} from "./errors/store-subscription-error";
export {
  endsRequestStream,
  isBatchStillAuthorized,
  isTerminalRequestStatus,
  pollEvents,
  type ReadEventsFn,
  synthesizeRequestInterrupted
} from "./stores/subscribe-helpers";
export {
  OrgBindingMismatchError,
  RequestOwnerMismatchError,
  UserBindingMismatchError
} from "./context/binding-errors";
export { type OwnedRecord, ownsRecord } from "./context/record-owner";
export { type InstancePinCaller, pinRejectsCaller } from "./context/instance-pin";
export { isOrgAttributed, UnattributedOrgError } from "./context/org-attribution";
export { LEGACY_SESSIONLESS_REQUEST, LegacySessionlessRequestError } from "./context/record-session";
export {
  type DurabilityProvider,
  type Lease,
  type LeaseOptions
} from "./durability/types";
export { type DurabilityRetentionConfig } from "./durability/durability-sweeper";
export {
  type BlobClaimResult,
  type BlobPut,
  type BlobRecord,
  type BlobStore,
  type BlobUploader
} from "./blobs/types";
export { decideClaim, isSweepable } from "./blobs/shared";
export { createLocalBlobStore } from "./blobs/local-blob-store";
export { declareEphemeralDisk } from "./blobs/host-disk";

export { networkAuthenticationError, createNetworkAuthGuard } from "./routes/network-auth";
