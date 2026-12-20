// FIX-3173 (epic FIX-3166).
/**
 * `add`: a plugin from an archive file or a git remote, enabled by the hash of
 * exactly the tree the person allowed.
 *
 * In order, and nothing later runs when an earlier step refuses:
 *
 * 1. **The source's shape.** A path ending `.fsd-plugin` is an archive (a pack). A staged
 *    tree ({@link StagedPlugin}, the app's Apply and Turn on) names the hash it must
 *    hash to. Anything
 *    else is a git remote, judged by `checkRemoteShape` and then admitted only as
 *    `https` or `ssh`: a leading `-`, a `<name>::` helper, `file://`, a bare path and
 *    `http` are refused as strings, before any process starts.
 * 2. **Trust.** Into the folder scope only when the folder is trusted; the user
 *    scope needs none. `enablePlugin` refuses an untrusted folder too, at write time.
 * 3. **Fetch** into a temp folder: the archive extracted confined (regular files
 *    and folders only, no `..`, at most 20 MB and 2,000 files), a shallow clone
 *    whose objects are capped at 20 MB while they arrive and whose tree is sized
 *    before it is checked out, or a staged tree copied; then `.git` and
 *    `node_modules` are dropped, as `pack` never ships them.
 * 4. **Inspect** the tree: no link, the limits, `package.json` reads and its host
 *    range holds, and a `kit/` carries its built `kit/bundle.mjs`.
 * 5. **Resolve** the plugins it needs that this app lacks (`dependencies`): each fetched once,
 *    an npm package from the registry through the public-URL guard, a Git one cloned at its ref
 *    from a public host with none of the host's credentials, and each inspected as in step 4.
 * 6. **Show** the tree and its hash (and the hash it replaces), with every tree it pulls in, each
 *    with its hash, to one `allow`.
 * 7. **On allow**, stage exactly the listed files of each tree, swap them in for
 *    `<scope>/plugins/<name>/` and record every hash in one write, with where each tree came from
 *    and, for a dependency, who pulled it in; the copies they replace are deleted only then, and
 *    all are put back if any of those steps fails: all of the set is enabled, or none.
 *
 * `add` never builds or runs a plugin's code: it shows and enables bytes.
 */
import { createHash } from "node:crypto";
import { constants, existsSync } from "node:fs";
import { copyFile, cp, lstat, mkdir, mkdtemp, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { isIP } from "node:net";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { extract, list } from "tar";
import { DATA_DIR, PLUGIN_KIT_DIR, PLUGIN_MAX_BYTES, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { errorText } from "@flow-state-dev/core/helpers";
import { hashFiles } from "@flow-state-dev/engine/folder";
import { run } from "@flow-state-dev/workspace";
import {
  HOST_REMOTE_PASS,
  NO_HOST_CONFIG,
  checkRemoteShape,
  fetchValidated,
  isPublicIp,
  normalizeHostname,
  readCredentialHelpers,
  remoteCallConfig,
  resolvePublicAddresses,
  withoutCredential,
} from "@flow-state-dev/workspace/internal";
import { resolveScopes } from "../../scopes";
import { enablePlugins, readEnables, resolveTrust, type PluginEnableWrite } from "../../trust";
import type { FolderTrust } from "../../where";
import { resolveDependencies, type DependencyFetchers, type InstalledPlugin, type PlannedDependency, type PluginDependency, type ResolvedDependencies } from "./dependencies";
import { hostNpm, installLibraries, readLibraries, safeModeOn, type LibraryPlan, type PluginLibrary } from "./libraries";
import { PLUGIN_BUNDLE, readPluginManifest, type PluginManifest } from "./manifest";
import { PLUGIN_PACK_EXTENSION } from "../../admin/contract";
import { NOT_PACKED, pluginFiles } from "./pack";

/** The most files a plugin may hold; its bytes are capped by `PLUGIN_MAX_BYTES`. */
const MAX_PLUGIN_FILES = 2000;
/** The longest a clone may take. */
const CLONE_TIMEOUT_MS = 120_000;
/** The registry plugin dependencies come from, unless `add`'s caller names another. */
const PLUGIN_REGISTRY = "https://registry.npmjs.org";
/**
 * Test-only: a registry on loopback (`http://127.0.0.1:<port>`), a test's own server, named in the
 * environment of the process that runs the host: the registry when `add`'s caller names none, and
 * the one loopback address a registry fetch reaches. Never read from a file, a plugin or a request.
 */
const TEST_LOOPBACK_REGISTRY = "FSD_TEST_ONLY_LOOPBACK_PLUGIN_REGISTRY";
/** Test-only: the loopback Git host (`127.0.0.1:<port>`) a plugin dependency may be cloned from, named as {@link TEST_LOOPBACK_REGISTRY} is. */
const TEST_LOOPBACK_GIT = "FSD_TEST_ONLY_LOOPBACK_PLUGIN_GIT";
/** The most bytes a registry's metadata for one package may be. */
const MAX_PACKUMENT_BYTES = 16 * 1024 * 1024;

/**
 * A tree already on this machine, staged by the app's Apply or the folder of an installed plugin
 * Turn on re-enables: `add` copies it, and installs it only while the copy hashes to `hash`.
 * Never a path a request names: the host chooses `folder`.
 */
export interface StagedPlugin {
  readonly folder: string;
  /** The hash the tree was shown with: a copy that hashes to anything else is refused. */
  readonly hash: string;
  /** Where the tree came from, recorded with its enable; absent records none. */
  readonly source?: string;
  /**
   * The plugins it pulls in, as a preview resolved and showed them, each tree (`tree`) staged on
   * this machine too: installed only while each still hashes to its shown hash. Absent: none, and
   * none is resolved, as for Turn on, where the gate says what a plugin still needs.
   */
  readonly dependencies?: readonly PlannedDependency[];
}

/** A source `add` fetches from: an archive file, or an admitted git remote. */
export type PluginSource = { readonly kind: "archive"; readonly file: string } | { readonly kind: "git"; readonly url: string; readonly scheme: "https" | "ssh" };

/** What `add` shows before it enables anything. */
export interface PluginShown {
  readonly name: string;
  readonly version: string;
  /** Every file in the tree, as the walk lists it. */
  readonly files: readonly string[];
  /** The tree's hash: what is enabled. */
  readonly hash: string;
  /** Where it would land. */
  readonly path: string;
  /** The hash of the plugin by this name already there, which it replaces. */
  readonly replaces?: string;
  /** Every plugin it pulls in that this app lacks or has off, each installed or turned on with it, on the same allow. */
  readonly dependencies: readonly DependencyShown[];
  /** Each folder dependency that isn't installed and on here: the plugin won't load until it is. */
  readonly waiting: ResolvedDependencies["waiting"];
  /** The libraries its lockfile installs after the allow, each marked when it carries an install script; none without `dependencies`. */
  readonly libraries: readonly PluginLibrary[];
  /** Whether its install scripts were allowed for this same tree before: the switch's position, stored in its enable. */
  readonly scriptsAllowed: boolean;
  /** Whether safe mode is on: install scripts run only for a plugin whose switch the allow turns on. Off: they run for every plugin. */
  readonly safeMode: boolean;
}

/**
 * A yes that also turns on the card's script switch for some plugins: `scripts` names each plugin
 * (the one added, or one it pulls in) whose libraries' install scripts may run. `true` alone turns
 * on only the switches already stored for the same trees.
 */
export interface PluginAllow {
  readonly scripts: readonly string[];
}

/** One plugin a plugin pulls in, as `add` shows it. */
export interface DependencyShown {
  readonly name: string;
  readonly version: string;
  /** Its files; a copy that is only turned on lists the files it has. */
  readonly files: readonly string[];
  /** The tree's hash: what is enabled. */
  readonly hash: string;
  readonly path: string;
  /** Where its tree comes from (`npm:<name>@<version>`, or its Git address and ref); absent for an installed copy turned on. */
  readonly source?: string;
  /** The enabled hash of the copy it replaces. */
  readonly replaces?: string;
  /** Whether it is a copy already installed that the allow only turns on. */
  readonly turnsOn: boolean;
  /** The plugins in this add that need it. */
  readonly pulledInBy: readonly string[];
  /** The libraries its lockfile installs after the allow, as {@link PluginShown.libraries}. */
  readonly libraries: readonly PluginLibrary[];
  /** As {@link PluginShown.scriptsAllowed}. */
  readonly scriptsAllowed: boolean;
}

/** Where `add` writes, and who allows it. */
export interface AddPluginOptions {
  /** The folder the app is opened on; its `.flow-state/` is the folder scope. */
  readonly workingRoot: string;
  /** `"folder"` (default): the working root's `.flow-state/`, which must be trusted. `"user"`: the host user's own. */
  readonly scope?: "folder" | "user";
  /**
   * Whether the host serves one person (`"single"`) or many (`"multi"`). Named by
   * every caller: on `"multi"` the user scope is refused, since no person's own
   * folder is read yet.
   */
  readonly principals: "single" | "multi";
  /**
   * Shown the tree and its hash, and every tree it pulls in; `true` enables them all, and a
   * {@link PluginAllow} does too, with the script switch on for the plugins it names.
   */
  readonly allow: (shown: PluginShown) => boolean | PluginAllow | Promise<boolean | PluginAllow>;
  /**
   * The registry plugin dependencies and libraries come from: `registry.npmjs.org` unless named.
   * Only ever this option, never an `.npmrc`: no npm config or credential is read or sent.
   */
  readonly registry?: string;
}

/**
 * Add the plugin at `source` (an archive file, or an `https` or `ssh` git
 * remote) to a scope, once `allow` says yes to the tree it shows.
 *
 * @throws Error when the user scope is asked for on a server for many people,
 *   the source's shape is refused, the folder scope is not trusted, the fetch
 *   fails, or the tree breaks a rule (each named).
 */
export async function addPlugin(source: string | StagedPlugin, options: AddPluginOptions): Promise<{ added: false } | { added: true; name: string; hash: string; path: string }> {
  const scope = options.scope ?? "folder";
  // A server for many reads no person's own folder yet: a plugin added there would fill nothing.
  if (scope === "user" && options.principals === "multi") {
    throw new Error("Adding to your own folder is not yet on shared servers: this server reads no person's own folder, so the plugin would fill nothing. Add it to the folder everyone shares, with --scope folder.");
  }
  const from = typeof source === "string" ? sourceOf(source) : undefined;
  const label = typeof source === "string" ? source : "The staged tree";
  const scopePath = resolveScopes({ workingRoot: options.workingRoot }).find((entry) => entry.scope === scope)!.path;
  const trust = await resolveTrust(options.workingRoot, []);
  if (scope === "folder" && !trust.trusted) {
    throw new Error(`${scopePath} is not trusted, so no plugin is added to it. Run \`init\` to trust the folder, then add again.`);
  }
  const work = await mkdtemp(join(tmpdir(), "fsd-plugin-add-"));
  try {
    const tree = join(work, "tree");
    let recorded: string | undefined;
    if (from === undefined) {
      const staged = source as StagedPlugin;
      // A copy, so what is hashed below is what is installed, whatever happens to the staged folder meanwhile.
      await cp(staged.folder, tree, { recursive: true, verbatimSymlinks: true });
      for (const name of NOT_PACKED) await rm(join(tree, name), { recursive: true, force: true });
      recorded = staged.source;
    } else {
      recorded = await fetchPluginTree(from, work, tree);
    }
    const { files, hash, manifest } = await inspectPluginTree(tree, label);
    if (from === undefined && hash !== (source as StagedPlugin).hash) {
      throw new Error(`The staged tree changed since its preview: it hashes to ${hash} now, not ${(source as StagedPlugin).hash}. Preview it again.`);
    }
    const resolved =
      from === undefined
        ? await stagedDependencies((source as StagedPlugin).dependencies ?? [], work)
        : await resolvePluginDependencies(manifest, { workingRoot: options.workingRoot, scope, work: join(work, "dependencies"), ...(options.registry === undefined ? {} : { registry: options.registry }) });
    const path = join(scopePath, PLUGINS_DIR, manifest.name);
    const enabled = (await readEnables(scopePath))[manifest.name];
    const registry = options.registry ?? defaultRegistry();
    const libraries = await showLibraries({ tree, files, hash, manifest, label }, resolved.dependencies, { workingRoot: options.workingRoot, scope, registry });
    const shown: PluginShown = {
      name: manifest.name,
      version: manifest.version,
      files,
      hash,
      path,
      ...(enabled ? { replaces: enabled.hash } : {}),
      dependencies: libraries.dependencies,
      waiting: resolved.waiting,
      libraries: libraries.libraries,
      scriptsAllowed: libraries.scriptsAllowed,
      safeMode: libraries.safeMode,
    };
    const answer = await options.allow(shown);
    if (answer === false) return { added: false };
    const { plans, safeMode } = libraries;
    const switched = new Set(answer === true ? [shown, ...shown.dependencies].filter((tree) => tree.scriptsAllowed).map((tree) => tree.name) : answer.scripts);
    const entries: SetEntry[] = [...resolved.dependencies, { name: manifest.name, scope, tree, files, hash, path, ...(recorded === undefined ? {} : { source: recorded }) }];
    // After the yes, never before: each tree with libraries is installed in a copy, scripts per its switch or safe mode,
    // and enabled at the installed tree's hash.
    const installed: SetEntry[] = [];
    for (const entry of entries) {
      if (plans.get(entry.name) === undefined) {
        installed.push(entry);
        continue;
      }
      const label = `"${entry.name}"`;
      const done = await installLibraries({ tree: entry.tree ?? entry.path, files: entry.files, hash: entry.hash }, { work, label, registry, scripts: !safeMode || switched.has(entry.name) });
      installed.push({ ...entry, ...done, ...(switched.has(entry.name) ? { scripts: entry.hash } : {}) });
    }
    await installPluginSet(installed, { workingRoot: options.workingRoot, trust });
    return { added: true, name: manifest.name, hash: installed.at(-1)!.hash, path };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * The plugins `manifest`'s plugin needs that a `scope` add to the folder at `workingRoot` would
 * install or turn on, each fetched tree written under `work` (made here), and the folder
 * dependencies it waits on: what `add` shows, and what the Plugins page's preview shows.
 *
 * @throws Error as `resolveDependencies` does, or naming a fetch that fails or breaks a rule.
 */
export async function resolvePluginDependencies(
  manifest: PluginManifest,
  { workingRoot, scope, work, registry = defaultRegistry() }: { readonly workingRoot: string; readonly scope: "user" | "folder"; readonly work: string; readonly registry?: string },
): Promise<ResolvedDependencies> {
  const scopePath = resolveScopes({ workingRoot }).find((entry) => entry.scope === scope)!.path;
  return resolveDependencies(manifest, scope, join(scopePath, PLUGINS_DIR), await installedPlugins(workingRoot, scope), dependencyFetchers(work, registry));
}

/**
 * What the lockfiles of a plugin (`top`, its shown tree) and of each of `dependencies` install, as
 * the card shows it: read, with every address checked, before anything runs. Each tree's plan by
 * name, for the install after the yes; whether safe mode is on; and the switch each tree's enable
 * stored for the same tree.
 *
 * @throws Error as `readLibraries` does, on a host with no npm when a tree has libraries, or for a
 *   lockfile address that is neither the registry's host nor a public Git host.
 */
export async function showLibraries(
  top: { readonly tree: string; readonly files: readonly string[]; readonly hash: string; readonly manifest: PluginManifest; readonly label: string },
  dependencies: readonly PlannedDependency[],
  { workingRoot, scope, registry = defaultRegistry() }: { readonly workingRoot: string; readonly scope: "user" | "folder"; readonly registry?: string },
): Promise<{ plans: Map<string, LibraryPlan | undefined>; libraries: readonly PluginLibrary[]; scriptsAllowed: boolean; safeMode: boolean; dependencies: DependencyShown[] }> {
  const plans = new Map<string, LibraryPlan | undefined>();
  plans.set(top.manifest.name, await librariesOf(top.tree, top.files, top.label, registry, top.manifest));
  for (const dependency of dependencies) plans.set(dependency.name, await librariesOf(dependency.tree ?? dependency.path, dependency.files, `"${dependency.name}"`, registry));
  const allowed = await scriptsAllowedBefore(workingRoot, scope, [{ name: top.manifest.name, hash: top.hash }, ...dependencies]);
  return {
    plans,
    libraries: plans.get(top.manifest.name)?.libraries ?? [],
    scriptsAllowed: allowed.has(top.manifest.name),
    safeMode: safeModeOn(),
    dependencies: dependencies.map((dependency) => ({ ...dependencyShown(dependency), libraries: plans.get(dependency.name)?.libraries ?? [], scriptsAllowed: allowed.has(dependency.name) })),
  };
}

/** A planned dependency as the allow shows it, less what its lockfile installs. */
function dependencyShown(dependency: PlannedDependency): Omit<DependencyShown, "libraries" | "scriptsAllowed"> {
  return {
    name: dependency.name,
    version: dependency.version,
    files: dependency.files,
    hash: dependency.hash,
    path: dependency.path,
    ...(dependency.source === undefined ? {} : { source: dependency.source }),
    ...(dependency.replaces === undefined ? {} : { replaces: dependency.replaces }),
    turnsOn: dependency.tree === undefined,
    pulledInBy: dependency.pulledInBy,
  };
}

/**
 * The plugins installed where a plugin added to `scope` would read them: the user scope's, and for
 * a folder-scope add the folder's too, each with its `package.json` (when it reads) and its enable;
 * one linked in developer mode at its source folder.
 */
export async function installedPlugins(workingRoot: string, scope: "user" | "folder"): Promise<InstalledPlugin[]> {
  const found: InstalledPlugin[] = [];
  for (const entry of resolveScopes({ workingRoot })) {
    if (scope === "user" && entry.scope !== "user") continue;
    const enables = await readEnables(entry.path);
    let names: string[];
    try {
      names = (await readdir(join(entry.path, PLUGINS_DIR), { withFileTypes: true })).filter((dirent) => dirent.isDirectory()).map((dirent) => dirent.name);
    } catch {
      names = [];
    }
    // A plugin linked in developer mode is installed where its source folder is.
    const linked = Object.entries(enables).flatMap(([name, enable]) => (enable.developer === undefined || names.includes(name) ? [] : [name]));
    for (const name of [...names, ...linked].sort()) {
      const path = Object.hasOwn(enables, name) && enables[name]!.developer !== undefined && !names.includes(name) ? enables[name]!.developer! : join(entry.path, PLUGINS_DIR, name);
      let manifest: PluginManifest | undefined;
      try {
        manifest = readPluginManifest(path, { range: false });
      } catch {
        manifest = undefined;
      }
      const enabled = Object.hasOwn(enables, name) ? enables[name] : undefined;
      found.push({ name, scope: entry.scope, path, ...(manifest === undefined ? {} : { manifest }), ...(enabled === undefined ? {} : { enabled }) });
    }
  }
  return found;
}

/**
 * A preview's planned dependencies, each staged tree copied into `work` and inspected again, and
 * each installed copy it turns on inspected where it is: refused unless each still hashes to the
 * hash shown.
 *
 * @throws Error naming the first tree whose hash changed since its preview.
 */
async function stagedDependencies(dependencies: readonly PlannedDependency[], work: string): Promise<ResolvedDependencies> {
  const checked: PlannedDependency[] = [];
  for (const dependency of dependencies) {
    let tree = dependency.tree;
    if (tree !== undefined) {
      const copy = join(work, "staged-dependencies", dependency.name);
      await cp(tree, copy, { recursive: true, verbatimSymlinks: true });
      tree = copy;
    }
    const at = tree ?? dependency.path;
    const { files, hash } = await inspectPluginTree(at, `"${dependency.name}"`);
    if (hash !== dependency.hash) throw new Error(`"${dependency.name}" changed since its preview: it hashes to ${hash} now, not ${dependency.hash}. Preview it again.`);
    checked.push({ ...dependency, files, ...(tree === undefined ? {} : { tree }) });
  }
  return { dependencies: checked, waiting: [] };
}

/** One plugin {@link installPluginSet} installs: a tree to swap in at `path`, or (no `tree`) one already there it only enables. */
interface SetEntry {
  readonly name: string;
  readonly scope: "user" | "folder";
  readonly path: string;
  readonly tree?: string;
  readonly files: readonly string[];
  readonly hash: string;
  readonly source?: string;
  readonly mark?: readonly string[];
  /** The shown tree's hash its install scripts were allowed for, by the card's switch. */
  readonly scripts?: string;
}

/**
 * Install `entries` as one set: stage exactly the listed files of each tree, swap each in for its
 * plugin folder, then record every enable in one write. Any step failing puts every copy it
 * replaced back, so the set is installed whole or not at all.
 */
async function installPluginSet(entries: readonly SetEntry[], from: { readonly workingRoot: string; readonly trust: FolderTrust }): Promise<void> {
  // FIX-3237: each new tree is staged, swapped in by rename, and enabled before the old copy is deleted;
  // a failure at any step puts the old copies back, so the plugins that were there keep working.
  // Staged in the scope's data/, on the same file system as plugins/ so each rename is atomic. The walk
  // (`fillFromFiles`) passes over data/ as the scope's own layout and treats every folder in plugins/ as a
  // plugin, and a name starting with "." can never be an app's data folder, so nothing reads the staging.
  const stagings = new Map<string, string>();
  const swaps: { path: string; staged: string; aside: string; movedAside: boolean; swapped: boolean }[] = [];
  let keepAside = false;
  try {
    for (const entry of entries) {
      if (entry.tree === undefined) continue;
      const scopePath = dirname(dirname(entry.path));
      if (!stagings.has(scopePath)) {
        await mkdir(join(scopePath, DATA_DIR), { recursive: true });
        stagings.set(scopePath, await mkdtemp(join(scopePath, DATA_DIR, ".plugin-add-")));
      }
      const staging = join(stagings.get(scopePath)!, entry.name);
      const swap = { path: entry.path, staged: join(staging, "new"), aside: join(staging, "old"), movedAside: false, swapped: false };
      swaps.push(swap);
      // Exactly the files listed: what is installed is what was shown and hashed, whatever the listing skipped.
      for (const file of entry.files) {
        await mkdir(dirname(join(swap.staged, file)), { recursive: true });
        await copyFile(join(entry.tree, file), join(swap.staged, file), constants.COPYFILE_EXCL);
      }
    }
    try {
      for (const swap of swaps) {
        await mkdir(dirname(swap.path), { recursive: true });
        if (existsSync(swap.path)) {
          await rename(swap.path, swap.aside);
          swap.movedAside = true;
        }
        await rename(swap.staged, swap.path);
        swap.swapped = true;
      }
      // The last step that can fail: its record write is atomic, so when it throws the old enables are still the record.
      const writes: PluginEnableWrite[] = entries.map((entry) => ({
        scope: entry.scope,
        name: entry.name,
        hash: entry.hash,
        ...(entry.source === undefined ? {} : { source: entry.source }),
        ...(entry.mark === undefined ? {} : { pulledInBy: entry.mark }),
        ...(entry.scripts === undefined ? {} : { scripts: entry.scripts }),
      }));
      await enablePlugins(from, writes);
    } catch (error) {
      const kept: string[] = [];
      for (const swap of [...swaps].reverse()) {
        try {
          if (swap.swapped) await rm(swap.path, { recursive: true, force: true });
          if (swap.movedAside) await rename(swap.aside, swap.path);
        } catch {
          // Putting this copy back failed too: it stays where it was moved aside, and the first error is the one reported.
          kept.push(swap.aside);
        }
      }
      if (kept.length > 0) {
        keepAside = true;
        throw new Error(`${(error as Error).message} The plugin that was there could not be put back; its files are kept at ${kept.join(", ")}.`, { cause: error });
      }
      throw error;
    }
  } finally {
    if (!keepAside) for (const staging of stagings.values()) await rm(staging, { recursive: true, force: true });
  }
}

/**
 * Fetch `from` into `tree` (made here; `work` is a folder of the caller's the clone runs in) and
 * drop what pack never ships, so the files shown, counted, hashed and installed are one set.
 * Resolves with where the tree came from, as an enable records it: the archive's file name, or
 * the remote without its credential.
 *
 * @throws Error naming what broke a rule: an entry that isn't a file or folder, one outside the
 *   tree, past the limits, or a remote that doesn't answer.
 */
export async function fetchPluginTree(from: PluginSource, work: string, tree: string): Promise<string> {
  if (from.kind === "archive") await extractArchive(from.file, tree);
  else await clone(from.url, from.scheme, work, tree);
  for (const name of NOT_PACKED) await rm(join(tree, name), { recursive: true, force: true });
  return from.kind === "archive" ? basename(from.file) : withoutCredential(from.url);
}

/**
 * The tree at `tree` as `add` shows it: one listing, and one pass over it, each file's size
 * checked before it is read, then read once for the hash, so a file past the cap is never read
 * and the hash is of exactly the files installed; `package.json` read and its host range held; a
 * `kit/` carrying its bundle. `label` names the tree in each refusal.
 *
 * @throws Error naming the rule the tree breaks.
 */
export async function inspectPluginTree(tree: string, label: string): Promise<{ files: readonly string[]; hash: string; manifest: PluginManifest }> {
  const files = await pluginFiles(tree);
  if (files.length > MAX_PLUGIN_FILES) throw tooManyFiles(label, files.length);
  const { hash } = await hashFiles(tree, files, { maxBytes: PLUGIN_MAX_BYTES, tooLarge: () => tooLarge(label) });
  const manifest = readPluginManifest(tree);
  if (files.some((file) => file.startsWith(`${PLUGIN_KIT_DIR}/`)) && !files.includes(PLUGIN_BUNDLE)) {
    throw new Error(`${label} has a kit/ with no ${PLUGIN_BUNDLE}. add never builds a plugin: its author packs it, which builds the bundle.`);
  }
  return { files, hash, manifest };
}

/**
 * Refuse `files` of `tree` past a plugin's file count or bytes, by their sizes alone: nothing is
 * read, so a tree past the limits is refused before it is copied or built. `label` names it.
 *
 * @throws Error naming the limit the tree passes.
 */
export async function checkPluginLimits(tree: string, files: readonly string[], label: string): Promise<void> {
  if (files.length > MAX_PLUGIN_FILES) throw tooManyFiles(label, files.length);
  let bytes = 0;
  for (const file of files) {
    bytes += (await lstat(join(tree, file))).size;
    if (bytes > PLUGIN_MAX_BYTES) throw tooLarge(label);
  }
}

function tooManyFiles(label: string, count: number): Error {
  return new Error(`${label} holds ${count} files; a plugin holds at most ${MAX_PLUGIN_FILES}.`);
}

function tooLarge(label: string): Error {
  return new Error(`${label} holds more than ${PLUGIN_MAX_BYTES / 1024 / 1024} MB; a plugin holds at most that.`);
}

/**
 * The fetchers dependency resolution reaches the world through, writing each tree under `work`:
 * the registry at `registry` (its metadata, then a tarball on its own host whose integrity
 * matches, both through the public-URL guard on every hop, no npm config or credential read or
 * sent), and Git (a public host only, cloned at the ref with none of the host's credentials).
 */
function dependencyFetchers(work: string, registry: string): DependencyFetchers {
  const dists = new Map<string, { tarball: string; integrity?: string }>();
  const registryHost = new URL(registry).host;
  const testRegistry = testLoopbackRegistry();
  const loopbackHosts = testRegistry === undefined ? [] : [new URL(testRegistry).host];
  let count = 0;
  const fresh = async (name: string) => {
    const dir = join(work, `${count++}-${name}`);
    await mkdir(dir, { recursive: true });
    return dir;
  };
  return {
    async versions(name) {
      const url = `${registry.replace(/\/+$/, "")}/${encodeURIComponent(name)}`;
      let body: string;
      try {
        const fetched = await fetchValidated(url, { accept: "application/json", maxBytes: MAX_PACKUMENT_BYTES, loopbackHosts });
        if (fetched.response.status === 404) {
          await fetched.response.body?.cancel();
          throw new Error(`the registry has no package "${name}"`);
        }
        if (!fetched.response.ok) {
          await fetched.response.body?.cancel();
          throw new Error(`the registry answered ${fetched.response.status}`);
        }
        body = await fetched.readBody();
      } catch (error) {
        throw new Error(`could not fetch plugin dependency "${name}" from ${registry}: ${errorText(error)}`, { cause: error });
      }
      const packument = JSON.parse(body) as { versions?: Record<string, { peerDependencies?: Record<string, string>; dist?: { tarball?: string; integrity?: string } }> };
      return Object.entries(packument.versions ?? {}).flatMap(([version, meta]) => {
        if (typeof meta.dist?.tarball !== "string") return [];
        dists.set(`${name}@${version}`, { tarball: meta.dist.tarball, ...(meta.dist.integrity === undefined ? {} : { integrity: meta.dist.integrity }) });
        return [{ version, peers: meta.peerDependencies ?? {} }];
      });
    },
    async npm(name, version) {
      const dist = dists.get(`${name}@${version}`)!;
      const label = `plugin dependency ${name}@${version}`;
      if (new URL(dist.tarball).host !== registryHost) throw new Error(`${label}: its tarball is on ${new URL(dist.tarball).host}, not the registry's host ${registryHost}, so it isn't fetched.`);
      const [algorithm, digest] = (dist.integrity ?? "").split("-", 2);
      if (algorithm !== "sha512" || digest === undefined) throw new Error(`${label}: the registry names no sha512 integrity for its tarball, so it isn't fetched.`);
      let bytes: Uint8Array;
      try {
        const fetched = await fetchValidated(dist.tarball, { accept: "application/octet-stream", maxBytes: PLUGIN_MAX_BYTES, loopbackHosts });
        if (!fetched.response.ok) {
          await fetched.response.body?.cancel();
          throw new Error(`the registry answered ${fetched.response.status}`);
        }
        bytes = await fetched.readBytes();
      } catch (error) {
        throw new Error(`could not fetch ${label} from ${registry}: ${errorText(error)}`, { cause: error });
      }
      if (createHash("sha512").update(bytes).digest("base64") !== digest) throw new Error(`${label}: its tarball doesn't match the registry's integrity, so it isn't installed.`);
      const dir = await fresh(name);
      const file = join(dir, "package.tgz");
      await writeFile(file, bytes);
      const raw = join(dir, "raw");
      await extractArchive(file, raw);
      // An npm tarball holds its package under `package/`: unwrapped before it is inspected.
      const entries = await readdir(raw);
      if (entries.length !== 1 || entries[0] !== "package") throw new Error(`${label}: its tarball holds ${entries.map((entry) => `"${entry}"`).join(", ")}, not one package/ folder.`);
      const tree = join(dir, "tree");
      await rename(join(raw, "package"), tree);
      for (const entry of NOT_PACKED) await rm(join(tree, entry), { recursive: true, force: true });
      return { ...(await inspectPluginTree(tree, label)), tree, source: `npm:${name}@${version}`, bytes: bytes.byteLength };
    },
    async git(dependency) {
      const { url, scheme } = await admittedDependencyRemote(dependency);
      const dir = await fresh(dependency.name);
      const tree = join(dir, "tree");
      await clone(url, scheme, dir, tree, PLUGIN_MAX_BYTES, { ...(dependency.ref === undefined ? {} : { ref: dependency.ref }), hostCredentials: false });
      for (const entry of NOT_PACKED) await rm(join(tree, entry), { recursive: true, force: true });
      const inspected = await inspectPluginTree(tree, `plugin dependency "${dependency.name}" (${dependency.from})`);
      return { ...inspected, tree, source: `${withoutCredential(url)}${dependency.ref === undefined ? "" : `#${dependency.ref}`}`, bytes: await folderBytes(tree) };
    },
    inspect: (installed) => inspectPluginTree(installed.path, `"${installed.name}"`),
  };
}

/**
 * A Git dependency's remote, once `add` would admit it and its host is public: its address was
 * written by its dependent's author, not typed by the person adding, so a loopback, private or
 * link-local host is refused, on the literal and on every address the name resolves to.
 *
 * @throws Error naming the dependency and why its remote is refused.
 */
async function admittedDependencyRemote(dependency: Extract<PluginDependency, { via: "git" }>): Promise<{ url: string; scheme: "https" | "ssh" }> {
  return publicGitRemote(dependency.url, `plugin dependency "${dependency.name}"`, `(${dependency.from})`, "it isn't cloned. A dependency's address is written by its plugin's author: only a public host is reached for it.");
}

/**
 * Git remote `url`, once `add` would admit it and its host is public, on the literal and on every
 * address the name resolves to. `label` names who wrote it, `from` how, `outcome` what is refused.
 *
 * @throws Error naming `label` and why the remote is refused.
 */
async function publicGitRemote(url: string, label: string, from: string, outcome: string): Promise<{ url: string; scheme: "https" | "ssh" }> {
  const admitted = admittedRemote(url);
  if ("refused" in admitted) throw new Error(`${label}: ${admitted.refused}`);
  if (isTestLoopbackGit(admitted.url)) return admitted;
  const host = normalizeHostname(new URL(admitted.url).hostname);
  const refused = () => new Error(`${label} ${from}: its Git host "${host}" is not a public host, so ${outcome}`);
  if (host === "" || host === "localhost" || host.endsWith(".localhost")) throw refused();
  if (isIP(host) !== 0) {
    if (!isPublicIp(host)) throw refused();
  } else {
    try {
      await resolvePublicAddresses(host);
    } catch (error) {
      if ((error as Error).name === "BlockedUrlError") throw refused();
      throw new Error(`${label}: its Git host "${host}" doesn't resolve: ${errorText(error)}`, { cause: error });
    }
  }
  return admitted;
}

/**
 * What the lockfile of the plugin at `dir` (`files` its listing) installs, `undefined` for one with
 * no libraries, once npm can run here and every address the lockfile would send npm to is the
 * registry's host or a public Git host. `manifest`, given, is its `package.json` already read.
 *
 * @throws Error as `readLibraries` and `hostNpm` do, or naming an address elsewhere.
 */
async function librariesOf(dir: string, files: readonly string[], label: string, registry: string, manifest: PluginManifest = readPluginManifest(dir, { range: false })): Promise<LibraryPlan | undefined> {
  const plan = readLibraries(dir, files, manifest, label);
  if (plan === undefined) return undefined;
  hostNpm(label);
  const registryHost = new URL(registry).host;
  for (const { name, url } of plan.resolved) {
    if (url.startsWith("git+")) {
      const hash = url.indexOf("#");
      await publicGitRemote(url.slice("git+".length, hash < 0 ? undefined : hash), `${label}'s library "${name}"`, `(${url})`, "nothing is installed. A lockfile is written by its plugin's author: only a public host is reached for it.");
      continue;
    }
    const at = URL.canParse(url) ? new URL(url) : undefined;
    if (at === undefined || (at.protocol !== "https:" && at.protocol !== "http:") || at.host !== registryHost) {
      throw new Error(`${label}'s lockfile resolves library "${name}" to ${url}, not the registry ${registry} or a public Git host, so nothing is installed: a lockfile never sends npm anywhere else.`);
    }
  }
  return plan;
}

/** Which of `trees` (each named, at its shown hash, in its scope or `scope`) an enable here already allowed install scripts for. */
async function scriptsAllowedBefore(workingRoot: string, scope: "user" | "folder", trees: readonly { readonly name: string; readonly hash: string; readonly scope?: "user" | "folder" }[]): Promise<Set<string>> {
  const paths = new Map(resolveScopes({ workingRoot }).map((entry) => [entry.scope, entry.path]));
  const allowed = new Set<string>();
  for (const tree of trees) {
    const enables = await readEnables(paths.get(tree.scope ?? scope)!);
    if (Object.hasOwn(enables, tree.name) && enables[tree.name]!.scripts === tree.hash) allowed.add(tree.name);
  }
  return allowed;
}

/** The registry when `add`'s caller names none: a test's loopback one when the host process names it, else npm's. */
function defaultRegistry(): string {
  return testLoopbackRegistry() ?? PLUGIN_REGISTRY;
}

/**
 * The test's loopback registry {@link TEST_LOOPBACK_REGISTRY} names, without a trailing `/`; none when unset.
 *
 * @throws Error when it names anything but an http address on a loopback literal: it is never a
 *   way to pick another registry.
 */
function testLoopbackRegistry(): string | undefined {
  const value = process.env[TEST_LOOPBACK_REGISTRY];
  if (value === undefined || value === "") return undefined;
  const at = URL.canParse(value) ? new URL(value) : undefined;
  if (at === undefined || at.protocol !== "http:" || (at.hostname !== "127.0.0.1" && at.hostname !== "[::1]")) {
    throw new Error(`${TEST_LOOPBACK_REGISTRY} is "${value}", not an http address on 127.0.0.1: it names a test's own loopback registry, and nothing else.`);
  }
  return value.replace(/\/+$/, "");
}

/** Whether Git remote `url` is on the loopback host:port {@link TEST_LOOPBACK_GIT} names, a test's own Git server. */
function isTestLoopbackGit(url: string): boolean {
  const named = process.env[TEST_LOOPBACK_GIT];
  if (named === undefined || named === "" || !URL.canParse(url)) return false;
  const at = new URL(url);
  return (at.hostname === "127.0.0.1" || at.hostname === "[::1]") && at.host === named;
}

/** A source by its shape alone: an archive file, or a remote git may be handed. @throws Error for any other. */
function sourceOf(source: string): PluginSource {
  const hasScheme = /^[a-z][a-z0-9+.-]*:/i.test(source);
  if (source.endsWith(PLUGIN_PACK_EXTENSION)) {
    if (hasScheme || source.startsWith("-")) {
      throw new Error(`"${source}": an archive is added from a file. Download it, then add the file, or add the plugin from its git remote.`);
    }
    return { kind: "archive", file: resolve(source) };
  }
  const remote = admittedRemote(source);
  if ("refused" in remote) throw new Error(remote.refused);
  return { kind: "git", ...remote };
}

/**
 * Whether `add` admits `remote` as a git source: a shape `checkRemoteShape`
 * passes, over `https` or `ssh`, never a local repository. `share` prints a
 * remote as an `add` command only when this admits it.
 */
export function admittedRemote(remote: string): { url: string; scheme: "https" | "ssh" } | { refused: string } {
  const judged = checkRemoteShape(remote);
  if ("reason" in judged) return { refused: judged.message };
  if (judged.scheme === "file") return { refused: `"${remote}": a plugin is added from an https or ssh git remote, or an archive file, not a local repository.` };
  return { url: judged.url, scheme: judged.scheme };
}

/** Extract the archive at `file` into `tree`, once every entry is a regular file or folder inside it, within the limits. */
async function extractArchive(file: string, tree: string): Promise<void> {
  const problems: string[] = [];
  let bytes = 0;
  let count = 0;
  try {
    await list({
      file,
      onEntry: (entry) => {
        const path = entry.path.replace(/^\.\//, "");
        if (entry.type !== "File" && entry.type !== "Directory") problems.push(`${entry.path} is a ${entry.type}; a plugin holds files and folders only.`);
        else if (path.startsWith("/") || /^[a-zA-Z]:/.test(path) || path.split("/").includes("..")) problems.push(`${entry.path} points outside the plugin.`);
        if (entry.type === "File") count++;
        bytes += entry.size ?? 0;
      },
    });
  } catch (error) {
    throw new Error(`${file} is not a ${PLUGIN_PACK_EXTENSION} archive: ${(error as Error).message}`);
  }
  if (count > MAX_PLUGIN_FILES) problems.push(`${file} holds ${count} files; a plugin holds at most ${MAX_PLUGIN_FILES}.`);
  if (bytes > PLUGIN_MAX_BYTES) problems.push(`${file} holds more than ${PLUGIN_MAX_BYTES / 1024 / 1024} MB; a plugin holds at most that.`);
  if (problems.length > 0) throw new Error(problems.join("\n"));
  await mkdir(tree);
  await extract({ file, cwd: tree, strict: true, preservePaths: false, filter: (_path, entry) => "type" in entry && (entry.type === "File" || entry.type === "Directory") });
}

/** How often a clone's received bytes are measured while they arrive. */
const CLONE_POLL_MS = 50;

/**
 * A shallow clone of `url` into `tree` (its `.git` is dropped with the rest of `NOT_PACKED`): git as an argv,
 * the remote after `--`, under the settings every host remote call runs with
 * (no hooks, no askpass, only `scheme`), no submodules, and none of the host
 * user's system or global git config: only their credential helpers, read
 * outside any repository (`readCredentialHelpers`), are replayed, and with `hostCredentials`
 * false (a dependency's remote, which its plugin's author wrote) not even those, nor any of
 * `HOST_REMOTE_PASS`. A `ref` (a name `readDependency` checked) clones that tag or branch,
 * as `--branch <ref>` before the `--`.
 *
 * Capped at `maxBytes` : the objects are received with no checkout, measured while they
 * arrive, and the clone is stopped once they pass the cap; then the tree's files are sized from
 * the received listing, and checked out only when they fit the cap and the file limit, so no tree
 * past the cap is ever written. Exported for its test, which clones over `file`.
 *
 * @throws Error naming the remote: past the cap, past the file limit, or git's own failure.
 */
export async function clone(
  url: string,
  scheme: string,
  work: string,
  tree: string,
  maxBytes: number = PLUGIN_MAX_BYTES,
  { ref, hostCredentials = true }: { readonly ref?: string; readonly hostCredentials?: boolean } = {},
): Promise<void> {
  const megabytes = `${Math.round((maxBytes / 1024 / 1024) * 100) / 100} MB`;
  const tooLarge = () => new Error(`${url} holds more than ${megabytes}; a plugin holds at most that.`);
  // None of the host user's git config is read for a remote someone else chose: no global header
  // is sent to it, and no filter its .gitattributes names runs. Their credential helpers are replayed.
  const env = { ...NO_HOST_CONFIG, GIT_ALLOW_PROTOCOL: scheme, GIT_SSH_COMMAND: "ssh", GIT_TERMINAL_PROMPT: "0" };
  const stop = new AbortController();
  let over = false;
  let measuring = false;
  const watch = setInterval(() => {
    if (measuring || over) return;
    measuring = true;
    void folderBytes(tree)
      .then((bytes) => {
        if (bytes > maxBytes) {
          over = true;
          stop.abort();
        }
      })
      .finally(() => (measuring = false));
  }, CLONE_POLL_MS);
  try {
    await run(
      "git",
      [
        ...remoteCallConfig(scheme, hostCredentials ? readCredentialHelpers(work) : []),
        "clone",
        "--quiet",
        "--no-checkout",
        "--depth",
        "1",
        "--no-recurse-submodules",
        "--upload-pack=git-upload-pack",
        ...(ref === undefined ? [] : ["--branch", ref]),
        "--",
        url,
        tree,
      ],
      // A test's own loopback Git server (TEST_LOOPBACK_GIT) is reached through its certificate, and nothing else of the host's.
      { cwd: work, timeoutMs: CLONE_TIMEOUT_MS, env, ...(hostCredentials ? { pass: HOST_REMOTE_PASS } : isTestLoopbackGit(url) ? { pass: ["GIT_SSL_CAINFO"] } : {}), signal: stop.signal },
    );
  } catch (error) {
    if (over) throw tooLarge();
    const stderr = (error as { stderr?: string }).stderr?.trim();
    throw new Error(`could not fetch ${url}: ${stderr || (error as Error).message}`);
  } finally {
    clearInterval(watch);
  }
  // The last bytes may have landed after the last measure.
  if ((await folderBytes(tree)) > maxBytes) throw tooLarge();
  const local = { cwd: tree, timeoutMs: CLONE_TIMEOUT_MS, env: NO_HOST_CONFIG, maxBuffer: 64 * 1024 * 1024 };
  const noHooks = ["-c", "core.hooksPath=/dev/null", "-c", "core.fsmonitor=false"];
  // Each file's size, from the objects received, before any is written to the tree.
  const listed = (await run("git", [...noHooks, "ls-tree", "-r", "-l", "-z", "HEAD"], local)).stdout.split("\0").filter((line) => line !== "");
  if (listed.length > MAX_PLUGIN_FILES) throw new Error(`${url} holds ${listed.length} files; a plugin holds at most ${MAX_PLUGIN_FILES}.`);
  const total = listed.reduce((sum, line) => sum + (Number(/^\S+ \S+ \S+ +(\d+)\t/.exec(line)?.[1]) || 0), 0);
  if (total > maxBytes) throw tooLarge();
  await run("git", [...noHooks, "checkout", "--quiet", "--force", "HEAD", "--", "."], local);
}

/** The bytes of every file under `dir`; `0` for a folder not there yet. */
async function folderBytes(dir: string): Promise<number> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return 0;
  }
  let total = 0;
  for (const entry of entries) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) total += await folderBytes(path);
    else if (entry.isFile()) total += await stat(path).then((s) => s.size, () => 0);
  }
  return total;
}
