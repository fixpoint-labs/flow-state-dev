// FIX-3180 (epic FIX-3165); the untrusted case is FIX-3166 ER-3, the config-only read the epic's ER-10.
/**
 * The plugins a read's scopes hold, for the admin flow's settings page: each
 * `plugins/<name>/` folder in each scope `resolveScopes` names, listed by its
 * folder (the scope listing), not by the slot walk.
 *
 * A folder plugin on a folder the operator hasn't trusted is listed by name
 * only, as `untrusted`: nothing under it is read. Elsewhere a
 * plugin is `ready` only while its tree hashes to what its scope enabled, and
 * only then is its `plugin.json` read, for `config` and nothing else: the
 * page never loads a plugin's code (the epic's ER-10).
 */
import { existsSync, readFileSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { join } from "node:path";
import { PLUGIN_MANIFEST, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { errorText, isUnsafeObjectKey, segmentNameProblem } from "@flow-state-dev/core/helpers";
import { treeHash } from "@flow-state-dev/engine/internal";
import { resolveScopes } from "../scopes";
import { getAt, readSettingsFile } from "../settings";
import { readEnables } from "../trust";
import type { ReadFrom } from "../where";
import type { ListedPlugin } from "./contract";

/** A plugin's settings key in `settings.json` (epic ER-10). */
export function pluginSettingsKey(name: string): string {
  return `plugins.${name}`;
}

/** The names of the plugin folders in `scopePath`'s `plugins/`: real folders with a legal segment name, sorted. */
async function pluginNames(scopePath: string): Promise<string[]> {
  const dir = join(scopePath, PLUGINS_DIR);
  if (!existsSync(dir)) return [];
  const entries = await readdir(dir, { withFileTypes: true });
  // A link is not a plugin folder: `isDirectory()` is false for one.
  return entries.filter((entry) => entry.isDirectory() && segmentNameProblem(entry.name) === undefined).map((entry) => entry.name).sort();
}

/** `plugin.json` → `config`: a JSON Schema object, `null` when there is none. @throws Error naming the file when it doesn't read. */
function readConfig(pluginDir: string): Record<string, unknown> | null {
  const file = join(pluginDir, PLUGIN_MANIFEST);
  if (!existsSync(file)) throw new Error(`${file} is missing.`);
  const manifest: unknown = JSON.parse(readFileSync(file, "utf8"), (key, value: unknown) => (isUnsafeObjectKey(key) ? undefined : value));
  if (typeof manifest !== "object" || manifest === null || Array.isArray(manifest)) throw new Error(`${file} is not a JSON object.`);
  const config = (manifest as Record<string, unknown>).config;
  if (config === undefined) return null;
  if (typeof config !== "object" || config === null || Array.isArray(config) || (config as Record<string, unknown>).type !== "object") {
    throw new Error(`${file}: "config" is not a JSON Schema object.`);
  }
  return config as Record<string, unknown>;
}

/** Every plugin in `from`'s scopes, user scope first, each with where it stands and, once `ready`, its `config` and saved value. */
export async function listPlugins(from: ReadFrom): Promise<ListedPlugin[]> {
  const listed: ListedPlugin[] = [];
  for (const { path: scopePath, scope } of resolveScopes(from)) {
    const names = await pluginNames(scopePath);
    if (names.length === 0) continue;
    const readable = scope === "user" || from.trust.trusted;
    const enables = readable ? await readEnables(scopePath) : {};
    let file: Record<string, unknown> = {};
    let fileProblem: string | null = null;
    if (readable) {
      try {
        file = readSettingsFile(scopePath);
      } catch (error) {
        fileProblem = errorText(error);
      }
    }
    for (const name of names) {
      const key = pluginSettingsKey(name);
      const entry = { name, scope, key, config: null, value: null };
      if (!readable) {
        listed.push({ ...entry, state: "untrusted", problem: `${scopePath} is not a trusted folder, so its plugins aren't read.` });
        continue;
      }
      const dir = join(scopePath, PLUGINS_DIR, name);
      const enabled = enables[name]?.hash;
      let hash: string | undefined;
      try {
        hash = await treeHash(dir);
      } catch (error) {
        listed.push({ ...entry, state: "unreadable", problem: errorText(error) });
        continue;
      }
      if (enabled === undefined || enabled !== hash) {
        listed.push({ ...entry, state: "not-enabled", problem: enabled === undefined ? `${name} is not enabled in ${scopePath}.` : `${name}'s files changed since it was enabled.` });
        continue;
      }
      try {
        const config = readConfig(dir);
        const value = fileProblem === null ? getAt(file, key.split(".")) : undefined;
        listed.push({ ...entry, state: "ready", problem: fileProblem, config, value: value ?? null });
      } catch (error) {
        listed.push({ ...entry, state: "unreadable", problem: errorText(error) });
      }
    }
  }
  return listed;
}
