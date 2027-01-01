// FIX-3227 (ER-1, ER-2): stage, preview, Apply, and on, off, remove and export, for the guarded admin flow. FIX-3161: a draft as a third stage source.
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
 * is, less its installed libraries (`node_modules`), through pack's archive step with no rebuild,
 * and refuses a tree that no longer matches its enable. On of a plugin with libraries installs them
 * again from its lockfile, as add does. A change applies on the restart the operator approves.
 *
 * A third source is a **draft** Plugin Builder wrote, `data/.plugin-drafts/<name>/`:
 * staged by the operator's press, as an upload is. Its files are copied into a fresh slot, its kit
 * built there with `bundleEntry` confined to the copy (never `pack`'s `buildKit`, which imports
 * the bundle), and its code read for what it can reach (`plugin-reach`). Code the check can't read
 * refuses the stage and leaves the slot as it was; a draft never replaces a staged pack or git
 * plugin. Its preview shows each changed file's lines against the installed plugin of its name.
 * A fourth is a plugin of the **app's own checkout** (`stageOffered`), named by its name there.
 * `checkDraft` runs the same checks in a scratch folder and stages nothing, for Plugin Builder to
 * fix a draft before its card is shown.
 */
import { existsSync, readFileSync, rmSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, open, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { DATA_DIR, FLOW_STATE_DIR, PLUGIN_KIT_DIR, PLUGIN_MANIFEST, PLUGIN_MAX_BYTES, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { errorText, segmentNameProblem } from "@flow-state-dev/core/helpers";
import { readPluginTree as readGateTree } from "@flow-state-dev/engine/folder";
import { MAX_PATCH_CHARS } from "@flow-state-dev/workspace";
import { scratchDiff } from "@flow-state-dev/workspace/internal";
import { inside } from "../real-path";
import { dataFolder, resolveScopes, scopeFolderOf, startWhere } from "../scopes";
import { disablePlugin, forgetPlugin, readEnables, setPluginUpdates } from "../trust";
import { addPlugin, installedPlugins, resolvePluginDependencies, showLibraries } from "../host/plugins/add";
import { admittedRemote, checkPluginLimits, copyNoFollow, fetchPluginTree, inspectPluginTree, readPluginTree } from "../host/plugins/fetch-tree";
import type { InstalledPlugin, PlannedDependency, ResolvedDependencies } from "../host/plugins/dependencies";
import { readPluginIcon, shownPluginIcon } from "../host/plugins/icon";
import { PLUGIN_BUNDLE, pluginNeeds, readPluginManifest, type PluginManifest } from "../host/plugins/manifest";
import { copyOffered, offeredPlugins, offeredSource, pluginStandings, type PluginUpdates } from "../host/plugins/offered";
import { archiveName, archivePlugin, escapeControls, pluginFiles } from "../host/plugins/pack";
import { bundleEntry } from "../ui/bundle-entry";
import type { ReadFrom, SettingsScope, Where } from "../where";
import { PLUGIN_DRAFT_SOURCE_PREFIX, PLUGIN_PACK_EXTENSION, pluginReach, type AppliedAnswer, type DraftChange, type PluginReach, type PreviewAnswer, type TurnOnAnswer } from "./contract";
import { checkPluginReach, UnreadablePluginCode } from "./plugin-reach";

/** The preview slot's folder, under the folder scope's `data/`: a name no app's data folder can have. */
const SLOT = ".plugin-stage";
/** Where in the slot the staged tree is. */
const TREE = "tree";
/** Where in the slot the tree's source is noted, for its enable to record. */
const SOURCE_FILE = "source.json";
/** Where in the slot a staged draft's reach is written, beside its source. */
const REACH_FILE = "reach.json";
/** Where in the slot a preview fetches the plugins the staged one pulls in. */
const DEPENDENCIES = "dependencies";
/** Where in the slot a preview writes what it resolved: the scope it resolved for, and each planned dependency. */
const PLAN_FILE = "dependencies.json";
/** The drafts' folder, under the folder scope's `data/`: one folder per plugin Plugin Builder writes. */
const DRAFTS = ".plugin-drafts";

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

/**
 * Stage plugin `name` of the app's own checkout for `scope`: the files of it that ship, copied from
 * `folder`, the host's choice. `name` only picks one of the plugins there, so it is never a path.
 *
 * @throws PluginChangeRefused 404 for a plugin the folder doesn't hold, 400 for one that can't be installed here.
 */
export async function stageOffered(workingRoot: string, folder: string, name: string, scope: SettingsScope): Promise<string> {
  const plugin = (await offeredPlugins(folder)).find((entry) => entry.name === name);
  if (plugin === undefined) throw new PluginChangeRefused(`No plugin "${escapeControls(name)}" is offered here.`, 404);
  if (plugin.problem !== undefined) throw new PluginChangeRefused(`"${name}" can't be installed here: ${plugin.problem}`, 400);
  const source = offeredSource(name);
  const slot = await freshSlot(workingRoot);
  try {
    await copyOffered(plugin, join(slot, TREE));
    await writeFile(join(slot, SOURCE_FILE), JSON.stringify({ source, scope, checkout: folder }));
    return source;
  } catch (error) {
    sweepStage(workingRoot);
    throw new PluginChangeRefused(errorText(error), 400);
  }
}

/** The folder Plugin Builder's drafts are written in: `.flow-state/data/.plugin-drafts/`, outside `plugins/` and git. */
export function pluginDraftsDir(workingRoot: string): string {
  return join(workingRoot, FLOW_STATE_DIR, DATA_DIR, DRAFTS);
}

/**
 * Stage draft `name` (`data/.plugin-drafts/<name>/`) for `scope`: copy its files into a fresh
 * slot, build its kit there confined to the copy, and read its code for what it can reach. Nothing
 * of it is imported. The slot changes only once all of that passes, and never while it holds a
 * pack or a git plugin.
 *
 * @throws PluginChangeRefused 400 for a name no plugin can have, a manifest that doesn't read, a kit
 *   that doesn't build or reaches outside the draft, or code the reach check can't read; 404 for no
 *   such draft; 409 while a pack or a git plugin is staged.
 */
export async function stageDraft(workingRoot: string, name: string, scope: SettingsScope): Promise<string> {
  const draft = draftDir(workingRoot, name);
  const waiting = staged(workingRoot);
  if (waiting !== undefined && waiting.draft === undefined) {
    throw new PluginChangeRefused(`The plugin from ${waiting.source} is staged and waiting for its Apply on the Plugins screen, and a draft never replaces it. Apply it there, or restart to clear it, then show the change again.`, 409);
  }
  const source = `${PLUGIN_DRAFT_SOURCE_PREFIX}${name}`;
  dataFolder(workingRoot);
  const next = await mkdtemp(`${stageSlot(workingRoot)}-`);
  try {
    const reach = await buildDraft(draft, name, next);
    await writeFile(join(next, REACH_FILE), JSON.stringify(reach));
    await writeFile(join(next, SOURCE_FILE), JSON.stringify({ source, draft: name, scope }));
    sweepStage(workingRoot);
    await rename(next, stageSlot(workingRoot));
    return source;
  } finally {
    await rm(next, { recursive: true, force: true });
  }
}

/**
 * Run the checks {@link stageDraft} runs on draft `name`, in a scratch folder, and stage nothing:
 * the slot, and any card's preview of it, are left as they were. Nothing of the draft is imported.
 * What Plugin Builder calls before it ends a build, so a draft the stage would refuse is fixed
 * before the operator presses Show the change.
 *
 * @returns What the draft's code can reach, as the card will list it.
 * @throws PluginChangeRefused as {@link stageDraft} does, less its 409.
 */
export async function checkDraft(workingRoot: string, name: string): Promise<PluginReach> {
  const draft = draftDir(workingRoot, name);
  const scratch = await mkdtemp(join(tmpdir(), "fsd-plugin-draft-check-"));
  try {
    return await buildDraft(draft, name, scratch);
  } finally {
    await rm(scratch, { recursive: true, force: true });
  }
}

/** Draft `name`'s folder. @throws PluginChangeRefused 400 for a name no plugin can have, 404 for no such draft. */
function draftDir(workingRoot: string, name: string): string {
  const problem = segmentNameProblem(name);
  if (problem !== undefined) throw new PluginChangeRefused(`"${escapeControls(name)}" can't name a draft (${problem}).`, 400);
  const draft = join(pluginDraftsDir(workingRoot), name);
  if (!existsSync(draft)) throw new PluginChangeRefused(`No draft "${name}" is waiting: ask Plugin Builder for the change again.`, 404);
  return draft;
}

/**
 * Copy draft `name`'s files (at `draft`) into `into/tree`, check its manifest, build its kit
 * there confined to the copy, and read its code for what it can reach. Nothing is imported.
 *
 * @throws PluginChangeRefused 400 naming the first check the draft fails.
 */
async function buildDraft(draft: string, name: string, into: string): Promise<PluginReach> {
  const tree = join(into, TREE);
  let files: readonly string[];
  try {
    files = (await pluginFiles(draft)).filter((file) => file !== PLUGIN_BUNDLE);
    await checkPluginLimits(draft, files, `The draft "${name}"`);
  } catch (error) {
    throw new PluginChangeRefused(errorText(error).split(draft).join(`the draft "${name}"`), 400);
  }
  for (const file of files) await copyNoFollow(join(draft, file), join(tree, file));
  let named: string;
  try {
    const manifest = readPluginManifest(tree);
    named = manifest.name;
    if (manifest.flowState.icon !== undefined) readPluginIcon(tree, manifest.flowState.icon);
  } catch (error) {
    throw new PluginChangeRefused(`The draft's ${PLUGIN_MANIFEST}: ${errorText(error).split(tree).join(`the draft "${name}"`)}`, 400);
  }
  if (named !== name) throw new PluginChangeRefused(`The draft "${name}" must name itself "${name}" in its ${PLUGIN_MANIFEST}, so it can't stage over another plugin.`, 400);
  let metafile;
  if (files.includes(`${PLUGIN_KIT_DIR}/index.ts`)) {
    const out = join(into, "build");
    const built = await bundleEntry({ entry: join(tree, PLUGIN_KIT_DIR, "index.ts"), platform: "node", outDir: out, confine: tree });
    if (!built.ok) throw new PluginChangeRefused(`The draft's kit does not build: ${built.error}`, 400);
    await copyFile(built.files.find((path) => path.endsWith(".js"))!, join(tree, PLUGIN_BUNDLE));
    await rm(out, { recursive: true, force: true });
    metafile = built.metafile;
  }
  try {
    return await checkPluginReach(tree, files, metafile);
  } catch (error) {
    if (error instanceof UnreadablePluginCode) throw new PluginChangeRefused(error.message, 400);
    throw error;
  }
}

/** What the slot holds: the tree, its source, for a draft its name and scope, and for a plugin of the app's own checkout that folder and its scope; `undefined` when nothing is staged. */
function staged(workingRoot: string): { tree: string; source: string; draft?: string; checkout?: string; scope?: SettingsScope } | undefined {
  const slot = stageSlot(workingRoot);
  const tree = join(slot, TREE);
  if (!existsSync(tree) || !existsSync(join(slot, SOURCE_FILE))) return undefined;
  try {
    const { source, draft, checkout, scope } = JSON.parse(readFileSync(join(slot, SOURCE_FILE), "utf8")) as { source?: unknown; draft?: unknown; checkout?: unknown; scope?: unknown };
    if (typeof source !== "string") return undefined;
    if (scope !== "user" && scope !== "folder") return { tree, source };
    return { tree, source, scope, ...(typeof draft === "string" ? { draft } : {}), ...(typeof checkout === "string" ? { checkout } : {}) };
  } catch {
    return undefined;
  }
}

const NOTHING_STAGED = "Nothing is staged: upload a plugin pack, or stage a git address, first.";

/** The staged tree as `add` shows it, or why it can't be applied. */
export async function previewStage(from: ReadFrom, updates?: PluginUpdates): Promise<PreviewAnswer> {
  const slot = staged(from.workingRoot);
  if (slot === undefined) return { ok: false, reason: NOTHING_STAGED };
  try {
    // Previewed for the scope it is applied in: a draft's own, else the folder, where a plugin that reads working-root files is applied.
    const { files, workingRootFiles, hash, manifest } = await inspectPluginTree(slot.tree, "The staged plugin", workingRootFor(from, slot.scope ?? "folder"));
    const start = startWhere(from.workingRoot, from.principals);
    const replaces: { user?: string; folder?: string } = {};
    for (const { path, scope } of resolveScopes(start)) {
      const enabled = (await readEnables(path))[manifest.name];
      if (enabled !== undefined) replaces[scope] = enabled.hash;
    }
    const scope = slot.scope ?? "folder";
    const resolved = await stageDependencies(start, manifest, scope);
    const shown = await showLibraries({ tree: slot.tree, files, hash, manifest, label: "The staged plugin" }, resolved.dependencies, { workingRoot: from.workingRoot, scope });
    const icon = shownPluginIcon(slot.tree, manifest.flowState.icon);
    const answer = {
      ok: true as const,
      name: manifest.name,
      version: manifest.version,
      ...(icon === undefined ? {} : { icon }),
      ...(manifest.flowState.keys === undefined ? {} : { keys: manifest.flowState.keys }),
      files: [...files],
      workingRootFiles: [...workingRootFiles],
      hash,
      source: slot.source,
      replaces,
      ...(shown.dependencies.length === 0
        ? {}
        : {
            dependencies: shown.dependencies.map(({ path: _path, libraries, scriptsAllowed, ...dependency }) => ({
              ...dependency,
              files: [...dependency.files],
              pulledInBy: [...dependency.pulledInBy],
              ...(libraries.length === 0 ? {} : { libraries: [...libraries] }),
              ...(scriptsAllowed ? { scriptsAllowed: true as const } : {}),
            })),
          }),
      ...(resolved.waiting.length === 0 ? {} : { waiting: resolved.waiting.map((entry) => ({ ...entry })) }),
      ...(shown.libraries.length === 0 ? {} : { libraries: [...shown.libraries] }),
      ...(shown.scriptsAllowed ? { scriptsAllowed: true as const } : {}),
      safeMode: shown.safeMode,
    };
    if (slot.checkout !== undefined && updates !== undefined) {
      const replacesChanges = (await pluginStandings(from, from.principals ?? "single", updates)).get(`${scope}/${manifest.name}`)?.changed === true;
      return { ...answer, offered: { scope, replacesChanges } };
    }
    if (slot.draft === undefined || slot.scope === undefined) return answer;
    const reach = pluginReach.parse(JSON.parse(await readFile(join(stageSlot(from.workingRoot), REACH_FILE), "utf8")));
    const scopePath = scopeFolderOf(from, slot.scope);
    const baseDir = scopePath === undefined ? undefined : join(scopePath, PLUGINS_DIR, manifest.name);
    // Only the diff's base, being replaced: read it, don't judge it.
    const base = baseDir !== undefined && existsSync(baseDir) ? await readPluginTree(baseDir, `"${manifest.name}"`, workingRootFor(from, slot.scope)) : undefined;
    const changes = await draftChanges(slot.tree, files, baseDir, base?.files ?? []);
    return { ...answer, draft: { name: slot.draft, scope: slot.scope, base: base?.hash ?? null, changes, reach } };
  } catch (error) {
    return { ok: false, reason: errorText(error) };
  }
}

/**
 * Resolve what the staged plugin (`manifest`) pulls in for a `scope` install, counting the plugins
 * the start `where` names reads, fetching each tree into the slot's `dependencies/` (emptied
 * first), and write the plan Apply installs from.
 */
async function stageDependencies(where: Where, manifest: PluginManifest, scope: SettingsScope): Promise<ResolvedDependencies> {
  const slot = stageSlot(where.workingRoot);
  const work = join(slot, DEPENDENCIES);
  await rm(work, { recursive: true, force: true });
  await rm(join(slot, PLAN_FILE), { force: true });
  const resolved = await resolvePluginDependencies(manifest, { where, scope, work });
  await writeFile(join(slot, PLAN_FILE), JSON.stringify({ scope, dependencies: resolved.dependencies }));
  return resolved;
}

/**
 * The plan the last preview wrote for `scope`, once each dependency's hash is the one in
 * `hashes`, the hashes the operator approved, in the preview's order; none when it pulled in none.
 *
 * @throws Error when the preview resolved for another scope, or the hashes aren't the preview's.
 */
function stagedPlan(workingRoot: string, scope: SettingsScope, hashes: readonly string[]): PlannedDependency[] {
  const slot = stageSlot(workingRoot);
  const file = join(slot, PLAN_FILE);
  const plan = existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as { scope: SettingsScope; dependencies: PlannedDependency[] }) : { scope, dependencies: [] };
  if (plan.dependencies.length > 0 && plan.scope !== scope) {
    throw new Error(`The preview resolved what the plugin pulls in for the ${plan.scope} scope, not the ${scope} scope. Preview it again.`);
  }
  if (plan.dependencies.length !== hashes.length || plan.dependencies.some((dependency, at) => dependency.hash !== hashes[at])) {
    throw new Error("The plugins it pulls in aren't the ones its preview showed. Preview it again.");
  }
  // Only trees the preview fetched into this slot: a plan is the host's own file, and is held to it.
  const fetched = join(slot, DEPENDENCIES);
  for (const dependency of plan.dependencies) {
    if (dependency.tree !== undefined && !inside(fetched, dependency.tree)) throw new Error("The staged plan names a tree outside its slot. Preview it again.");
  }
  return plan.dependencies;
}

/**
 * Each file of the staged draft at `tree` that differs from the installed plugin at `baseDir`
 * (`baseFiles` its files; none when nothing is installed): its unified diff from git on copies in
 * a scratch folder, cut at the workspace's patch cap. Which files changed, and how, comes from
 * git's `-z` name listing, so a binary or empty file is listed and a name is never quoted; the
 * patches are read line by line, so no diff is too large to preview. The kit's bundle, which the
 * host built, is folded: listed, marked, and its lines not drawn.
 */
async function draftChanges(tree: string, files: readonly string[], baseDir: string | undefined, baseFiles: readonly string[]): Promise<DraftChange[]> {
  const root = await mkdtemp(join(tmpdir(), "fsd-plugin-draft-diff-"));
  try {
    const copy = async (dir: string, list: readonly string[], into: string) => {
      await mkdir(join(root, into), { recursive: true });
      for (const file of list) if (file !== PLUGIN_BUNDLE) await copyNoFollow(join(dir, file), join(root, into, file));
    };
    await copy(tree, files, "draft");
    if (baseDir !== undefined) await copy(baseDir, baseFiles, "installed");
    else await mkdir(join(root, "installed"));
    const args = ["--no-prefix", "--", "installed", "draft"];
    // `-z` name-status: `<A|D|M>\0<side>/<path>\0`, in the order the patches follow.
    const fields = (await scratchDiff(root, ["--name-status", "-z", ...args])).split("\0");
    const changes: DraftChange[] = [];
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const named = fields[i + 1]!;
      const status = fields[i] === "A" ? "added" : fields[i] === "D" ? "removed" : "modified";
      changes.push({ path: named.slice(named.indexOf("/") + 1), status, patch: "", cut: false, builtHere: false });
    }
    let at = -1;
    let inHunk = false;
    await scratchDiff(root, args, (line) => {
      if (line.startsWith("diff --git ")) {
        at++;
        inHunk = false;
        return;
      }
      const change = changes[at];
      if (change === undefined || change.cut) return;
      if (!inHunk && line.startsWith("@@")) inHunk = true;
      if (!inHunk && !line.startsWith("Binary files")) return;
      const patch = change.patch === "" ? line : `${change.patch}\n${line}`;
      changes[at] = patch.length > MAX_PATCH_CHARS ? { ...change, patch: patch.slice(0, MAX_PATCH_CHARS), cut: true } : { ...change, patch };
    });
    if (files.includes(PLUGIN_BUNDLE)) {
      const before = baseDir !== undefined && baseFiles.includes(PLUGIN_BUNDLE) ? await readFile(join(baseDir, PLUGIN_BUNDLE)) : undefined;
      const after = await readFile(join(tree, PLUGIN_BUNDLE));
      if (before === undefined || !before.equals(after)) changes.push({ path: PLUGIN_BUNDLE, status: before === undefined ? "added" : "modified", patch: "", cut: false, builtHere: true });
    } else if (baseFiles.includes(PLUGIN_BUNDLE)) {
      changes.push({ path: PLUGIN_BUNDLE, status: "removed", patch: "", cut: false, builtHere: true });
    }
    return changes.sort((a, b) => a.path.localeCompare(b.path));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
}

/**
 * Install and enable the staged tree in `scope` through `addPlugin`, only while it hashes to
 * `hash`, with each plugin its preview showed it pulling in, only while each hashes to its hash in
 * `dependencies`; the slot is emptied once they are. Each plugin in `scripts` has its script switch
 * on: its libraries' install scripts run with safe mode on. A restart applies it.
 *
 * @throws Error when nothing is staged, the tree changed since its preview, or `addPlugin` refuses.
 */
export async function applyStage(from: ReadFrom, principals: Principals, hash: string, scope: SettingsScope, dependencies: readonly string[] = [], scripts: readonly string[] = []): Promise<AppliedAnswer> {
  const slot = staged(from.workingRoot);
  if (slot === undefined) throw new Error(NOTHING_STAGED);
  const planned = stagedPlan(from.workingRoot, scope, dependencies);
  const added = await addPlugin({ folder: slot.tree, hash, source: slot.source, ...(slot.checkout === undefined ? {} : { checkout: slot.checkout }), dependencies: planned }, { workingRoot: from.workingRoot, scope, principals, allow: () => ({ scripts }) });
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
 * enable the tree through `addPlugin` only while it still hashes to `hash`. One that a failed
 * restart had updated from `updates`' folder is recorded as the install from there that it is.
 *
 * @throws Error as {@link installed} does, or when the tree changed since it was shown, or its
 *   `package.json` names another plugin.
 */
export async function turnOn(from: ReadFrom, principals: Principals, scope: SettingsScope, name: string, hash: string | undefined, updates?: PluginUpdates): Promise<TurnOnAnswer> {
  const dir = installed(from, principals, scope, name);
  if (hash === undefined) {
    const shown = await inspectPluginTree(dir, `"${name}"`, workingRootFor(from, scope));
    if (shown.manifest.name !== name) throw new Error(`plugins/${name}/${PLUGIN_MANIFEST} names "${shown.manifest.name}", not "${name}".`);
    const icon = shownPluginIcon(dir, shown.manifest.flowState.icon);
    return { enabled: false, name, ...(icon === undefined ? {} : { icon }), ...(shown.manifest.flowState.keys === undefined ? {} : { keys: shown.manifest.flowState.keys }), files: [...shown.files], workingRootFiles: [...shown.workingRootFiles], hash: shown.hash };
  }
  let files: readonly string[] = [];
  let workingRootFiles: readonly string[] = [];
  const undone = updates !== undefined && (await pluginStandings(from, principals, updates)).get(`${scope}/${name}`)?.update?.why === "undone";
  const added = await addPlugin(
    { folder: dir, hash, ...(undone ? { source: offeredSource(name), checkout: updates.folder } : {}) },
    {
      workingRoot: from.workingRoot,
      scope,
      principals,
      allow: (shown) => {
        if (shown.name !== name) throw new Error(`plugins/${name}/${PLUGIN_MANIFEST} names "${shown.name}", not "${name}".`);
        files = shown.files;
        workingRootFiles = shown.workingRootFiles;
        return true;
      },
    },
  );
  // The hash enabled: the installed tree's, its libraries included, when it has any.
  return { enabled: true, name, files: [...files], workingRootFiles: [...workingRootFiles], hash: added.added ? added.hash : hash };
}

/** The working root a plugin in `scope` reads named files of: the read's, in the folder scope only. */
function workingRootFor(from: ReadFrom, scope: SettingsScope): { workingRoot: string | undefined } {
  return { workingRoot: scope === "folder" ? from.workingRoot : undefined };
}

/**
 * Drop plugin `name`'s enable in `scope`; its files stay. One linked in developer mode is unlinked:
 * its source folder is its author's, and is left as it is.
 *
 * @throws Error as {@link installed} does, for a plugin that isn't linked.
 */
export async function turnOff(from: ReadFrom, principals: Principals, scope: SettingsScope, name: string): Promise<void> {
  const scopePath = scopeFolderOf(from, scope);
  const enable = scopePath === undefined || segmentNameProblem(name) !== undefined ? undefined : (await readEnables(scopePath))[name];
  if (enable?.developer === undefined) installed(from, principals, scope, name);
  else if (scope === "user" && principals === "multi") throw new Error("Plugins in your own folder are not yet on shared servers: this server reads no person's own folder.");
  await disablePlugin(from, scope, name);
}

/** Turn installed plugin `name`'s automatic updates on or off. @throws Error as {@link installed} does. */
export async function setUpdates(from: ReadFrom, principals: Principals, scope: SettingsScope, name: string, on: boolean): Promise<void> {
  installed(from, principals, scope, name);
  await setPluginUpdates(from, scope, name, on);
}

/**
 * What turning plugin `name` off or removing it does to the others, as its card names it: each
 * enabled plugin that stops loading with it (needing it, or a plugin that does), and each plugin
 * the remove offers too, one `add` pulled in only as a dependency of `name` that nothing else
 * installed needs, on or off. A plugin added on its own, or a folder dependency, is never offered.
 *
 * @param all The plugins installed in every scope, as `installedPlugins` reads them: read here
 *   when absent, so a caller asking for many plugins reads them once.
 */
export async function removalOffer(from: ReadFrom, scope: SettingsScope, name: string, all?: readonly InstalledPlugin[]): Promise<{ stopsLoading: string[]; offers: string[] }> {
  all ??= await installedPlugins(startWhere(from.workingRoot, from.principals), "folder");
  const needs = (plugin: InstalledPlugin) => (plugin.manifest === undefined ? [] : pluginNeeds(plugin.manifest).map((need) => need.name));
  const others = all.filter((plugin) => !(plugin.name === name && plugin.scope === scope));
  const enabled = others.filter((plugin) => plugin.enabled !== undefined);
  const stopsLoading = new Set<string>();
  for (let grew = true; grew; ) {
    grew = false;
    for (const plugin of enabled) {
      if (stopsLoading.has(plugin.name) || !needs(plugin).some((need) => need === name || stopsLoading.has(need))) continue;
      stopsLoading.add(plugin.name);
      grew = true;
    }
  }
  const self = all.find((plugin) => plugin.name === name && plugin.scope === scope);
  const offers = (self === undefined ? [] : needs(self)).filter((need) => {
    const dependency = all.find((plugin) => plugin.name === need && plugin.scope === scope);
    if (dependency?.enabled?.pulledInBy === undefined) return false;
    // Every other plugin installed counts, on or off: one turned off still needs it when it is turned on again.
    return !others.some((plugin) => plugin.name !== need && needs(plugin).includes(need));
  });
  return { stopsLoading: [...stopsLoading].sort(), offers };
}

/**
 * Drop plugin `name`'s enable in `scope`, then delete its folder, and the same for each of
 * `alsoRemove`, which must be plugins {@link removalOffer} offers with it.
 *
 * @throws Error as {@link installed} does, or naming a plugin in `alsoRemove` that isn't offered, before anything changes.
 */
export async function removePlugin(from: ReadFrom, principals: Principals, scope: SettingsScope, name: string, alsoRemove: readonly string[] = []): Promise<void> {
  const dir = installed(from, principals, scope, name);
  if (alsoRemove.length > 0) {
    const { offers } = await removalOffer(from, scope, name);
    const refused = alsoRemove.find((other) => !offers.includes(other));
    if (refused !== undefined) throw new Error(`"${escapeControls(refused)}" isn't offered with "${name}": only a plugin add pulled in for it, which nothing else installed needs, is removed with it.`);
  }
  const dirs = [dir, ...alsoRemove.map((other) => installed(from, principals, scope, other))];
  for (const plugin of [name, ...alsoRemove]) await forgetPlugin(from, scope, plugin);
  for (const folder of dirs) await rm(folder, { recursive: true, force: true });
}

/**
 * Plugin `name`'s enabled tree in `scope`, archived as it is less its installed libraries: pack's
 * archive step with no rebuild, so the archive added in another folder shows the same hash, and
 * nothing installed is touched.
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
  let installedHash: string;
  try {
    const at = workingRootFor(from, scope);
    shown = await inspectPluginTree(dir, `"${name}"`, at);
    // The enable is of the installed tree, its libraries included, and the working-root files it reads, as the gate reads it;
    // the archive is the tree as fetched, without them.
    installedHash = (await readGateTree(dir, at.workingRoot === undefined ? {} : { workingRoot: at.workingRoot })).hash;
  } catch (error) {
    throw new PluginChangeRefused(errorText(error), 409);
  }
  if (installedHash !== enabled.hash) {
    throw new PluginChangeRefused(`"${name}"'s files changed since it was enabled (it hashes to ${installedHash}, enabled at ${enabled.hash}), so it isn't exported.`, 409);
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
