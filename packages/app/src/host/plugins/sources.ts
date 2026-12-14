// FIX-3214: one builder, so the Settings list and the start ask the gate the same question.
/**
 * The folder sources an app's start walks for its slots and plugins: the
 * read's scopes, the folder scope trusted only when the folder is, the
 * scopes' enable records, and the host's manifest check.
 */
import type { FolderSources } from "@flow-state-dev/engine/folder";
import { resolveScopes } from "../../scopes";
import { readEnables } from "../../trust";
import type { ReadFrom } from "../../where";
import { checkPlugin } from "./manifest";

/** The sources a start over `from` walks; the Settings plugin list asks the gate with the same ones. */
export function startSources(from: ReadFrom): FolderSources {
  const scopes = resolveScopes(from);
  const folder = scopes.find((scope) => scope.scope === "folder")!.path;
  return { scopes, trusted: (path) => path === folder && from.trust.trusted, enables: readEnables, plugin: checkPlugin };
}
