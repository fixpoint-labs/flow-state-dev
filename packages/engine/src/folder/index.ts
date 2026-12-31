/**
 * `@flow-state-dev/engine/folder`: the walk primitives every reader of a
 * kit's folder shares (`./walk`), and the hash a plugin is enabled by
 * (`./tree`), which `add` records, over the one listing `pack` and `add`
 * enumerate with. The gate's verdict on plugins (`passedPlugins`) is what a
 * host imports a plugin's bundled code by. `fillSlotsFromFiles` runs the
 * shared walk that fills slots from files (`./fill`) with no runtime, for a
 * host or kit that reads its files before anything starts; a kit's reader
 * meets the walk only as the one file a slot's `read` is handed.
 *
 * Node-only (`node:fs`). Import it from a kit's server entry, the module that
 * names its folder reader, never from code a browser bundle reaches.
 */
export {
  IGNORED_ENTRIES,
  classify,
  ignoredName,
  openRoot,
  openStructuralDirectory,
  refusedSymlink,
  unreadable,
  type Entry,
  type EntryKind,
  type OpenedDirectory,
  type PathReport,
} from "./walk";
export { DEVELOPER_SKIP, PluginRefused, developerFolderProblem, hashFiles, listFiles, readPluginTree, readTree, treeHash, workingRootRefusal, type ListedTree, type PluginTree, type ReadTree, type TreeCap } from "./tree";
export { fileLabel, fillSlotsFromFiles, passedPlugins } from "./fill";
export type { FolderScope, FolderSources, InstallReport, PluginAnswer, PluginRoot } from "./fill";
