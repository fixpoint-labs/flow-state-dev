// FIX-3176 (epic FIX-3165).
/**
 * The `.flow-state/` folder's names, spelled once.
 *
 * An app reads its settings, keys and data from a `.flow-state/` folder in its
 * working root, and the person's own from `~/.flow-state/`. Every package that
 * needs one of these names imports it from here; `@flow-state-dev/app/host`'s
 * `resolveScopes` and `dataDir` are the only other places that join them.
 *
 * Writes nothing: {@link flowStateDataPath} names a path, and
 * {@link oldLayoutProblem} only looks. `dataDir` in `@flow-state-dev/app/host`
 * is the half that creates the folder.
 */
import { existsSync, readdirSync, statSync } from "node:fs";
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
/** The folder under `data/` where a run's own files sit in its checkout (`harness-manager`): what the host reads from it, and what a sweep of finished worktrees lets go with one. */
export const HARNESS_MANAGER_DIR = "harness-manager";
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

/**
 * The paths, relative to a root, that `.flow-state/` replaced for every app:
 * refused by name where a host starts, never read, written or migrated. An app
 * that had a layout of its own adds its paths (`createAppCli`'s `oldLayout`).
 */
export const OLD_LAYOUT: readonly string[] = [".fsdev"];

/**
 * Why `root` (a working root, or a coding run's checkout) can't be started on:
 * it holds a path of {@link OLD_LAYOUT} or of `extra`, each one found named.
 * `undefined` when it holds none. Nothing reads the old paths, so the operator
 * moves what they keep and deletes them.
 *
 * A path is `/`-separated; a segment of `*` matches any one entry, so
 * `["kits", "*", "kit.json"].join("/")` refuses a `kits/` folder only when
 * a folder in it holds a `kit.json`.
 */
export function oldLayoutProblem(root: string, extra: readonly string[] = []): string | undefined {
  const found = [...OLD_LAYOUT, ...extra].flatMap((path) => existingPaths(root, path.split("/")));
  if (found.length === 0) return undefined;
  return (
    `${found.join(", ")} ${found.length === 1 ? "is" : "are"} the old layout, which nothing reads any more. ` +
    `Move what you keep into ${join(root, FLOW_STATE_DIR)} and delete ${found.length === 1 ? "it" : "them"}.`
  );
}

/**
 * The data root of an app whose host names none: `<cwd>/.flow-state/data/app/`.
 * The one fallback the engine and a block with no `ctx.dataRoot` share.
 *
 * @throws Error when `cwd` holds the old layout (see {@link oldLayoutProblem}).
 */
export function defaultDataRoot(cwd: string): string {
  const oldLayout = oldLayoutProblem(cwd);
  if (oldLayout !== undefined) throw new Error(oldLayout);
  return flowStateDataPath(cwd, "app");
}

/** The paths under `dir` that `segments` names, a `*` segment matching any one entry. */
function existingPaths(dir: string, segments: readonly string[]): string[] {
  const [first, ...rest] = segments;
  if (first === undefined) return existsSync(dir) ? [dir] : [];
  const names = first === "*" ? (isDirectory(dir) ? readdirSync(dir) : []) : [first];
  return names.flatMap((name) => existingPaths(join(dir, name), rest));
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

// FIX-3171: the plugin layout the shared walk expands and leaves to the host.
/** The folder of plugins in a scope's `.flow-state/`, one folder per plugin. */
export const PLUGINS_DIR = "plugins";
/** A plugin's manifest, at its root: read by the host, never filled into a slot. */
export const PLUGIN_MANIFEST = "package.json";
/** A plugin's bundled kit, at its root: loaded by the host, never filled into a slot. */
export const PLUGIN_KIT_DIR = "kit";
/** The most a plugin's files may total: `add` refuses a larger tree, and the walk's gate reads no further. */
export const PLUGIN_MAX_BYTES = 20 * 1024 * 1024;
/** A plugin's lockfile, at its root: what its libraries install from. Read by the host, never filled into a slot. */
export const PLUGIN_LOCKFILE = "package-lock.json";
/** A plugin's installed libraries, at its root: what `npm ci` wrote. Loaded by the host, never filled into a slot. */
export const PLUGIN_LIBRARIES_DIR = "node_modules";
/**
 * The most a plugin's installed tree may total, its libraries (`node_modules`) included: `add`
 * refuses a larger install, and the walk's gate reads no further.
 */
export const PLUGIN_INSTALLED_MAX_BYTES = 256 * 1024 * 1024;
