// FIX-3176 (epic FIX-3165).
/**
 * The `.flow-state/` folder's names, spelled once.
 *
 * An app reads its settings, keys and data from a `.flow-state/` folder in its
 * working root, and the person's own from `~/.flow-state/`. Every package that
 * needs one of these names imports it from here; `@flow-state-dev/app/host`'s
 * `resolveScopes` and `dataDir` are the only other places that join them.
 *
 * Pure: {@link flowStateDataPath} names a path and writes nothing. `dataDir`
 * in `@flow-state-dev/app/host` is the half that creates it.
 */
import { join } from "node:path";
import { segmentNameProblem } from "./helpers/segment-name";

/** The folder's own name, in a working root and in the user's home. */
export const FLOW_STATE_DIR = ".flow-state";
/** The settings file, committed: each kit's `config` under the kit's name. */
export const SETTINGS_FILE = "settings.json";
/** The keys file, never committed. */
export const ENV_FILE = ".env";
/** The folder each app keeps its data under, one folder per app; never committed. */
export const DATA_DIR = "data";
/** The host OS user's record of trusted folders and enabled plugins, in `~/.flow-state/` only. */
export const TRUST_FILE = "trust.json";

/**
 * `<root>/.flow-state/data/<app>`: one app's data root. A root only: the
 * per-principal paths under it are the workspace encoders' (epic ER-9).
 *
 * @throws Error when `app` is not a legal segment name (lowercase letters,
 *   digits and single hyphens), so no app name can point outside `data/`.
 */
export function flowStateDataPath(root: string, app: string): string {
  const problem = segmentNameProblem(app);
  if (problem !== undefined) {
    throw new Error(`"${app}" can't name an app's data folder (${problem}): use lowercase letters, digits and single hyphens.`);
  }
  return join(root, FLOW_STATE_DIR, DATA_DIR, app);
}

// FIX-3171: the plugin layout the shared walk expands and leaves to the host.
/** The folder of plugins in a scope's `.flow-state/`, one folder per plugin. */
export const PLUGINS_DIR = "plugins";
/** A plugin's manifest, at its root: read by the host, never filled into a slot. */
export const PLUGIN_MANIFEST = "plugin.json";
/** A plugin's bundled kit, at its root: loaded by the host, never filled into a slot. */
export const PLUGIN_KIT_DIR = "kit";
