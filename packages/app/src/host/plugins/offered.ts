// FIX-3551.
/**
 * The plugins a folder offers: the `plugins/` beside an app that runs from its own checkout. What is
 * there ({@link offeredPlugins}), the files of one that ship ({@link copyOffered}), how each installed
 * plugin stands against it ({@link pluginStandings}), and the update step ({@link updatePlugins}).
 *
 * A start calls `updatePlugins` once, before it loads any plugin. An installed copy is replaced there
 * without asking when it came from this folder, nobody changed it, it is on with its automatic updates
 * on, and the folder's version is higher and asks for nothing new. What counts as new is read off what
 * `addPlugin` shows before it installs ({@link asksFor}): what a plugin declares, which doesn't limit
 * what its code can do. The folder is trusted as much as the app is, since one pull brings both.
 */
import { existsSync, readFileSync, type Dirent } from "node:fs";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gt, lt } from "semver";
import { PLUGIN_LOCKFILE, PLUGIN_MANIFEST, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { deepEqual, errorText } from "@flow-state-dev/core/helpers";
import { readPluginTree as readGateTree } from "@flow-state-dev/engine/folder";
import { keySentTo, PLUGIN_DRAFT_SOURCE_PREFIX, type PluginStanding } from "../../admin/contract";
import { resolveScopes, scopeFolderOf, startWhere } from "../../scopes";
import { readPluginRecords, type PluginRecord } from "../../trust";
import type { ReadFrom, SettingsScope, Where } from "../../where";
import { addPlugin, installedPlugins, type PluginShown } from "./add";
import { resolveDependencies, type DependencyFetchers, type InstalledPlugin } from "./dependencies";
import { checkPluginLimits, copyNoFollow, inspectPluginTree } from "./fetch-tree";
import { readPluginManifest, type PluginManifest } from "./manifest";
import { pluginFiles, shippedFiles } from "./pack";

/** One plugin in the folder. */
export interface OfferedPlugin {
  /** Its folder's name, which is the plugin's. */
  readonly name: string;
  readonly dir: string;
  /** Its `package.json`, when it reads as a plugin's. */
  readonly manifest?: PluginManifest;
  /** Why it can't be installed here. */
  readonly problem?: string;
}

/** The plugins `folder` offers, by name: each folder in it that holds a `package.json`. Reads each manifest and no other file. */
export async function offeredPlugins(folder: string): Promise<OfferedPlugin[]> {
  const entries = await readdir(folder, { withFileTypes: true }).catch((): Dirent[] => []);
  return entries
    .filter((entry) => entry.isDirectory() && existsSync(join(folder, entry.name, PLUGIN_MANIFEST)))
    .map(({ name }) => offered(name, join(folder, name)))
    .sort((a, b) => (a.name < b.name ? -1 : 1));
}

function offered(name: string, dir: string): OfferedPlugin {
  let manifest: PluginManifest | undefined;
  try {
    manifest = readPluginManifest(dir, { range: false });
    if (manifest.name !== name) return { name, dir, problem: `its ${PLUGIN_MANIFEST} names "${manifest.name}", not "${name}"` };
    readPluginManifest(dir);
    return { name, dir, manifest };
  } catch (error) {
    return { name, dir, ...(manifest === undefined ? {} : { manifest }), problem: withoutDir(errorText(error), dir) };
  }
}

/** `text` with the checkout's own path to the plugin left out: a page names the plugin, never where it is. */
const withoutDir = (text: string, dir: string) => text.split(`${dir}/`).join("");

/**
 * Copy the files of `plugin` that ship, as `pack` picks them, into `tree`. Its kit's bundle is the one
 * committed beside it: nothing is built.
 *
 * @throws Error naming a link, a limit it passes, or a file its `files` must name.
 */
export async function copyOffered(plugin: OfferedPlugin, tree: string): Promise<void> {
  const files = shippedFiles(await pluginFiles(plugin.dir), plugin.manifest!);
  await checkPluginLimits(plugin.dir, files, `"${plugin.name}"`);
  for (const file of files) await copyNoFollow(join(plugin.dir, file), join(tree, file));
}

/** Where an install from the folder came from, as its enable records it. */
export const offeredSource = (name: string): string => `${PLUGINS_DIR}/${name}`;

/** Why `plugin` can't be installed into the folder `where` opens, for one that reads that folder's files: the rest are checked when they are picked. */
export async function offeredProblem(plugin: OfferedPlugin, where: Where): Promise<string | undefined> {
  if (plugin.problem !== undefined || plugin.manifest?.flowState.workingRoot === undefined) return plugin.problem;
  const work = await mkdtemp(join(tmpdir(), "fsd-plugin-offered-"));
  try {
    await copyOffered(plugin, join(work, "tree"));
    await inspectPluginTree(join(work, "tree"), `"${plugin.name}"`, { workingRoot: where.workingRoot });
    return undefined;
  } catch (error) {
    return withoutDir(errorText(error), plugin.dir);
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** What the folder's version of a plugin would need that isn't here: thrown in place of fetching it. */
class NeedsPlugin extends Error {
  constructor(readonly plugin: string) {
    super(`needs the plugin "${plugin}"`);
  }
}

/** Resolution that reaches nothing: a plugin to fetch, or to turn on, is one to ask about. */
const ASK: DependencyFetchers = {
  versions: (name) => Promise.reject(new NeedsPlugin(name)),
  npm: (name) => Promise.reject(new NeedsPlugin(name)),
  git: ({ name }) => Promise.reject(new NeedsPlugin(name)),
  inspect: ({ name }) => Promise.reject(new NeedsPlugin(name)),
};

/** What the plugins `manifest` needs would ask for: each that isn't installed and on. */
async function askedPlugins(where: Where, scope: SettingsScope, manifest: PluginManifest): Promise<string[]> {
  const asked = (name: string) => `the plugin ${name}, which isn't installed and on in the version it needs`;
  try {
    const { waiting } = await resolveDependencies(manifest, scope, (at) => join(scopeFolderOf(where, at)!, PLUGINS_DIR), await installedPlugins(where, scope), ASK);
    return waiting.map(({ name }) => asked(name));
  } catch (error) {
    if (error instanceof NeedsPlugin) return [asked(error.plugin)];
    throw error;
  }
}

/** A tree's lockfile less the plugin's own version, which every release changes; `undefined` with none. */
function lockedLibraries(dir: string): unknown {
  const file = join(dir, PLUGIN_LOCKFILE);
  if (!existsSync(file)) return undefined;
  const { version: _version, packages, ...lock } = JSON.parse(readFileSync(file, "utf8")) as { version?: unknown; packages?: Record<string, { version?: unknown }> };
  const { version: _own, ...top } = packages?.[""] ?? {};
  return { ...lock, packages: { ...packages, "": top } };
}

/**
 * What the version in `tree`, as `addPlugin` shows it, asks for that the installed copy doesn't have:
 * the stops of an update that goes in by itself. Empty: nothing.
 */
function asksFor(shown: PluginShown, manifest: PluginManifest, tree: string, installed: InstalledPlugin): string[] {
  const had = installed.manifest?.flowState.keys ?? [];
  const keys = (shown.keys ?? []).filter((key) => !had.some((known) => known.name === key.name && known.sentTo === key.sentTo));
  const scripted = shown.libraries.filter((library) => library.installScript);
  return [
    ...keys.map((key) => `the key ${key.name}. ${keySentTo(key.sentTo)}`),
    ...(deepEqual(manifest.dependencies ?? {}, installed.manifest?.dependencies ?? {}) && deepEqual(lockedLibraries(tree), lockedLibraries(installed.path)) ? [] : ["different libraries"]),
    // Even one allowed before: the switch was for that version's tree.
    ...(scripted.length === 0 ? [] : [`a library that runs an install script: ${scripted.map((library) => library.name).join(", ")}`]),
    // Its hash covers the project's own files, which no pull of this folder brings.
    ...(manifest.flowState.workingRoot === undefined ? [] : ["files it loads from your project"]),
  ];
}

/**
 * Take the folder's version of `installed` as far as what it asks for, and with `install` put it in
 * when that is nothing. Everything `addPlugin` checks is checked either way.
 *
 * @throws Error as `addPlugin` does: a version that can't be installed here, or a fetch that fails.
 */
async function takeUpdate(from: ReadFrom, principals: "single" | "multi", folder: string, plugin: OfferedPlugin, installed: InstalledPlugin, install: boolean): Promise<string[]> {
  const { scope } = installed;
  const where = startWhere(from.workingRoot, principals);
  const work = await mkdtemp(join(tmpdir(), "fsd-plugin-update-"));
  try {
    const tree = join(work, "tree");
    await copyOffered(plugin, tree);
    const { hash, manifest } = await inspectPluginTree(tree, `"${plugin.name}"`, { workingRoot: scope === "folder" ? from.workingRoot : undefined });
    const asks = await askedPlugins(where, scope, manifest);
    await addPlugin(
      { folder: tree, hash, source: offeredSource(plugin.name), checkout: folder },
      {
        workingRoot: from.workingRoot,
        scope,
        principals,
        allow: (shown) => {
          asks.push(...asksFor(shown, manifest, tree, installed));
          return install && asks.length === 0;
        },
      },
    );
    return asks;
  } catch (error) {
    throw new Error(withoutDir(errorText(error), plugin.dir), { cause: error });
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** Whether the installed tree at `dir` holds exactly the files `plugin` ships, its installed libraries aside. */
async function sameFiles(dir: string, plugin: OfferedPlugin): Promise<boolean> {
  try {
    const shipped = shippedFiles(await pluginFiles(plugin.dir), plugin.manifest!);
    const here = await pluginFiles(dir);
    return deepEqual([...here].sort(), [...shipped].sort()) && here.every((file) => readFileSync(join(dir, file)).equals(readFileSync(join(plugin.dir, file))));
  } catch {
    return false;
  }
}

/** An installed copy read against what was installed: changed since by someone, or left off by a restart that had updated it. */
async function copyState(from: ReadFrom, plugin: OfferedPlugin, installed: InstalledPlugin, record: PluginRecord | undefined): Promise<{ changed: boolean; undone: boolean }> {
  const source = record?.source ?? installed.enabled?.source;
  if (source?.startsWith(PLUGIN_DRAFT_SOURCE_PREFIX) === true) return { changed: true, undone: false };
  const was = record?.hash ?? installed.enabled?.hash;
  if (was === undefined) return { changed: false, undone: false };
  const hash = await readGateTree(installed.path, installed.scope === "folder" ? { workingRoot: from.workingRoot } : {}).then((read) => read.hash, () => undefined);
  if (hash === was) return { changed: false, undone: false };
  // A failed restart leaves the folder's own files beside the hash from before it: nobody's edit.
  const same = await sameFiles(installed.path, plugin);
  return { changed: !same, undone: same && installed.enabled === undefined };
}

/**
 * How `installed` stands against `plugin`, the folder's own of its name: whether it follows the folder,
 * whether someone changed it, and the folder's version when it has one to offer, with why it isn't in.
 * `undefined` for one linked in developer mode, which runs from its source folder. Its `next-start` is
 * before what the version needs is known: {@link pluginStandings} and {@link updatePlugins} each find out.
 */
async function pluginStanding(from: ReadFrom, folder: string, plugin: OfferedPlugin, installed: InstalledPlugin, record: PluginRecord | undefined): Promise<PluginStanding | undefined> {
  const version = plugin.manifest?.version;
  const has = installed.manifest?.version;
  if (installed.developer === true || has === undefined) return undefined;
  const follows = record?.checkout === folder;
  const { changed, undone } = await copyState(from, plugin, installed, record);
  const standing = { follows, autoUpdate: record?.updates !== false, changed };
  if (version === undefined) return standing;
  const offer = (why: NonNullable<PluginStanding["update"]>["why"]) => ({
    ...standing,
    update: { version, older: lt(version, has), why, ...(plugin.problem === undefined ? {} : { problem: plugin.problem }) },
  });
  const newer = gt(version, has);
  // A changed copy that left the folder (Plugin Builder's) may run ahead of it, as a trial file does.
  if (changed) return newer || (!follows && version !== has) ? offer("changed") : standing;
  if (!follows && record?.checkout !== undefined) return newer ? offer("checkout") : standing;
  if (!follows) return offer("file");
  if (undone) return offer("undone");
  if (!newer) return standing;
  if (installed.enabled === undefined) return offer("off");
  if (record?.updates === false) return offer("paused");
  return offer("next-start");
}

/** `standing` once what its `next-start` version needs is known: still that, or `asks`, or why it can't be installed. */
async function checkedStanding(from: ReadFrom, principals: "single" | "multi", folder: string, plugin: OfferedPlugin, installed: InstalledPlugin, standing: PluginStanding): Promise<PluginStanding> {
  const { update } = standing;
  if (update?.why !== "next-start" || update.problem !== undefined) return standing;
  try {
    const asks = await takeUpdate(from, principals, folder, plugin, installed, false);
    return asks.length === 0 ? standing : { ...standing, update: { ...update, why: "asks", asks } };
  } catch (error) {
    return { ...standing, update: { ...update, problem: errorText(error) } };
  }
}

/** What a start's {@link updatePlugins} did, by scope and name (`folder/notes`), for the plugin list to show. */
export interface PluginUpdates {
  /** The folder they came from: an app's checkout's own `plugins/`. */
  readonly folder: string;
  /** Each plugin it updated, with the version it had. */
  readonly updated: ReadonlyMap<string, string>;
  /** Each it couldn't, with why: the version it had stays. */
  readonly failed: ReadonlyMap<string, string>;
}

/** Each installed plugin `from`'s start reads that `offered` holds too, with its record. None of an untrusted folder's. */
async function installedFrom(from: ReadFrom, principals: "single" | "multi", offered: readonly OfferedPlugin[]): Promise<{ plugin: OfferedPlugin; installed: InstalledPlugin; record: PluginRecord | undefined }[]> {
  const where = startWhere(from.workingRoot, principals);
  const records = new Map<SettingsScope, Readonly<Record<string, PluginRecord>>>();
  for (const { path, scope } of resolveScopes(where)) if (scope === "user" || from.trust.trusted) records.set(scope, await readPluginRecords(path));
  return (await installedPlugins(where, "folder")).flatMap((installed) => {
    const plugin = offered.find((entry) => entry.name === installed.name);
    return plugin === undefined || !records.has(installed.scope) ? [] : [{ plugin, installed, record: records.get(installed.scope)![installed.name] }];
  });
}

/** How installed plugin `name` in `scope` stands against `folder`'s, without finding out what a newer version needs. */
export async function standingOf(from: ReadFrom, principals: "single" | "multi", folder: string, scope: SettingsScope, name: string): Promise<PluginStanding | undefined> {
  const offers = (await offeredPlugins(folder)).filter((plugin) => plugin.name === name);
  const found = (await installedFrom(from, principals, offers)).find(({ installed }) => installed.scope === scope);
  return found === undefined ? undefined : pluginStanding(from, folder, found.plugin, found.installed, found.record);
}

/** How each installed plugin that `updates.folder` offers stands against it, by scope and name. */
export async function pluginStandings(from: ReadFrom, principals: "single" | "multi", { folder, updated, failed }: PluginUpdates): Promise<Map<string, PluginStanding>> {
  const standings = new Map<string, PluginStanding>();
  for (const { plugin, installed, record } of await installedFrom(from, principals, await offeredPlugins(folder))) {
    const standing = await pluginStanding(from, folder, plugin, installed, record);
    const id = `${installed.scope}/${installed.name}`;
    const was = updated.get(id);
    const failure = failed.get(id);
    if (standing !== undefined) standings.set(id, { ...(await checkedStanding(from, principals, folder, plugin, installed, standing)), ...(was === undefined ? {} : { updatedFrom: was }), ...(failure === undefined ? {} : { failure }) });
  }
  return standings;
}

/**
 * Put in each new version `folder` has of an installed plugin that follows it, once, before the start
 * loads any: those whose standing is `next-start` and that ask for nothing. One that can't be installed is named
 * with why and keeps the version it has; nothing here stops the start. `recovering`, the start after a
 * failed restart was put back, installs none: that start must be the last good one.
 */
export async function updatePlugins(from: ReadFrom, folder: string, { principals, recovering }: { readonly principals: "single" | "multi"; readonly recovering: boolean }): Promise<PluginUpdates> {
  const updated = new Map<string, string>();
  const failed = new Map<string, string>();
  const note = (line: string) => process.stderr.write(`${line}\n`);
  // Again while one went in: a plugin may wait for the new version of one it needs.
  for (let went = !recovering; went; ) {
    went = false;
    try {
      for (const { plugin, installed, record } of await installedFrom(from, principals, await offeredPlugins(folder))) {
        const id = `${installed.scope}/${installed.name}`;
        if (failed.has(id)) continue;
        const { update } = (await pluginStanding(from, folder, plugin, installed, record)) ?? {};
        if (update?.why !== "next-start") continue;
        try {
          if (update.problem !== undefined) throw new Error(update.problem);
          if ((await takeUpdate(from, principals, folder, plugin, installed, true)).length > 0) continue;
          updated.set(id, updated.get(id) ?? installed.manifest!.version);
          went = true;
          note(`Updated plugin "${installed.name}" (${installed.scope}) from ${installed.manifest!.version} to ${update.version}.`);
        } catch (error) {
          failed.set(id, errorText(error));
          note(`Plugin "${installed.name}" (${installed.scope}) stays at ${installed.manifest!.version}: ${update.version} wasn't installed. ${errorText(error)}`);
        }
      }
    } catch (error) {
      note(`No plugin was updated from ${folder}: ${errorText(error)}`);
    }
  }
  return { folder, updated, failed };
}
