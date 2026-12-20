// FIX-3173 (epic FIX-3166).
/**
 * `pack` and `share`: a plugin folder into one archive a friend adds.
 *
 * `pack` always rebuilds the kit first: `kit/index.ts`, with every file it
 * imports, into `kit/bundle.mjs` through `bundleEntry` (platform `node`, the
 * host libraries and the plugin's plugin dependencies left as imports), so the bundle is part of the tree `add` shows,
 * hashes and enables, and `add` never builds or runs anything. It writes
 * `package.json` → `flowState.config` from the kit's `configSchema` (`kitConfigJson`),
 * and drops a `config` for a kit that takes none: the start refuses one that
 * disagrees with its kit. Then it archives the files `package.json` → `files`
 * names (every file when it names none, `node_modules` never) as
 * `<name>-<version>.fsd-plugin`. A source folder still on `plugin.json` is moved
 * into `package.json` first.
 */
import { existsSync } from "node:fs";
import { copyFile, lstat, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import picomatch from "picomatch";
import { create } from "tar";
import { PLUGIN_KIT_DIR, PLUGIN_MANIFEST } from "@flow-state-dev/core/flow-state-dir";
import { listFiles, openRoot } from "@flow-state-dev/engine/folder";
import { run } from "@flow-state-dev/workspace";
import { withoutCredential } from "@flow-state-dev/workspace/internal";
import { PLUGIN_PACK_EXTENSION } from "../../admin/contract";
import { bundleEntry } from "../../ui/bundle-entry";
import { HOST_PACKAGE, PLUGIN_BUNDLE, RETIRED_PLUGIN_MANIFEST, importKit, kitConfigJson, markedKitUrl, pluginNeeds, readPluginManifest, type PluginManifest } from "./manifest";

/** A plugin's own top-level entries that are never part of its tree: its repository, and installed packages. */
export const NOT_PACKED: ReadonlySet<string> = new Set([".git", "node_modules"]);

/**
 * A character a terminal acts on rather than shows: C0 controls, DEL, C1
 * controls, and the bidi overrides and isolates. A path holding one could
 * redraw the listing `add` asks about, hiding the files the operator allows.
 */
// eslint-disable-next-line no-control-regex
const TERMINAL_CONTROL = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/u;

/**
 * Every file of the plugin at `dir`, OS droppings included and packed archives
 * (`*.fsd-plugin`) left out: the set `pack` archives and `add` shows,
 * hashes and installs, so an installed plugin's `treeHash` is the hash shown.
 * @throws Error naming each link or unreadable entry, and each path holding a
 *   terminal control character (escaped).
 */
export async function pluginFiles(dir: string): Promise<readonly string[]> {
  await openRoot(dir, "plugin folder");
  const { files: listed, refused } = await listFiles(dir, NOT_PACKED, { droppings: true });
  if (refused.length > 0) throw new Error(`${refused.map((entry) => entry.error.message).join("; ")} (${dir})`);
  // FIX-3238: `--out` defaults to the folder packed, so an earlier archive is often in it; it is never part of the tree.
  const files = listed.filter((file) => !file.endsWith(PLUGIN_PACK_EXTENSION));
  // Refused here, the one listing both an archive and a clone pass through, so no such name is ever shown or enabled.
  const controlled = files.filter((file) => TERMINAL_CONTROL.test(file));
  if (controlled.length > 0) {
    throw new Error(`${controlled.map((file) => `"${escapeControls(file)}"`).join(", ")}: a plugin's paths hold no control or bidi characters (${dir})`);
  }
  return files;
}

/** `text` with each terminal control character written as `\xHH`, or `\uHHHH` above 0xFF: safe to print. */
export function escapeControls(text: string): string {
  return text.replace(new RegExp(TERMINAL_CONTROL.source, "gu"), (char) => {
    const code = char.codePointAt(0)!;
    return code <= 0xff ? `\\x${code.toString(16).padStart(2, "0")}` : `\\u${code.toString(16).toUpperCase().padStart(4, "0")}`;
  });
}

/**
 * Pack the plugin at `dir` into `<outDir>/<name>-<version>.fsd-plugin`,
 * moving a `plugin.json` into `package.json` first, and rebuilding `kit/bundle.mjs`
 * and `package.json` → `flowState.config` when it has a `kit/index.ts`. Only the files
 * `package.json` → `files` names are archived, when it names any, and `package.json` always.
 *
 * @throws Error when `package.json` does not read, the kit does not build or
 *   export a kit, a `flowState.required` file is one `files` leaves out, or the folder holds a link.
 */
export async function packPlugin(dir: string, outDir: string): Promise<{ file: string; name: string; version: string; moved?: string }> {
  const moved = await moveRetiredManifest(dir);
  let manifest = readPluginManifest(dir, { range: false });
  // Listed once, before the rebuild: it rewrites `package.json` and writes only the bundle, which joins the list if it is new.
  let files = await pluginFiles(dir);
  if (files.includes(`${PLUGIN_KIT_DIR}/index.ts`)) {
    await buildKit(dir, manifest);
    manifest = readPluginManifest(dir, { range: false });
    if (!files.includes(PLUGIN_BUNDLE)) files = [...files, PLUGIN_BUNDLE].sort();
  }
  files = shippedFiles(files, manifest);
  const file = join(outDir, archiveName(manifest));
  await mkdir(outDir, { recursive: true });
  await archivePlugin(dir, files, file);
  return { file, name: manifest.name, version: manifest.version, ...(moved === undefined ? {} : { moved }) };
}

/**
 * The `files` of a plugin that ship: those `manifest.files` names (a file, a folder's files, or a
 * glob), as npm reads that field, and `package.json` always; every file when it names none.
 *
 * @throws Error naming a negated entry, the kit's bundle when it is left out (the kit would not
 *   load), or each `flowState.required` file it leaves out (the plugin would not fill).
 */
function shippedFiles(files: readonly string[], manifest: PluginManifest): readonly string[] {
  if (manifest.files === undefined) return files;
  // A subset of npm's field: no negated entries (npm applies them in order), and README or LICENSE ship only when named.
  const negated = manifest.files.filter((entry) => normalEntry(entry).startsWith("!"));
  if (negated.length > 0) {
    throw new Error(`${negated.map((entry) => `"${entry}"`).join(", ")} in package.json's "files" is a negated entry, which pack does not read. Name the files to ship instead.`);
  }
  const matchers = manifest.files.map((entry) => {
    const path = normalEntry(entry);
    // A glob matches a dotfile only when it names one, as npm's does: `*` never ships `.npmrc`.
    const glob = picomatch(path, { nonegate: true, dot: path.split("/").some((segment) => segment.startsWith(".")) });
    return (file: string) => file === path || file.startsWith(`${path}/`) || glob(file);
  });
  const shipped = files.filter((file) => file === PLUGIN_MANIFEST || matchers.some((matches) => matches(file)));
  if (files.includes(PLUGIN_BUNDLE) && !shipped.includes(PLUGIN_BUNDLE)) {
    throw new Error(`"${PLUGIN_BUNDLE}" is the plugin's kit, and package.json's "files" leaves it out: the kit would not load. Add it to "files".`);
  }
  const left = (manifest.flowState.required ?? []).filter((file) => !shipped.includes(file));
  if (left.length > 0) {
    throw new Error(
      `${left.map((file) => `"${file}"`).join(", ")} ${left.length === 1 ? "is" : "are"} in flowState.required, and package.json's "files" leaves ${left.length === 1 ? "it" : "them"} out. Add ${left.length === 1 ? "it" : "them"} to "files", or drop ${left.length === 1 ? "it" : "them"} from "required".`,
    );
  }
  return shipped;
}

/** A `files` entry as pack matches it: no leading `./`, no trailing `/`. */
function normalEntry(entry: string): string {
  return entry.replace(/^\.\//, "").replace(/\/+$/, "");
}

/**
 * Move a source folder's `plugin.json` into its `package.json` (made when there is none), then
 * delete it: name, version and description at the top, the host range into
 * `peerDependencies["@flow-state-dev/core"]`, `required` and `config` under `flowState`. The
 * author's other `package.json` keys stay. Only pack moves it; the start refuses a `plugin.json`.
 *
 * @returns What was moved, for the person packing; `undefined` when there was no `plugin.json`.
 * @throws Error naming `plugin.json` or `package.json` when either does not read as an object.
 */
async function moveRetiredManifest(dir: string): Promise<string | undefined> {
  const retiredFile = join(dir, RETIRED_PLUGIN_MANIFEST);
  const retired = await readObject(retiredFile);
  if (retired === undefined) return undefined;
  const manifestFile = join(dir, PLUGIN_MANIFEST);
  const existing = (await readObject(manifestFile)) ?? {};
  const host = (retired.host as Record<string, unknown> | undefined)?.["flow-state-dev"];
  const flowState = { ...(existing.flowState as Record<string, unknown> | undefined) };
  if (retired.required !== undefined) flowState.required = retired.required;
  if (retired.config !== undefined) flowState.config = retired.config;
  const moved: Record<string, unknown> = {
    ...existing,
    name: retired.name,
    version: retired.version,
    ...(retired.description === undefined ? {} : { description: retired.description }),
    peerDependencies: { ...(existing.peerDependencies as Record<string, unknown> | undefined), ...(host === undefined ? {} : { [HOST_PACKAGE]: host }) },
    flowState,
  };
  await writeFile(manifestFile, `${JSON.stringify(moved, null, 2)}\n`);
  await rm(retiredFile);
  return `Moved ${RETIRED_PLUGIN_MANIFEST} into ${PLUGIN_MANIFEST}: its host range is peerDependencies["${HOST_PACKAGE}"], and required and config are under "flowState". ${RETIRED_PLUGIN_MANIFEST} is deleted.`;
}

/** The JSON object in `file`; `undefined` when there is no file. @throws Error naming the file when it is a link or isn't a JSON object. */
async function readObject(file: string): Promise<Record<string, unknown> | undefined> {
  let text: string;
  try {
    // The move runs before the listing refuses links: a link here must not be read or written through.
    if ((await lstat(file)).isSymbolicLink()) throw new Error(`${file} is a link: a plugin's manifest is a regular file in its folder.`);
    text = await readFile(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch (error) {
    throw new Error(`${file} does not read: ${(error as Error).message}`);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) throw new Error(`${file} does not read: it is not a JSON object.`);
  return value as Record<string, unknown>;
}

/** The file name a plugin is packed and exported as: `<name>-<version>.fsd-plugin`. */
export function archiveName(manifest: { readonly name: string; readonly version: string }): string {
  return `${manifest.name}-${manifest.version}${PLUGIN_PACK_EXTENSION}`;
}

/**
 * Pack's archive step alone: `files` of the plugin at `dir`, as they are, into `file`. Nothing is
 * built or rewritten, so an export of an installed plugin added elsewhere enables the same hash.
 */
export async function archivePlugin(dir: string, files: readonly string[], file: string): Promise<void> {
  await create({ gzip: true, file, cwd: dir, portable: true, noMtime: true }, [...files]);
}

/**
 * Pack the plugin at `dir` and name the ways to add it: the archive, and the
 * folder's git remote (`origin`, any credential removed) when it is a
 * repository with one. Uploads nothing.
 */
export async function sharePlugin(dir: string, outDir: string): Promise<{ file: string; remote?: string; moved?: string }> {
  const { file, moved } = await packPlugin(dir, outDir);
  const remote = await run("git", ["-c", "core.hooksPath=/dev/null", "config", "--get", "remote.origin.url"], {
    cwd: dir,
    timeoutMs: 10_000,
  }).then(
    (out) => out.stdout.trim(),
    () => "",
  );
  return { file, ...(remote === "" ? {} : { remote: withoutCredential(remote) }), ...(moved === undefined ? {} : { moved }) };
}

/**
 * Each plugin dependency `manifest` names, as node resolves it from `from` (a file of the plugin
 * that needs it): its URL marked as its plugin's, with the map of its own dependencies, resolved
 * from it the same way, as the start marks an installed one. A dependency node doesn't find, or one
 * already among `visiting` (a loop, which the start refuses by name), is left out: an import of it
 * is refused when the kit loads, naming it.
 */
function authoredNeeds(from: string, manifest: PluginManifest, visiting: readonly string[]): Record<string, string> {
  const resolveFrom = createRequire(from);
  const needs: Record<string, string> = {};
  for (const { name } of pluginNeeds(manifest)) {
    if (visiting.includes(name)) continue;
    let resolved: string;
    try {
      resolved = resolveFrom.resolve(name);
    } catch {
      continue;
    }
    const own = owningManifest(resolved);
    needs[name] = markedKitUrl(pathToFileURL(resolved).href, name, own === undefined ? {} : authoredNeeds(resolved, own, [...visiting, name]));
  }
  return needs;
}

/** The plugin manifest of the package `file` is in: the nearest `package.json` above it; `undefined` when that isn't a plugin's. */
function owningManifest(file: string): PluginManifest | undefined {
  for (let at = dirname(file); ; at = dirname(at)) {
    if (existsSync(join(at, PLUGIN_MANIFEST))) {
      try {
        return readPluginManifest(at, { range: false });
      } catch {
        return undefined;
      }
    }
    if (dirname(at) === at) return undefined;
  }
}

/**
 * Build plugin `name`'s `kit/index.ts` into `kit/bundle.mjs`, and write `package.json` → `flowState.config` from the kit it exports.
 * Each plugin dependency stays an import, never a bundled copy (the host supplies its gated kit at load); to read the
 * kit here, an import of one resolves to the copy the author's `npm install` put in the folder.
 */
async function buildKit(dir: string, plugin: PluginManifest): Promise<void> {
  const { name } = plugin;
  const dependencies = pluginNeeds(plugin).map((need) => need.name);
  const outDir = await mkdtemp(join(tmpdir(), "fsd-plugin-pack-"));
  try {
    const built = await bundleEntry({ entry: join(dir, PLUGIN_KIT_DIR, "index.ts"), platform: "node", outDir, external: dependencies });
    if (!built.ok) throw new Error(`the plugin's kit does not build: ${built.error}`);
    await copyFile(built.files.find((path) => path.endsWith(".js"))!, join(dir, PLUGIN_BUNDLE));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
  const needs = authoredNeeds(join(dir, PLUGIN_MANIFEST), plugin, [name]);
  const kit = await importKit(markedKitUrl(`${pathToFileURL(join(dir, PLUGIN_BUNDLE)).href}?v=${Date.now()}`, name, needs), name, join(dir, PLUGIN_KIT_DIR, "index.ts"));
  const manifestFile = join(dir, PLUGIN_MANIFEST);
  // Round-trip the author's keys (scripts, devDependencies…): do not parse through the manifest schema, which drops them.
  const manifest = JSON.parse(await readFile(manifestFile, "utf8")) as { flowState: Record<string, unknown> };
  // The start refuses a `config` that isn't the kit's, so a kit with none drops one written by hand.
  const config = kitConfigJson(kit.configSchema);
  if (config === undefined) {
    if (!("config" in manifest.flowState)) return;
    delete manifest.flowState.config;
  } else manifest.flowState.config = config;
  await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
}
