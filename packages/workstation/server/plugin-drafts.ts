/**
 * The files Plugin Manager's tools read and write (`plugin-manager.ts`), as plain functions over a
 * folder. Every draft lives in `.flow-state/data/.plugin-drafts/<name>/` (`pluginDraftsDir`, the
 * same folder the guarded stage reads), outside `plugins/` and git, through one host place opened
 * on that fixed folder, never on a name or path the model chose. On top of the place's own
 * confinement (`within`: no `..`, no absolute path, no link on the way):
 *
 * - a draft's name passes `segmentNameProblem`, as `package.json`'s name does, before any disk is touched;
 * - a path is written with `/`, from inside the draft, and every segment is checked first: no `..`,
 *   no hidden file or folder (so no `.env`), no `node_modules`, and none of the settings, keys or
 *   trust record's names; `kit/bundle.mjs` is the host's to build, never written;
 * - `package.json`'s `name` is the draft's, so a staged draft installs under its own name;
 * - a draft named for an installed plugin, wherever it came from, changes that plugin in place when
 *   applied: started `from` it, it copies its files (the bundle left for the host to build).
 *
 * Installed plugins are read as examples through a second place on each scope's `plugins/`,
 * read-only here and held to the same path check, so no secret reaches a reply. Nothing here runs,
 * imports or stages a plugin.
 */
import { existsSync, lstatSync, readdirSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { isAbsolute, join } from "node:path";
import { pluginDraftsDir, readEnables } from "@flow-state-dev/app/host";
import { ENV_FILE, PLUGIN_MANIFEST, PLUGINS_DIR, SETTINGS_FILE, TRUST_FILE } from "@flow-state-dev/core/flow-state-dir";
import { errorText, segmentNameProblem } from "@flow-state-dev/core/helpers";
import { createHostPlace, type HostPlace } from "@flow-state-dev/workspace";

/** The largest file Plugin Manager writes or reads, in bytes. */
const MAX_DRAFT_FILE_BYTES = 256 * 1024;
/** The kit's bundle, which the host builds at stage and Plugin Manager never writes. */
const BUNDLE = "kit/bundle.mjs";
/** Names no segment of a draft path may have, compared without case (a Mac's disk reads `Settings.json` as `settings.json`). */
const REFUSED_NAMES: ReadonlySet<string> = new Set([SETTINGS_FILE, TRUST_FILE, ENV_FILE, "node_modules", "keys.json"].map((name) => name.toLowerCase()));
/** C0 and C1 controls, DEL, and the bidi overrides and isolates: a name holding one can redraw what the operator reads. */
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f-\u009f‪-‮⁦-⁩]/u;

/** A refusal of a draft tool, written to the builder: nothing was read or written. */
class PluginDraftRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PluginDraftRefused";
  }
}

/** Where a plugin is installed: a scope's `.flow-state/` folder. */
export interface PluginScope {
  readonly scope: "user" | "folder";
  readonly path: string;
}

/** An installed plugin, as Plugin Manager lists it. */
export interface InstalledPlugin {
  readonly name: string;
  readonly scope: "user" | "folder";
  /** Whether the settings turn it on. */
  readonly on: boolean;
  /** Where its enable says it came from; `null` when it isn't enabled or recorded none. */
  readonly source: string | null;
}

/** A draft and its files. */
export interface PluginDraft {
  readonly name: string;
  readonly files: readonly string[];
}

/** `name` as a draft's name. @throws PluginDraftRefused when no plugin can have it. */
function draftName(name: string): string {
  const problem = segmentNameProblem(name);
  if (problem !== undefined) throw new PluginDraftRefused(`"${printable(name)}" can't name a plugin (${problem}): use lowercase letters, digits and single hyphens, such as "time-teller".`);
  return name;
}

/**
 * `path` as a file of a plugin Plugin Manager may write or read: `/` between names, from inside
 * the plugin, no segment `..`, hidden, `node_modules` or a settings, keys or trust name, and not
 * the host-built bundle. @throws PluginDraftRefused naming why.
 */
function draftPath(path: string): string {
  if (path.length === 0 || path.length > 500) throw new PluginDraftRefused("A path is 1 to 500 characters, such as kit/index.ts.");
  if (CONTROL.test(path)) throw new PluginDraftRefused(`"${printable(path)}": a plugin's paths hold no control or bidi characters.`);
  if (isAbsolute(path) || /^[a-zA-Z]:/.test(path) || path.includes("\\")) {
    throw new PluginDraftRefused(`"${path}" isn't a path in the plugin: use "/" between names, from inside the plugin, such as kit/index.ts.`);
  }
  for (const segment of path.split("/")) {
    if (segment === "" || segment === "." || segment === "..") throw new PluginDraftRefused(`"${path}" isn't a path in the plugin: every name between "/" is a file or folder of the plugin, never "", "." or "..".`);
    if (segment.startsWith(".")) throw new PluginDraftRefused(`"${path}": a plugin holds no hidden files or folders, so no "${segment}".`);
    if (REFUSED_NAMES.has(segment.toLowerCase())) throw new PluginDraftRefused(`"${path}": Plugin Manager never reads or writes "${segment}". Settings, keys and the trust record are the operator's.`);
  }
  if (path.toLowerCase() === BUNDLE) throw new PluginDraftRefused(`"${BUNDLE}" is built by Workstation from kit/index.ts when the operator shows the change. Write kit/index.ts instead.`);
  return path;
}

/** The drafts' place, opened on the fixed folder under `workingRoot`, never on a name. */
function draftsPlace(workingRoot: string): HostPlace {
  return createHostPlace(pluginDraftsDir(workingRoot));
}

/** Every draft under `workingRoot`, and its files; a link or a name no plugin can have is left out. */
export async function listDrafts(workingRoot: string): Promise<PluginDraft[]> {
  const place = draftsPlace(workingRoot);
  const names = readdirSync(place.root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && segmentNameProblem(entry.name) === undefined)
    .map((entry) => entry.name)
    .sort();
  return Promise.all(names.map(async (name) => ({ name, files: (await place.list([name])).map((file) => file.slice(name.length + 1)).sort() })));
}

/** The text of `path` in draft `draft`. @throws PluginDraftRefused on a name or path refused, no such file, or one too large. */
export async function readDraftFile(workingRoot: string, draft: string, path: string): Promise<{ path: string; content: string }> {
  const at = `${draftName(draft)}/${draftPath(path)}`;
  const content = await placed(at, () => draftsPlace(workingRoot).read(at));
  if (content === null) throw new PluginDraftRefused(`${at} isn't a file in the drafts.`);
  return { path: at, content: capped(at, content) };
}

/**
 * Write `content` to `path` in draft `draft`, making its folders. `package.json` must name the
 * draft. @throws PluginDraftRefused, writing nothing, on a name or path refused, a file too large,
 * or a `package.json` naming another plugin.
 */
export async function writeDraftFile(workingRoot: string, draft: string, path: string, content: string): Promise<{ path: string; bytes: number; created: boolean }> {
  const at = `${draftName(draft)}/${draftPath(path)}`;
  const bytes = Buffer.byteLength(content);
  if (bytes > MAX_DRAFT_FILE_BYTES) throw new PluginDraftRefused(`${at} would be ${bytes} bytes; a plugin file is at most ${MAX_DRAFT_FILE_BYTES} bytes here.`);
  if (path === PLUGIN_MANIFEST) manifestNames(content, draft);
  const place = draftsPlace(workingRoot);
  const created = (await placed(at, () => place.read(at))) === null;
  await placed(at, () => place.write(at, content));
  return { path: at, bytes, created };
}

/** Delete `path` in draft `draft`. @throws PluginDraftRefused as {@link writeDraftFile} does, or when there is no such file. */
export async function deleteDraftFile(workingRoot: string, draft: string, path: string): Promise<{ path: string }> {
  const at = `${draftName(draft)}/${draftPath(path)}`;
  if (!(await placed(at, () => draftsPlace(workingRoot).remove(at)))) throw new PluginDraftRefused(`${at} isn't a file in the drafts.`);
  return { path: at };
}

/**
 * Start draft `draft`, empty or as a copy of the installed plugin `from` with `package.json` renamed
 * to the draft (the bundle left for the host to build). @throws PluginDraftRefused when the draft
 * exists or `from` isn't installed. Started from an installed plugin under its own name, the draft
 * changes that plugin in place when applied.
 */
export async function startDraft(workingRoot: string, scopes: readonly PluginScope[], draft: string, from?: { plugin: string; scope: "user" | "folder" }): Promise<PluginDraft> {
  draftName(draft);
  const place = draftsPlace(workingRoot);
  if (existsSync(join(place.root, draft))) throw new PluginDraftRefused(`A draft named "${draft}" is already here: change its files, or start one under another name.`);
  if (from === undefined) {
    await place.write(`${draft}/${PLUGIN_MANIFEST}`, `${JSON.stringify({ name: draft, version: "0.1.0", peerDependencies: { "@flow-state-dev/core": ">=0.0.0" }, flowState: {} }, null, 2)}\n`);
    return { name: draft, files: [PLUGIN_MANIFEST] };
  }
  const installed = installedPlace(scopes, from.scope, from.plugin);
  const all = (await installed.list([from.plugin])).map((file) => file.slice(from.plugin.length + 1));
  if (all.includes(BUNDLE) && !all.includes("kit/index.ts")) {
    throw new PluginDraftRefused(`The installed plugin "${from.plugin}" ships its kit built, with no kit/index.ts, so Plugin Manager can't change its code: its author has the source.`);
  }
  const files = all.filter(readable).sort();
  // Every file read and checked before any is copied, so a refusal leaves no half-made draft.
  const copies: [string, string | Buffer][] = [];
  for (const file of files) {
    const text = await installed.read(`${from.plugin}/${file}`);
    if (text === null) continue;
    // A file that isn't text, such as a PNG icon, goes over byte for byte: the place reads and writes text.
    if (isText(text)) copies.push([file, file === PLUGIN_MANIFEST ? renamed(from.plugin, text, draft) : text]);
    else copies.push([file, await readFile(join(installed.root, from.plugin, file))]);
  }
  if (!copies.some(([file]) => file === PLUGIN_MANIFEST)) renamed(from.plugin, null, draft);
  for (const [file, content] of copies) {
    // The place checks the path and makes its folders; the draft is new, so nothing else writes there.
    await place.write(`${draft}/${file}`, typeof content === "string" ? content : "");
    if (typeof content !== "string") await writeFile(join(place.root, draft, file), content);
  }
  return { name: draft, files };
}

/** Every plugin installed in `scopes`, whether it is on, and where its enable says it came from. */
export async function installedPlugins(scopes: readonly PluginScope[]): Promise<InstalledPlugin[]> {
  const out: InstalledPlugin[] = [];
  for (const { scope, path } of scopes) {
    const dir = join(path, PLUGINS_DIR);
    if (!existsSync(dir) || lstatSync(dir).isSymbolicLink()) continue;
    const enables = await readEnables(path);
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || segmentNameProblem(entry.name) !== undefined) continue;
      out.push({ name: entry.name, scope, on: enables[entry.name] !== undefined, source: enables[entry.name]?.source ?? null });
    }
  }
  return out.sort((a, b) => a.name.localeCompare(b.name) || a.scope.localeCompare(b.scope));
}

/** An installed plugin's files, as examples. @throws PluginDraftRefused when it isn't installed in `scope`. */
export async function installedPluginFiles(scopes: readonly PluginScope[], scope: "user" | "folder", plugin: string): Promise<string[]> {
  return (await installedPlace(scopes, scope, plugin).list([plugin])).map((file) => file.slice(plugin.length + 1)).filter(readable).sort();
}

/** The text of `path` in installed plugin `plugin`, read-only. @throws PluginDraftRefused on a name or path refused, or no such file. */
export async function readInstalledFile(scopes: readonly PluginScope[], scope: "user" | "folder", plugin: string, path: string): Promise<{ path: string; content: string }> {
  const at = `${plugin}/${draftPath(path)}`;
  const content = await placed(at, () => installedPlace(scopes, scope, plugin).read(at));
  if (content === null) throw new PluginDraftRefused(`${at} isn't a file of the installed plugin.`);
  return { path: at, content: capped(at, content) };
}

/** Check draft `draft` is a plugin of that name, ready to show: its `package.json` names it. @throws PluginDraftRefused when it isn't. */
export async function readyDraft(workingRoot: string, draft: string): Promise<void> {
  const manifest = await draftsPlace(workingRoot).read(`${draftName(draft)}/${PLUGIN_MANIFEST}`);
  if (manifest === null) throw new PluginDraftRefused(`There is no draft "${draft}" with a ${PLUGIN_MANIFEST}: write its files first.`);
  manifestNames(manifest, draft);
}

/**
 * A place to read `scope`'s installed plugin `plugin` from: only `read` and `list`, so nothing is
 * written through it. @throws PluginDraftRefused when the name is refused or it isn't installed there.
 */
function installedPlace(scopes: readonly PluginScope[], scope: "user" | "folder", plugin: string): Pick<HostPlace, "root" | "read" | "list"> {
  draftName(plugin);
  const at = scopes.find((entry) => entry.scope === scope);
  const dir = at === undefined ? undefined : join(at.path, PLUGINS_DIR);
  // Checked before the place opens: opening one makes its folder.
  if (dir === undefined || !existsSync(join(dir, plugin))) throw new PluginDraftRefused(`No plugin "${plugin}" is installed in the ${scope} scope.`);
  const place = createHostPlace(dir);
  return { root: place.root, read: (path) => place.read(path), list: (prefixes) => place.list(prefixes) };
}

/** Refuse a `package.json` that doesn't read or names a plugin other than `draft`. */
function manifestNames(text: string, draft: string): void {
  let name: unknown;
  try {
    name = (JSON.parse(text) as { name?: unknown }).name;
  } catch (error) {
    throw new PluginDraftRefused(`${PLUGIN_MANIFEST} isn't JSON: ${errorText(error)}`);
  }
  if (name !== draft) throw new PluginDraftRefused(`${PLUGIN_MANIFEST}'s "name" is the draft's, "${draft}": a draft installs under its own name, never another plugin's.`);
}

/** `package.json`'s text with its `name` set to `draft`, or as it was when it doesn't read. */
function renamed(plugin: string, text: string | null, draft: string): string {
  try {
    const manifest: unknown = JSON.parse(text ?? "");
    if (manifest === null || typeof manifest !== "object" || Array.isArray(manifest)) throw new Error();
    return `${JSON.stringify({ ...manifest, name: draft }, null, 2)}\n`;
  } catch {
    throw new PluginDraftRefused(`The installed plugin "${plugin}" has a ${PLUGIN_MANIFEST} that doesn't read as an object, so it can't start a draft.`);
  }
}

/** A file the path check lets Plugin Manager read or copy: never a hidden one, a secret's name or the host-built bundle. */
const readable = (file: string) => {
  try {
    draftPath(file);
    return true;
  } catch {
    return false;
  }
};

/** Whether a file read as UTF-8 was text: a byte that isn't reads as U+FFFD. */
const isText = (content: string) => !content.includes("\uFFFD");

/** `content` once it fits. @throws PluginDraftRefused when it isn't text, or is too large to hand the model. */
function capped(at: string, content: string): string {
  if (!isText(content)) throw new PluginDraftRefused(`${at} isn't text. It stays in the plugin as it is.`);
  const bytes = Buffer.byteLength(content);
  if (bytes > MAX_DRAFT_FILE_BYTES) throw new PluginDraftRefused(`${at} is ${bytes} bytes; Plugin Manager reads files of at most ${MAX_DRAFT_FILE_BYTES} bytes.`);
  return content;
}

/** What `run` does with a place, a refusal of the path named as `at`'s. */
async function placed<T>(at: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new PluginDraftRefused(`${at}: ${errorText(error)}`);
  }
}

/** `text` safe to print: control characters as `\u{…}`. */
const printable = (text: string) => text.replace(new RegExp(CONTROL.source, "gu"), (char) => `\\u{${char.codePointAt(0)!.toString(16)}}`);
