/**
 * The names `fsdev gen`'s walks share with the workforce readers: internal to
 * the package. `./loader` publishes the roster assembly alone.
 */

// The walk primitives under `walkTeams` (`classify`, `openRoot`,
// `IGNORED_ENTRIES`, ...) are the engine's: `@flow-state-dev/engine/folder`.
export { walkTeams } from "./structural-directory";

export { validateSegment, type SegmentLabel } from "./segments";

export {
  DOCUMENT_EXTENSION,
  PACKAGES_FOLDER,
  REFERENCES_FOLDER,
  RESOURCES_FOLDER,
  WORKERS_LEVEL,
  siblingFolderPath,
} from "./resource-convention";
