// FIX-3173 (epic FIX-3166).
/**
 * `pack` and `share`: a plugin folder into one archive a friend adds.
 *
 * `pack` always rebuilds the kit first: `kit/index.ts`, with every file it
 * imports, into `kit/bundle.mjs` through `bundleEntry` (platform `node`, the
 * host libraries left out), so the bundle is part of the tree `add` shows,
 * hashes and enables, and `add` never builds or runs anything. It writes
 * `plugin.json`'s `config` from the kit's `configSchema`, as JSON Schema,
 * each `trustedOnly` field marked `"x-fsd-trustedOnly": true`, so a settings
 * page labels it without loading the plugin's code. Then it archives the
 * folder as `<name>-<version>.fsd-plugin`.
 */
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { create } from "tar";
import { PLUGIN_KIT_DIR, PLUGIN_MANIFEST } from "@flow-state-dev/core/flow-state-dir";
import { inlinedJsonSchema } from "@flow-state-dev/core/internal";
import { listFiles, openRoot } from "@flow-state-dev/engine/folder";
import { run } from "@flow-state-dev/workspace";
import { withoutCredential } from "@flow-state-dev/workspace/internal";
import { TRUSTED_ONLY_MARK } from "@flow-state-dev/contracts/types/suspension";
import { PLUGIN_PACK_EXTENSION } from "../../admin/contract";
import { bundleEntry } from "../../ui/bundle-entry";
import { PLUGIN_BUNDLE, importKit, readPluginManifest } from "./manifest";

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
  refuseControls(files, dir);
  return files;
}

/**
 * Refuse `files` (paths under `dir`) when any holds a terminal control or bidi character, naming
 * each, escaped: a plugin's own files, and the working-root files `add` shows beside them.
 *
 * @throws Error naming each such path.
 */
export function refuseControls(files: readonly string[], dir: string): void {
  const controlled = files.filter((file) => TERMINAL_CONTROL.test(file));
  if (controlled.length > 0) {
    throw new Error(`${controlled.map((file) => `"${escapeControls(file)}"`).join(", ")}: a plugin's paths hold no control or bidi characters (${dir})`);
  }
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
 * rebuilding `kit/bundle.mjs` and `plugin.json`'s `config` first when it has a
 * `kit/index.ts`.
 *
 * @throws Error when `plugin.json` does not read, the kit does not build or
 *   export a kit, or the folder holds a link.
 */
export async function packPlugin(dir: string, outDir: string): Promise<{ file: string; name: string; version: string }> {
  let manifest = readPluginManifest(dir, { range: false });
  // Listed once, before the rebuild: it rewrites `plugin.json` and writes only the bundle, which joins the list if it is new.
  let files = await pluginFiles(dir);
  if (files.includes(`${PLUGIN_KIT_DIR}/index.ts`)) {
    await buildKit(dir, manifest.name);
    manifest = readPluginManifest(dir, { range: false });
    if (!files.includes(PLUGIN_BUNDLE)) files = [...files, PLUGIN_BUNDLE].sort();
  }
  const file = join(outDir, archiveName(manifest));
  await mkdir(outDir, { recursive: true });
  await archivePlugin(dir, files, file);
  return { file, name: manifest.name, version: manifest.version };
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
export async function sharePlugin(dir: string, outDir: string): Promise<{ file: string; remote?: string }> {
  const { file } = await packPlugin(dir, outDir);
  const remote = await run("git", ["-c", "core.hooksPath=/dev/null", "config", "--get", "remote.origin.url"], {
    cwd: dir,
    timeoutMs: 10_000,
  }).then(
    (out) => out.stdout.trim(),
    () => "",
  );
  return remote === "" ? { file } : { file, remote: withoutCredential(remote) };
}

/** Build plugin `name`'s `kit/index.ts` into `kit/bundle.mjs`, and write `plugin.json`'s `config` from the kit it exports. */
async function buildKit(dir: string, name: string): Promise<void> {
  const outDir = await mkdtemp(join(tmpdir(), "fsd-plugin-pack-"));
  try {
    const built = await bundleEntry({ entry: join(dir, PLUGIN_KIT_DIR, "index.ts"), platform: "node", outDir });
    if (!built.ok) throw new Error(`the plugin's kit does not build: ${built.error}`);
    await copyFile(built.files.find((path) => path.endsWith(".js"))!, join(dir, PLUGIN_BUNDLE));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
  const kit = await importKit(`${pathToFileURL(join(dir, PLUGIN_BUNDLE)).href}?v=${Date.now()}`, name, join(dir, PLUGIN_KIT_DIR, "index.ts"));
  if (kit.configSchema === undefined) return;
  const manifestFile = join(dir, PLUGIN_MANIFEST);
  const manifest = JSON.parse(await readFile(manifestFile, "utf8")) as Record<string, unknown>;
  // Each field marked `trustedOnly` carries `"x-fsd-trustedOnly": true`, so a settings page labels it without loading the plugin's code.
  const { $schema: _draft, ...config } = inlinedJsonSchema(kit.configSchema as never, {
    extend: (def) => ((def as Record<string, unknown> | undefined)?.[TRUSTED_ONLY_MARK] === true ? { [TRUSTED_ONLY_MARK]: true } : undefined),
  });
  manifest.config = config;
  await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
}
