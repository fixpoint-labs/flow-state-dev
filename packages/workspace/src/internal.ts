/**
 * `@flow-state-dev/workspace/internal` — what only FSD's own packages read.
 *
 * Not for apps. Published, so a sibling package's installed tarball resolves
 * it, but outside semver: a name here can change between minors, and the
 * packages that read it (tools) move with it under exact pins. A name an app,
 * example, lab or docs page imports belongs on the root instead; the export
 * check's import census holds that line.
 *
 * @internal
 */

// The group probe local bash uses to forget emptied groups.
export { signalProcessGroup } from "./process-group";
