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
 * folder as `<name>-<version>.fsd-plugin.tgz`.
 */
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { create } from "tar";
import { zodToJsonSchema } from "zod-to-json-schema";
import { PLUGIN_KIT_DIR, PLUGIN_MANIFEST } from "@flow-state-dev/core/flow-state-dir";
import { listFiles, openRoot } from "@flow-state-dev/engine/folder";
import { run } from "@flow-state-dev/workspace";
import { withoutCredential } from "@flow-state-dev/workspace/internal";
import { TRUSTED_ONLY_MARK } from "../../trusted-only";
import { bundleEntry } from "../../ui/bundle-entry";
import { PLUGIN_BUNDLE, readPluginManifest, type PluginKit } from "./manifest";

/** The extension of a packed plugin, the file you send. */
export const PLUGIN_ARCHIVE_EXTENSION = ".fsd-plugin.tgz";

/** A plugin's own top-level entries that are never part of its tree: its repository, and installed packages. */
export const NOT_PACKED: ReadonlySet<string> = new Set([".git", "node_modules"]);

/**
 * Every file of the plugin at `dir`, OS droppings included: the set `treeHash`
 * hashes, which `pack` archives and `add` shows and installs.
 * @throws Error naming each link or unreadable entry.
 */
export async function pluginFiles(dir: string): Promise<readonly string[]> {
  await openRoot(dir, "plugin folder");
  const { files, refused } = await listFiles(dir, NOT_PACKED, { droppings: true });
  if (refused.length > 0) throw new Error(`${refused.map((entry) => entry.error.message).join("; ")} (${dir})`);
  return files;
}

/**
 * Pack the plugin at `dir` into `<outDir>/<name>-<version>.fsd-plugin.tgz`,
 * rebuilding `kit/bundle.mjs` and `plugin.json`'s `config` first when it has a
 * `kit/index.ts`.
 *
 * @throws Error when `plugin.json` does not read, the kit does not build or
 *   export a kit, or the folder holds a link.
 */
export async function packPlugin(dir: string, outDir: string): Promise<{ file: string; name: string; version: string }> {
  let manifest = readPluginManifest(dir, { range: false });
  if ((await pluginFiles(dir)).includes(`${PLUGIN_KIT_DIR}/index.ts`)) {
    await buildKit(dir);
    manifest = readPluginManifest(dir, { range: false });
  }
  const files = await pluginFiles(dir);
  const file = join(outDir, `${manifest.name}-${manifest.version}${PLUGIN_ARCHIVE_EXTENSION}`);
  await mkdir(outDir, { recursive: true });
  await create({ gzip: true, file, cwd: dir, portable: true, noMtime: true }, [...files]);
  return { file, name: manifest.name, version: manifest.version };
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

/** Build `kit/index.ts` into `kit/bundle.mjs`, and write `plugin.json`'s `config` from the kit it exports. */
async function buildKit(dir: string): Promise<void> {
  const outDir = await mkdtemp(join(tmpdir(), "fsd-plugin-pack-"));
  try {
    const built = await bundleEntry({ entry: join(dir, PLUGIN_KIT_DIR, "index.ts"), platform: "node", outDir });
    if (!built.ok) throw new Error(`the plugin's kit does not build: ${built.error}`);
    await copyFile(built.files.find((path) => path.endsWith(".js"))!, join(dir, PLUGIN_BUNDLE));
  } finally {
    await rm(outDir, { recursive: true, force: true });
  }
  const url = `${pathToFileURL(join(dir, PLUGIN_BUNDLE)).href}?v=${Date.now()}`;
  const kit = ((await import(url)) as { default?: PluginKit["kit"] }).default;
  if (typeof kit !== "function" || typeof kit.kitName !== "string") {
    throw new Error(`${join(dir, PLUGIN_KIT_DIR, "index.ts")}: its default export is not a kit. Export the kit's defineKit().`);
  }
  if (kit.configSchema === undefined) return;
  const manifestFile = join(dir, PLUGIN_MANIFEST);
  const manifest = JSON.parse(await readFile(manifestFile, "utf8")) as Record<string, unknown>;
  manifest.config = configJsonSchema(kit.configSchema);
  await writeFile(manifestFile, `${JSON.stringify(manifest, null, 2)}\n`);
}

/** A kit's `configSchema` as JSON Schema, each field marked `trustedOnly` carrying `"x-fsd-trustedOnly": true`. */
function configJsonSchema(schema: unknown): Record<string, unknown> {
  const { $schema: _draft, ...json } = zodToJsonSchema(schema as never, {
    target: "jsonSchema7",
    $refStrategy: "none",
    postProcess: (out, def) => ((def as Record<string, unknown> | undefined)?.[TRUSTED_ONLY_MARK] === true && out ? { ...out, [TRUSTED_ONLY_MARK]: true } : out),
  }) as Record<string, unknown>;
  return json;
}
