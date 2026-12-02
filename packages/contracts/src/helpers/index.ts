/**
 * Pure, dependency-free helper utilities shared across the framework spine.
 * These live in `@flow-state-dev/contracts` so browser packages and the
 * authoring ecosystem can value-import them without a duplicate copy or the
 * heavy `core` runtime. `@flow-state-dev/core/helpers` re-exports them.
 */
export { cloneValue } from "./clone";
export { deepEqual, looseDeepEqual } from "./deep-equal";
export { camelToKebab, normalizeTagName } from "./string-case";
export { mapLimit } from "./concurrency";
export { toError } from "./to-error";
export { errorText } from "./error-text";
export { isWindowsReservedName } from "./windows-reserved-name";
export { extractBareTopic, getPatternPrefix } from "./pattern-prefix";
export { isJsonMediaType } from "./json-media-type";
export { ONE_OFF_SESSION_PREFIX, isOneOffSessionId, oneOffSessionId } from "./one-off-session";
export {
  COLLECTION_MANIFEST_PAGE,
  COLLECTION_RESYNC_READS,
  compareNewest,
  isAfterNewest,
  sentAtOf,
  type NewestPlace
} from "./collection-list";
export {
  assertSetExpectedVersion,
  assertDeleteExpectedVersion,
  resourceStateConflict,
  type ExpectedVersion,
  type VersionedRow,
  type VersionConflict
} from "./write-version";
