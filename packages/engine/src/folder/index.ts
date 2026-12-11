/**
 * `@flow-state-dev/engine/folder`: the walk primitives every reader of a
 * kit's folder shares (`./walk`), and the hash a plugin is enabled by
 * (`./tree`), which `add` records. The claim pass that makes every entry used
 * or refused (`./claim`) and the shared walk that fills slots from files
 * (`./fill`) are the engine's own: a kit's reader meets them only as the
 * `KitFolder` its `directory.read` is handed, or the one file a slot's
 * `read` is handed.
 *
 * Node-only (`node:fs`). Import it from a kit's server entry, the module that
 * names its folder reader, never from code a browser bundle reaches.
 */
export {
  IGNORED_ENTRIES,
  classify,
  openRoot,
  openStructuralDirectory,
  refusedSymlink,
  unreadable,
  type Entry,
  type EntryKind,
  type OpenedDirectory,
  type PathReport,
} from "./walk";
export { treeHash } from "./tree";
export type { FolderScope, FolderSources, InstallReport, PluginAnswer, PluginRoot } from "./fill";
