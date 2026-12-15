// FIX-3227 (ER-1, ER-2): stage, preview, Apply, and on, off, remove and export, for the guarded admin flow.
/**
 * The plugin changes the app kit's guarded admin flow and its routes make.
 *
 * A plugin comes in through the folder's one **preview slot**,
 * `.flow-state/data/.plugin-stage/`, outside `plugins/`, which no start reads:
 * a pack's bytes (the upload route, capped while read) or, on a server that is
 * this machine's own, a git address. **Preview** shows the staged tree as
 * `add` shows it: its files, its hash, its name, and the hash it replaces.
 * **Apply** hands the staged folder to `addPlugin` as a staged source named by
 * that hash, so a tree changed since its preview is refused, and empties the
 * slot. Each start sweeps a slot an earlier one left.
 *
 * **On** shows an installed plugin's tree again and, named by its hash then,
 * enables it through `addPlugin` too; **off** drops its enable; **remove**
 * drops it, then deletes its folder. **Export** archives the enabled tree as it
 * is, through pack's archive step with no rebuild, and refuses a tree that no
 * longer matches its enable. A change applies on the restart the operator approves.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { mkdir, mkdtemp, open, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DATA_DIR, FLOW_STATE_DIR, PLUGIN_MAX_BYTES, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { errorText, segmentNameProblem } from "@flow-state-dev/core/helpers";
import { dataFolder, resolveScopes, scopeFolderOf } from "../scopes";
import { disablePlugin, readEnables } from "../trust";
import { addPlugin, admittedRemote, fetchPluginTree, inspectPluginTree } from "../host/plugins/add";
import { archiveName, archivePlugin, escapeControls } from "../host/plugins/pack";
import type { ReadFrom, SettingsScope } from "../where";
import { PLUGIN_PACK_EXTENSION, type AppliedAnswer, type PreviewAnswer, type TurnOnAnswer } from "./contract";

/** The preview slot's folder, under the folder scope's `data/`: a name no app's data folder can have. */
const SLOT = ".plugin-stage";
/** Where in the slot the staged tree is. */
const TREE = "tree";
/** Where in the slot the tree's source is noted, for its enable to record. */
const SOURCE_FILE = "source.json";

/** Whether the host serves one person or many: `addPlugin` refuses the user scope on many. */
type Principals = "single" | "multi";

/** A refusal with the HTTP status a route answers it with. */
export class PluginChangeRefused extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
    this.name = "PluginChangeRefused";
  }
}

/** The folder's one preview slot. */
export function stageSlot(workingRoot: string): string {
  return join(workingRoot, FLOW_STATE_DIR, DATA_DIR, SLOT);
}

/** Empty the folder's preview slot: each start does, so a slot an earlier start left is never applied. */
export function sweepStage(workingRoot: string): void {
  rmSync(stageSlot(workingRoot), { recursive: true, force: true });
}

/** The slot, emptied and made, in a `data/` that git ignores. */
async function freshSlot(workingRoot: string): Promise<string> {
  sweepStage(workingRoot);
  dataFolder(workingRoot);
  const slot = stageSlot(workingRoot);
  await mkdir(slot, { recursive: true, mode: 0o700 });
  return slot;
}

/**
 * Stage a pack from `body`, its bytes, named `name` (the file it came from). Reading stops past
 * `PLUGIN_MAX_BYTES`, and the partial file is deleted; the archive is then extracted, confined,
 * into the slot. An archive is always bytes sent here, never an address the server fetches.
 *
 * @throws PluginChangeRefused 413 past the cap; 400 when the bytes aren't a plugin archive.
 */
export async function stageUpload(workingRoot: string, body: ReadableStream<Uint8Array> | null, name: string): Promise<string> {
  const source = packLabel(name);
  const slot = await freshSlot(workingRoot);
  const archive = join(slot, `upload${PLUGIN_PACK_EXTENSION}`);
  try {
    await writeCapped(body, archive, PLUGIN_MAX_BYTES);
    try {
      await fetchPluginTree({ kind: "archive", file: archive }, slot, join(slot, TREE));
    } catch (error) {
      throw new PluginChangeRefused(errorText(error), 400);
    }
    await rm(archive, { force: true });
    await writeFile(join(slot, SOURCE_FILE), JSON.stringify({ source }));
    return source;
  } catch (error) {
    sweepStage(workingRoot);
    throw error;
  }
}

/**
 * Stage the plugin at git address `remote`: an `https` or `ssh` remote only (the shape check refuses
 * one carrying a credential), judged by its shape before anything runs, cloned with the byte cap applied while its objects arrive.
 *
 * @throws Error for a remote `add` doesn't admit, or a clone that fails or passes the cap.
 */
export async function stageGit(workingRoot: string, remote: string): Promise<string> {
  const admitted = admittedRemote(remote);
  if ("refused" in admitted) throw new Error(admitted.refused);
  const slot = await freshSlot(workingRoot);
  try {
    const source = await fetchPluginTree({ kind: "git", ...admitted }, slot, join(slot, TREE));
    await writeFile(join(slot, SOURCE_FILE), JSON.stringify({ source }));
    return source;
  } catch (error) {
    sweepStage(workingRoot);
    throw error;
  }
}

/** What the slot holds: the tree and its source, or `undefined` when nothing is staged. */
function staged(workingRoot: string): { tree: string; source: string } | undefined {
  const slot = stageSlot(workingRoot);
  const tree = join(slot, TREE);
  if (!existsSync(tree) || !existsSync(join(slot, SOURCE_FILE))) return undefined;
  try {
    const { source } = JSON.parse(readFileSync(join(slot, SOURCE_FILE), "utf8")) as { source?: unknown };
    return typeof source === "string" ? { tree, source } : undefined;
  } catch {
    return undefined;
  }
}

const NOTHING_STAGED = "Nothing is staged: upload a plugin pack, or stage a git address, first.";

/** The staged tree as `add` shows it, or why it can't be applied. */
export async function previewStage(from: ReadFrom): Promise<PreviewAnswer> {
  const slot = staged(from.workingRoot);
  if (slot === undefined) return { ok: false, reason: NOTHING_STAGED };
  try {
    // Previewed for the folder scope, where a plugin that reads working-root files is applied.
    const { files, workingRootFiles, hash, manifest } = await inspectPluginTree(slot.tree, "The staged plugin", { workingRoot: from.workingRoot });
    const replaces: { user?: string; folder?: string } = {};
    for (const { path, scope } of resolveScopes(from)) {
      const enabled = (await readEnables(path))[manifest.name];
      if (enabled !== undefined) replaces[scope] = enabled.hash;
    }
    return { ok: true, name: manifest.name, version: manifest.version, files: [...files], workingRootFiles: [...workingRootFiles], hash, source: slot.source, replaces };
  } catch (error) {
    return { ok: false, reason: errorText(error) };
  }
}

/**
 * Install and enable the staged tree in `scope` through `addPlugin`, only while it hashes to
 * `hash`; the slot is emptied once it is. A restart applies it.
 *
 * @throws Error when nothing is staged, the tree changed since its preview, or `addPlugin` refuses.
 */
export async function applyStage(from: ReadFrom, principals: Principals, hash: string, scope: SettingsScope): Promise<AppliedAnswer> {
  const slot = staged(from.workingRoot);
  if (slot === undefined) throw new Error(NOTHING_STAGED);
  const added = await addPlugin({ folder: slot.tree, hash, source: slot.source }, { workingRoot: from.workingRoot, scope, principals, allow: () => true });
  if (!added.added) throw new Error("The staged plugin wasn't added.");
  sweepStage(from.workingRoot);
  return { ok: true, name: added.name, hash: added.hash, scope };
}

/**
 * An installed plugin's folder in `scope`, once the change is one this read may make there.
 *
 * @throws Error for a name no plugin has, the user scope on a server for many, an untrusted
 *   folder, or a plugin not installed there.
 */
function installed(from: ReadFrom, principals: Principals, scope: SettingsScope, name: string): string {
  const problem = segmentNameProblem(name);
  if (problem !== undefined) throw new Error(`"${escapeControls(name)}" can't name a plugin (${problem}).`);
  if (scope === "user" && principals === "multi") throw new Error("Plugins in your own folder are not yet on shared servers: this server reads no person's own folder.");
  const scopePath = scopeFolderOf(from, scope);
  if (scopePath === undefined) throw new Error(`This read has no ${scope} scope.`);
  if (scope === "folder" && !from.trust.trusted) throw new Error(`${scopePath} is not a trusted folder, so its plugins can't be changed. Trust it with \`init\` first.`);
  const dir = join(scopePath, PLUGINS_DIR, name);
  if (!existsSync(dir)) throw new Error(`No plugin "${name}" is installed in the ${scope} scope.`);
  return dir;
}

/**
 * Turn plugin `name` on. Without `hash`, show its tree as it is now and enable nothing; with it,
 * enable the tree through `addPlugin` only while it still hashes to `hash`.
 *
 * @throws Error as {@link installed} does, or when the tree changed since it was shown, or its
 *   `plugin.json` names another plugin.
 */
export async function turnOn(from: ReadFrom, principals: Principals, scope: SettingsScope, name: string, hash: string | undefined): Promise<TurnOnAnswer> {
  const dir = installed(from, principals, scope, name);
  if (hash === undefined) {
    const shown = await inspectPluginTree(dir, `"${name}"`, workingRootFor(from, scope));
    if (shown.manifest.name !== name) throw new Error(`plugins/${name}/plugin.json names "${shown.manifest.name}", not "${name}".`);
    return { enabled: false, name, files: [...shown.files], workingRootFiles: [...shown.workingRootFiles], hash: shown.hash };
  }
  let files: readonly string[] = [];
  let workingRootFiles: readonly string[] = [];
  await addPlugin(
    { folder: dir, hash },
    {
      workingRoot: from.workingRoot,
      scope,
      principals,
      allow: (shown) => {
        if (shown.name !== name) throw new Error(`plugins/${name}/plugin.json names "${shown.name}", not "${name}".`);
        files = shown.files;
        workingRootFiles = shown.workingRootFiles;
        return true;
      },
    },
  );
  return { enabled: true, name, files: [...files], workingRootFiles: [...workingRootFiles], hash };
}

/** The working root a plugin in `scope` reads named files of: the read's, in the folder scope only. */
function workingRootFor(from: ReadFrom, scope: SettingsScope): { workingRoot: string | undefined } {
  return { workingRoot: scope === "folder" ? from.workingRoot : undefined };
}

/** Drop plugin `name`'s enable in `scope`; its files stay. @throws Error as {@link installed} does. */
export async function turnOff(from: ReadFrom, principals: Principals, scope: SettingsScope, name: string): Promise<void> {
  installed(from, principals, scope, name);
  await disablePlugin(from, scope, name);
}

/** Drop plugin `name`'s enable in `scope`, then delete its folder. @throws Error as {@link installed} does. */
export async function removePlugin(from: ReadFrom, principals: Principals, scope: SettingsScope, name: string): Promise<void> {
  const dir = installed(from, principals, scope, name);
  await disablePlugin(from, scope, name);
  await rm(dir, { recursive: true, force: true });
}

/**
 * Plugin `name`'s enabled tree in `scope`, archived as it is: pack's archive step with no rebuild,
 * so the archive added in another folder enables the same hash, and nothing installed is touched.
 *
 * @throws PluginChangeRefused 404 for a plugin not enabled there; 409 when its tree no longer
 *   matches its enable; 400 for a name or scope that can't be exported.
 */
export async function exportPlugin(from: ReadFrom, principals: Principals, scope: SettingsScope, name: string): Promise<{ fileName: string; bytes: Buffer }> {
  let dir: string;
  try {
    dir = installed(from, principals, scope, name);
  } catch (error) {
    throw new PluginChangeRefused(errorText(error), 404);
  }
  const enabled = (await readEnables(scopeFolderOf(from, scope)!))[name];
  if (enabled === undefined) throw new PluginChangeRefused(`"${name}" isn't enabled in the ${scope} scope, so there is no enabled tree to export.`, 404);
  let shown;
  try {
    shown = await inspectPluginTree(dir, `"${name}"`, workingRootFor(from, scope));
  } catch (error) {
    throw new PluginChangeRefused(errorText(error), 409);
  }
  if (shown.hash !== enabled.hash) {
    throw new PluginChangeRefused(`"${name}"'s files changed since it was enabled (it hashes to ${shown.hash}, enabled at ${enabled.hash}), so it isn't exported.`, 409);
  }
  const work = await mkdtemp(join(tmpdir(), "fsd-plugin-export-"));
  try {
    const fileName = archiveName(shown.manifest);
    const file = join(work, fileName);
    await archivePlugin(dir, shown.files, file);
    return { fileName, bytes: await readFile(file) };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/** The pack's file name as its enable records it: its last path part, no controls, at most 200 characters. */
function packLabel(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? "";
  const label = escapeControls(base).slice(0, 200);
  return label === "" ? `upload${PLUGIN_PACK_EXTENSION}` : label;
}

/**
 * Write `body` to `file` (made here, 0600), stopping once more than `max` bytes have arrived:
 * the reading is cancelled and the partial file deleted.
 *
 * @throws PluginChangeRefused 413 past `max`; 400 with no body.
 */
async function writeCapped(body: ReadableStream<Uint8Array> | null, file: string, max: number): Promise<void> {
  if (body === null) throw new PluginChangeRefused("Send the plugin pack's bytes as the request's body.", 400);
  const handle = await open(file, "wx", 0o600);
  const reader = body.getReader();
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > max) {
        await reader.cancel().catch(() => {});
        throw new PluginChangeRefused(`A plugin pack is at most ${max / 1024 / 1024} MB; this one is larger, so none of it is kept.`, 413);
      }
      await handle.write(value);
    }
  } catch (error) {
    await handle.close();
    await rm(file, { force: true });
    throw error;
  }
  await handle.close();
}
