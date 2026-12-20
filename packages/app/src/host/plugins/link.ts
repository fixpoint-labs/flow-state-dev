// FIX-3337 D3: developer mode, a plugin loaded from its own source folder on this machine.
/**
 * `link`: a plugin's source folder on this machine (one its author works in, or a Plugin Builder
 * draft), enabled where it is, in developer mode, by the hash of exactly the tree the person allowed.
 *
 * FSD runs nothing in the folder: the author's own `npm install` (scripts, native modules, dev
 * libraries) and `npm test` work there as in any npm project, and its `node_modules` and `.git` are
 * the author's, past the hash (`DEVELOPER_SKIP`). Everything else is the plugin, held to that hash
 * at each start like any plugin: an edit drops it until it is linked again. Its kit is the bundle
 * its author built there (`pack` builds it). It is trusted as its owner's: a folder this user
 * doesn't own is refused. It is never shared or exported as it is; `pack` builds the copy that
 * ships. A developer plugin can be a folder dependency of another, which matches it by name.
 */
import { lstat, realpath } from "node:fs/promises";
import { join } from "node:path";
import { PLUGIN_KIT_DIR, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { DEVELOPER_SKIP, hashFiles, listFiles, openRoot } from "@flow-state-dev/engine/folder";
import { resolveScopes } from "../../scopes";
import { enablePlugins, resolveTrust } from "../../trust";
import { PLUGIN_BUNDLE, readPluginManifest } from "./manifest";

/** What `link` shows before it enables anything. */
export interface LinkShown {
  readonly name: string;
  readonly version: string;
  /** The source folder, by its real path: where the plugin loads from. */
  readonly folder: string;
  /** Every file the hash is of: the folder past its `node_modules` and `.git`. */
  readonly files: readonly string[];
  readonly hash: string;
}

/** Where `link` writes, and who allows it: as `addPlugin`'s options. */
export interface LinkPluginOptions {
  readonly workingRoot: string;
  readonly scope?: "folder" | "user";
  readonly principals: "single" | "multi";
  /** Shown the folder, its files and its hash; `true` enables it there. */
  readonly allow: (shown: LinkShown) => boolean | Promise<boolean>;
}

/**
 * Link the plugin source folder at `dir` in developer mode, once `allow` says yes to the tree it shows.
 *
 * @throws Error when the user scope is asked for on a server for many people, the folder is a
 *   link, not this user's, holds a link, its `package.json` doesn't read, its `kit/` has no
 *   bundle, or a plugin by its name is installed in that scope's `plugins/`.
 */
export async function linkPlugin(dir: string, options: LinkPluginOptions): Promise<{ linked: false } | { linked: true; name: string; hash: string; folder: string }> {
  const scope = options.scope ?? "folder";
  if (scope === "user" && options.principals === "multi") {
    throw new Error("Linking to your own folder is not yet on shared servers: this server reads no person's own folder. Link it in the folder everyone shares, with --scope folder.");
  }
  if ((await lstat(dir)).isSymbolicLink()) throw new Error(`${dir} is a link: link the plugin's own folder, which is never reached through one.`);
  const folder = await realpath(dir);
  const owner = (await lstat(folder)).uid;
  if (process.getuid !== undefined && owner !== process.getuid()) {
    throw new Error(`${folder} isn't yours (its owner is user ${owner}): a plugin in developer mode is trusted as its folder's owner's, so only your own folder is linked. Add a pack of it instead.`);
  }
  await openRoot(folder, "plugin folder");
  const { files, refused } = await listFiles(folder, DEVELOPER_SKIP, { droppings: true });
  if (refused.length > 0) throw new Error(`${refused.map((entry) => entry.error.message).join("; ")} (${folder})`);
  const manifest = readPluginManifest(folder);
  if (files.some((file) => file.startsWith(`${PLUGIN_KIT_DIR}/`)) && !files.includes(PLUGIN_BUNDLE)) {
    throw new Error(`${folder} has a kit/ with no ${PLUGIN_BUNDLE}. link never builds a plugin: build its bundle with pack, then link it.`);
  }
  const scopePath = resolveScopes({ workingRoot: options.workingRoot }).find((entry) => entry.scope === scope)!.path;
  const installed = join(scopePath, PLUGINS_DIR, manifest.name);
  if ((await lstat(installed).catch(() => undefined)) !== undefined) {
    throw new Error(`plugin "${manifest.name}" is installed at ${installed}: a plugin loads from one folder. Remove it there, then link its source folder.`);
  }
  const { hash } = await hashFiles(folder, files);
  if (!(await options.allow({ name: manifest.name, version: manifest.version, folder, files, hash }))) return { linked: false };
  const trust = await resolveTrust(options.workingRoot, []);
  await enablePlugins({ workingRoot: options.workingRoot, trust }, [{ scope, name: manifest.name, hash, developer: folder }]);
  return { linked: true, name: manifest.name, hash, folder };
}
