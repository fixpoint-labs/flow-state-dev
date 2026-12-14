/**
 * A workforce folder read the way an app reads it, with nothing hired: the
 * kit's file slots on the engine's shared walk, then the roster.
 */
import { basename, dirname } from "node:path";
import type { FolderScope } from "@flow-state-dev/engine/folder";
import { readWorkforceRoster } from "../src/loader";

/** Read `root`, a folder named `workforce`, with its parent as the app's own folder scope. */
export function readTree(root: string): ReturnType<typeof readWorkforceRoster> {
  if (basename(root) !== "workforce") throw new Error(`readTree: "${root}" is not a folder named workforce`);
  return readScopes([{ path: dirname(root), scope: "folder" }]);
}

/** Read every scope, lowest first; every folder scope is trusted. */
export function readScopes(scopes: FolderScope[]): ReturnType<typeof readWorkforceRoster> {
  return readWorkforceRoster({ scopes, trusted: (path) => scopes.some((scope) => scope.path === path) });
}
