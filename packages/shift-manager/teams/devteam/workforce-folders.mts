/**
 * The folders a Lab hands `createFlowState` to read its workforce tree: the
 * tree's parent, as the app's own folder scope, trusted in the Lab's code.
 */
import { basename, dirname } from "node:path";
import type { FolderSources } from "@flow-state-dev/engine/folder";

/** The folders for `tree`, a folder named `workforce`. */
export function workforceFolders(tree: string): FolderSources {
  if (basename(tree) !== "workforce") throw new Error(`workforceFolders: "${tree}" is not a folder named workforce`);
  const app = dirname(tree);
  return { scopes: [{ path: app, scope: "folder" }], trusted: (root) => root === app };
}
