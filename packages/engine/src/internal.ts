/**
 * `@flow-state-dev/engine/internal`: seams only FSD's own packages read (the
 * HTTP transport adapter, the schedule tick's resolver, read-only runs, the in-memory lease backend, owner-run
 * routing, and the resource helpers the MCP adapter projects). Published so
 * those packages can import it, but not part of the public API: no semver
 * promise, and no README entry. A name moves to `@flow-state-dev/engine/host`
 * only with a README entry.
 */
export { runView, type RunViewOptions, type ViewAnswer } from "./execution";
export type { RecordedRead } from "./context/view-reads";
export {
  createSchedulerPrincipalResolver,
  ensureCronSecret
} from "./transports/auth/createSchedulerPrincipalResolver";
export { constantTimeStringEqual } from "./transports/auth/constant-time";
export {
  createHttpTransportAdapter,
  type CreateHttpTransportAdapterOptions,
  createInMemoryLeaseBackend,
  HTTP_TRANSPORT_SOURCE
} from "./transports";
export {
  type MalformedOwnerRun,
  type OwnerRun,
  type OwnerRunRefusal,
  type RoutedOwnerRun,
  type RoutedServiceEvent,
  routeServiceEvent
} from "./durability/owner-runs";
export {
  type ExposedResourceEntry,
  findResourceConfig,
  getPersistedData,
  listExposedResources,
  renderContent,
  type ResolvedResourceScope,
  type ResourceFlowLike,
  type ResourceOwnerFlow,
  type ResourcePersistenceContext
} from "./resources/internal";
export {
  AttachmentUnavailableError,
  type ResolvedAttachment,
  resolveAttachment,
  sessionBlobOwner
} from "./blobs/attachments";
// FIX-3178: the app kit's `buildUiFills` merges every slot as `createFlowState({ kits })` will, so the
// fills it builds are exactly the ones the running app holds, two fills under one key refused alike,
// and reads a fill's relative entry against the root `createFlowState({ root })` names, as a kit's folder is.
export { planKits, rootPath, type KitPlan } from "./flowstate/kits";
// FIX-3178: the app kit's fills route resolves its caller through `host.resolvePrincipal`, as the fills view does,
// and answers a refusal (this error) as an unused address; any other error is the host's own.
export { PrincipalResolutionError } from "./transports/errors";
