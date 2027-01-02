// FIX-3180 (epic FIX-3165); the untrusted case is FIX-3166 ER-3, the config-only read the epic's ER-10.
// FIX-3214: listed through the start's own gate, so the list and the start give one answer per plugin.
/**
 * The plugins a read's scopes hold, for the admin flow's settings page, each
 * as the app's start answers it: the shared walk's gate (`pluginVerdicts`),
 * asked with the sources a host's start asks it with, the enables and
 * `checkPlugin` included.
 *
 * A folder plugin on a folder the operator hasn't trusted is listed by name
 * only, as `untrusted`: the gate reads nothing there, and neither does this.
 * Elsewhere a plugin is `ready` when the gate passes it, and only then is its
 * `package.json` read, for `flowState.config`, the icon and keys it names and its description, and nothing else: the page never loads a
 * plugin's code (the epic's ER-10). One the gate refuses is `refused`, with
 * the reason the start gives; an enabled one whose files don't read is
 * `unreadable`, with the problem the start fails on.
 */
import { existsSync, readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { PLUGIN_MANIFEST, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { errorText, isUnsafeObjectKey, segmentNameProblem } from "@flow-state-dev/core/helpers";
import { pluginVerdicts } from "@flow-state-dev/engine/internal";
import { installedPlugins } from "../host/plugins/add";
import type { InstalledPlugin } from "../host/plugins/dependencies";
import { shownPluginIcon } from "../host/plugins/icon";
import { pluginKeysSchema, pluginNeeds } from "../host/plugins/manifest";
import { offeredPlugins, offeredProblem, pluginStandings, type PluginUpdates } from "../host/plugins/offered";
import { startSources } from "../host/plugins/sources";
import { startWhere } from "../scopes";
import { getAt, readSettingsFile } from "../settings";
import { readEnables, readPluginRecords } from "../trust";
import type { ReadFrom } from "../where";
import type { DiscoveredPlugin, ListedKey, ListedPlugin, PluginKey } from "./contract";
import { removalOffer } from "./plugin-changes";

/** A plugin's settings key in `settings.json` (epic ER-10). */
export function pluginSettingsKey(name: string): string {
  return `plugins.${name}`;
}

/**
 * The names of the plugin folders in an untrusted folder scope's `plugins/`:
 * real folders with a legal segment name, sorted. Names only: the gate reads
 * nothing in an untrusted folder, so a page can say only that they are there.
 */
async function untrustedPluginNames(scopePath: string): Promise<string[]> {
  const dir = join(scopePath, PLUGINS_DIR);
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  // A link is not a plugin folder: `isDirectory()` is false for one.
  return entries.filter((entry) => entry.isDirectory() && segmentNameProblem(entry.name) === undefined).map((entry) => entry.name).sort();
}

/** `package.json` → `flowState`: its `config`, a JSON Schema object (`null` when there is none), its icon, and the description beside it. @throws Error naming the file when it doesn't read. */
function readShown(pluginDir: string): { config: Record<string, unknown> | null; icon?: string; description?: string; keys?: PluginKey[] } {
  const file = join(pluginDir, PLUGIN_MANIFEST);
  if (!existsSync(file)) throw new Error(`${file} is missing.`);
  // Not readPluginManifest: the gate already passed this plugin, and the page needs only its config schema, icon, keys and description, read with unsafe keys refused.
  const manifest: unknown = JSON.parse(readFileSync(file, "utf8"), (key, value: unknown) => (isUnsafeObjectKey(key) ? undefined : value));
  if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) throw new Error(`${file} is not a JSON object.`);
  const flowState = (manifest as { flowState?: Record<string, unknown> }).flowState;
  const icon = shownPluginIcon(pluginDir, flowState?.icon);
  const description = (manifest as { description?: unknown }).description;
  const keys = pluginKeysSchema.optional().parse(flowState?.keys);
  const shown = { ...(icon === undefined ? {} : { icon }), ...(keys === undefined || keys.length === 0 ? {} : { keys }), ...(typeof description === "string" && description !== "" ? { description } : {}) };
  const config = flowState?.config;
  if (config === undefined) return { config: null, ...shown };
  if (typeof config !== "object" || config === null || Array.isArray(config) || (config as Record<string, unknown>).type !== "object") {
    throw new Error(`${file}: "flowState.config" is not a JSON Schema object.`);
  }
  return { config: config as Record<string, unknown>, ...shown };
}

/**
 * Every plugin a start over `reader`'s folder reads, user scope first, each with where it stands
 * and, once `ready`, its `config` and saved value. A server for many reads no person's own folder,
 * so `reader`'s own isn't listed there: a plugin in it never loads. With `updates`, each one the
 * app's own checkout offers too says how it stands against it.
 */
export async function listPlugins(reader: ReadFrom, updates?: PluginUpdates): Promise<ListedPlugin[]> {
  const from: ReadFrom = { ...reader, ...startWhere(reader.workingRoot, reader.principals) };
  const sources = startSources(from);
  const verdict = await pluginVerdicts(sources);
  const listed: ListedPlugin[] = [];
  for (const { path: scopePath, scope } of sources.scopes) {
    // A plugin linked in developer mode, by its enable: marked on its row whatever the gate said.
    const linked = scope === "folder" && !from.trust.trusted ? {} : await readEnables(scopePath);
    const entry = (name: string) => ({ name, scope, key: pluginSettingsKey(name), config: null, value: null, ...(Object.hasOwn(linked, name) && linked[name]!.developer !== undefined ? { developer: true as const } : {}) });
    if (scope === "folder" && !from.trust.trusted) {
      for (const name of await untrustedPluginNames(scopePath)) {
        listed.push({ ...entry(name), state: "untrusted", problem: `${scopePath} is not a trusted folder, so its plugins aren't read.` });
      }
      continue;
    }
    const passed = verdict.passed.filter((root) => root.scope === scope);
    const refused = verdict.notEnabled.filter((root) => root.scope === scope);
    const unreadable = verdict.unreadable.filter((root) => root.scope === scope);
    if (passed.length === 0 && refused.length === 0 && unreadable.length === 0) continue;
    const records = await readPluginRecords(scopePath);
    let file: Record<string, unknown> = {};
    let fileProblem: string | null = null;
    try {
      file = readSettingsFile(scopePath);
    } catch (error) {
      fileProblem = errorText(error);
    }
    const scoped: ListedPlugin[] = [
      ...refused.map(({ name, reason }): ListedPlugin =>
        records[name]?.broken !== undefined && !Object.hasOwn(linked, name)
          ? { ...entry(name), state: "refused", problem: `Turned off, because the app couldn't start with it: ${records[name].broken}`, broken: true }
          : { ...entry(name), state: "refused", problem: reason },
      ),
      // Enabled, but its files don't read: the start fails on it, with this problem.
      ...unreadable.map(({ name, reason }): ListedPlugin => ({ ...entry(name), state: "unreadable", problem: reason })),
    ];
    for (const { name, path } of passed) {
      try {
        const shown = readShown(path);
        const key = pluginSettingsKey(name);
        const value = fileProblem === null ? getAt(file, key.split(".")) : undefined;
        scoped.push({ ...entry(name), state: "ready", problem: fileProblem, ...shown, value: value ?? null });
      } catch (error) {
        scoped.push({ ...entry(name), state: "unreadable", problem: errorText(error) });
      }
    }
    listed.push(...scoped.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0)));
  }
  // FIX-3337: what turning each off or removing it does to the others, for its cards to name.
  // Read once, and only when a row needs it, so a list costs one read of each manifest. The same read
  // gives each row its version, the plugins it needs and its enable.
  let installed: InstalledPlugin[] | undefined;
  let byPlugin: Map<string, InstalledPlugin> | undefined;
  const standings = updates === undefined ? undefined : await pluginStandings(from, reader.principals ?? "single", updates);
  const sourceOf = new Map<string, string>();
  for (const { path, scope } of sources.scopes) for (const [name, { source }] of Object.entries(await readPluginRecords(path))) if (source !== undefined) sourceOf.set(`${scope}/${name}`, source);
  for (const [at, plugin] of listed.entries()) {
    if (plugin.state === "untrusted") continue;
    installed ??= await installedPlugins(from, "folder");
    const { stopsLoading, offers } = await removalOffer(from, plugin.scope, plugin.name, installed);
    byPlugin ??= new Map(installed.map((each) => [`${each.scope}/${each.name}`, each]));
    const self = byPlugin.get(`${plugin.scope}/${plugin.name}`);
    const needs = self?.manifest === undefined ? [] : pluginNeeds(self.manifest).map((need) => need.name);
    const enabled = self?.enabled === undefined ? undefined : { hash: self.enabled.hash, ...(self.enabled.source === undefined ? {} : { source: self.enabled.source }) };
    const standing = standings?.get(`${plugin.scope}/${plugin.name}`);
    const source = sourceOf.get(`${plugin.scope}/${plugin.name}`) ?? self?.enabled?.source;
    listed[at] = {
      ...plugin,
      ...(stopsLoading.length === 0 ? {} : { stopsLoading }),
      ...(offers.length === 0 ? {} : { removeOffers: offers }),
      ...(self?.manifest === undefined ? {} : { version: self.manifest.version, ...(self.manifest.flowState.category === undefined ? {} : { category: self.manifest.flowState.category }) }),
      ...(needs.length === 0 ? {} : { needs }),
      ...(enabled === undefined ? {} : { enabled }),
      ...(standing === undefined ? {} : { standing }),
      ...(source === undefined ? {} : { source }),
    };
  }
  return listed;
}

/** The plugins the app's own checkout offers in `folder`, for an install into the folder `reader` opens: each manifest and icon, read now. */
export async function discoverPlugins(reader: ReadFrom, folder: string): Promise<DiscoveredPlugin[]> {
  const from: ReadFrom = { ...reader, ...startWhere(reader.workingRoot, reader.principals) };
  const installed = new Set((await installedPlugins(from, "folder")).map((plugin) => plugin.name));
  return Promise.all(
    (await offeredPlugins(folder)).map(async (plugin) => {
      const { name, dir, manifest } = plugin;
      const icon = shownPluginIcon(dir, manifest?.flowState.icon);
      const problem = await offeredProblem(plugin, from);
      return {
        name,
        ...(manifest === undefined ? {} : { version: manifest.version }),
        ...(manifest?.description === undefined ? {} : { description: manifest.description }),
        ...(manifest?.flowState.category === undefined ? {} : { category: manifest.flowState.category }),
        ...(icon === undefined ? {} : { icon }),
        installed: installed.has(name),
        ...(problem === undefined ? {} : { problem }),
      };
    }),
  );
}

/** Each key the plugins a start over `reader`'s folder passes take, by its variable, with the plugins that take it. */
export async function pluginKeys(reader: ReadFrom): Promise<Map<string, NonNullable<ListedKey["plugins"]>>> {
  const from: ReadFrom = { ...reader, ...startWhere(reader.workingRoot, reader.principals) };
  const taken = new Map<string, NonNullable<ListedKey["plugins"]>>();
  for (const { name: plugin, path } of (await pluginVerdicts(startSources(from))).passed) {
    let keys: PluginKey[] = [];
    try {
      keys = readShown(path).keys ?? [];
    } catch {
      // The plugin's own row says what is wrong with it; the app's keys still list.
    }
    for (const { name, ...shown } of keys) taken.set(name, [...(taken.get(name) ?? []), { plugin, ...shown }]);
  }
  return taken;
}
