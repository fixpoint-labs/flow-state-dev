/**
 * Internal utilities barrel for `@flow-state-dev/core`.
 *
 * Existing imports across the package use direct path imports
 * (`../helpers/deep-merge`, etc.) — this barrel is additive for code that
 * wants the broader utility surface in one place. Public API re-exports
 * live in `packages/core/src/index.ts`.
 */

export { cloneValue } from "@flow-state-dev/contracts/helpers/clone";
export { mapLimit } from "@flow-state-dev/contracts/helpers/concurrency";
export { deepEqual, looseDeepEqual } from "@flow-state-dev/contracts/helpers/deep-equal";
export { deepMerge, isUnsafeObjectKey } from "./deep-merge";
export { __resetDeprecationWarningsForTests } from "./deprecation";
export { sanitizeToolName, ensureUniqueAlias, computeToolAliases } from "./tool-name";
export {
  transientSlot,
  isTransientSlot,
  getTransientKeys,
  stripTransientKeys,
} from "./transient-slot";
export { resolveClientProjection, hasClientProjection, validateClientProjection, omitSecretFields, resolveClientData } from "./client-projection";
export {
  introspectStateKeys,
  getZodTypeName,
  isZodSchema,
  isZodObject,
  getZodObjectShape,
  getZodArrayElement,
  getZodUnionOptions,
  getZodRecordValueType,
  getZodTupleItems,
  getZodIntersectionSides,
  getZodInnerType,
  getZodInputInnerType,
  getReadonlyStateKeys,
  compareZodSchemasStructurally,
  containsZodLazy,
  dynamicDefaultFactories,
  getZodDeclaredDefault,
  type ZodDeclaredDefault,
  type ZodSchemaCompareResult,
} from "./zod-introspect";
export {
  mergeScopeStateSchemas,
  isMergeableScopeStateSchema,
  ScopeStateSchemaConflictError,
  type ScopeStateDeclaration,
  type ScopeStateConflictKind,
} from "./scope-state-merge";
export { shortId, tokenize, tokenOverlap, findBestOverlap } from "./text-match";
export {
  withOutcome,
  updateStateWith,
  readCommitted,
  type UpdateOutcome,
  type UpdateStateRunner,
} from "./update-state-with";
export { toError } from "@flow-state-dev/contracts/helpers/to-error";
export { errorText } from "@flow-state-dev/contracts/helpers/error-text";
export { stripAnsi } from "./strip-ansi";
export { isWindowsReservedName } from "@flow-state-dev/contracts/helpers/windows-reserved-name";
export { ONE_OFF_SESSION_PREFIX, isOneOffSessionId, oneOffSessionId } from "@flow-state-dev/contracts/helpers";
export { MAX_SEGMENT_LENGTH, segmentNameProblem, type SegmentNameProblem } from "./segment-name";
export { withDeadline, withTimeout, type WithDeadlineOptions } from "./with-timeout";
export {
  mergeRetryPolicy,
  isRetryableUnderPolicy,
  runWithRetryPolicy,
  type ResolvedRetryPolicy,
} from "./retry-policy";
export { sleep, type SleepOptions } from "./sleep";
// For a page: `../models` holds server code.
export { firstRouteOf, MODEL_LIST, modelKey, NOT_ALLOWED, routesInOrder } from "../models/model-list";
export { keyPrefixSuccessor } from "./key-prefix-successor";
export {
  assertSetExpectedVersion,
  assertDeleteExpectedVersion,
  resourceStateConflict,
  type ExpectedVersion,
  type VersionedRow,
  type VersionConflict,
} from "@flow-state-dev/contracts/helpers/write-version";

export { collectionAt, type MissingCollection } from "./declared-collection";
export { retryOnConflict } from "./cas-retry";
export { isAlreadyExists, isConcurrentModification, isResourceDeleted } from "./store-errors";

// Deterministic JSON (object keys sorted at any depth): what a stable hash of a value is taken
// over. One declaration, exported from the core root as `canonicalizeToolArgs` for the tool cache.
export { canonicalize as canonicalJson } from "../blocks/internal/cache-tool-call";
