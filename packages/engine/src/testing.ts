/**
 * Testing entry point for `@flow-state-dev/engine`. Imported as
 * `@flow-state-dev/engine/testing`. Hosts conformance harnesses, fixture
 * builders, and race-staging helpers for store-interface and route tests.
 */
export {
  createTraceStoreConformanceTests,
  makeTraceEvent,
  type CreateTraceStoreConformanceTestsOptions,
  type MakeTraceEventOptions
} from "./stores/testing/trace-store-conformance";
export {
  createRequestStoreConformanceTests,
  makeRequestStreamEvent,
  makeRequestCompletedEvent,
  type CreateRequestStoreConformanceTestsOptions
} from "./stores/testing/request-store-conformance";
export {
  createRequestRetentionConformanceTests,
  type CreateRequestRetentionConformanceTestsOptions
} from "./stores/testing/request-retention-conformance";
export {
  createContentStoreConformanceTests,
  createResourceStateStoreConformanceTests,
  type CreateContentStoreConformanceTestsOptions,
  type CreateResourceStateStoreConformanceTestsOptions
} from "./stores/testing/resource-store-conformance";
export {
  createFindByConformanceTests,
  type CreateFindByConformanceTestsOptions
} from "./stores/testing/find-by-conformance";
export {
  createScopeStoreConformanceTests,
  type CreateScopeStoreConformanceTestsOptions,
  type ScopeStoreUnderTest
} from "./stores/testing/scope-store-conformance";
export {
  createLeaseStoreConformanceTests,
  type CreateLeaseStoreConformanceTestsOptions
} from "./stores/testing/lease-store-conformance";
export {
  createPendingUserSuspensionsConformanceTests,
  type CreatePendingUserSuspensionsConformanceTestsOptions,
  type PendingUserSuspensionsUnderTest
} from "./stores/testing/pending-user-suspensions-conformance";
export {
  createAcrossSessionsConformanceTests,
  type AcrossSessionsUnderTest,
  type CreateAcrossSessionsConformanceTestsOptions
} from "./stores/testing/across-sessions-conformance";
export {
  createWakeStoreConformanceTests,
  type CreateWakeStoreConformanceTestsOptions
} from "./stores/testing/wake-store-conformance";
export {
  createSessionChangesConformanceTests,
  type CreateSessionChangesConformanceTestsOptions
} from "./stores/testing/session-changes-conformance";
// The session changes read's two ordered reads, as it sends them: what an
// adapter's index tests measure.
export { sessionChangesReads } from "./routes/session-changes-routes";
export {
  gateNextStateRead,
  StateReadGateTimeoutError,
  type StateReadGate
} from "./stores/testing/state-read-gate";
export {
  createParkedGateConformanceTests,
  type CreateParkedGateConformanceTestsOptions
} from "./stores/testing/parked-gate-conformance";
