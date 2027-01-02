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
 *    range holds, and a `kit/` carries its built `kit/bundle.mjs`. A `package.json` whose
 *    `flowState.workingRoot` names paths is added to the folder scope only, each path on the
 *    gate's allow-list, and the named files of the working root are read and hashed with the
 *    tree (`readPluginTree`, the gate's own read).
 * 5. **Resolve** the plugins it needs that this app lacks (`dependencies`, through `dependency-fetchers`): each fetched once,
 *    an npm package from the registry through the public-URL guard, a Git one cloned at its ref
 *    from a public host with none of the host's credentials, and each inspected as in step 4.
 * 6. **Show** the tree, the working-root files it reads, and its hash (and the hash it replaces), with every tree it pulls in, each
 *    with its hash, to one `allow`.
 * 7. **On allow**, stage exactly the listed files of each tree, swap them in for
 *    `<scope>/plugins/<name>/` and record every hash in one write, with where each tree came from
 *    and, for a dependency, who pulled it in; the copies they replace are deleted only then, and
 *    all are put back if any of those steps fails: all of the set is enabled, or none.
 *
 * `add` never builds or runs a plugin's code: it shows and enables bytes.
 */
import { constants, existsSync } from "node:fs";
import { copyFile, cp, mkdir, mkdtemp, readdir, rename, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { DATA_DIR, PLUGINS_DIR } from "@flow-state-dev/core/flow-state-dir";
import { resolveScopes, scopeFolderOf, startWhere } from "../../scopes";
import { enablePlugins, readEnables, resolveTrust, type PluginEnableWrite } from "../../trust";
import type { FolderTrust, Where } from "../../where";
import { createDependencyFetchers } from "./dependency-fetchers";
import { resolveDependencies, type InstalledPlugin, type PlannedDependency, type ResolvedDependencies } from "./dependencies";
import { hostNpm, installLibraries, isRegistryAddress, readLibraries, safeModeOn, type LibraryPlan, type PluginLibrary } from "./libraries";
import { readPluginManifest, type PluginManifest } from "./manifest";
import { PLUGIN_PACK_EXTENSION, type DependencyShownAnswer } from "../../admin/contract";
import { NOT_PACKED } from "./pack";
import { admittedRemote, fetchPluginTree, inspectPluginTree, testLoopbackRegistry, type PluginSource } from "./fetch-tree";


/** The registry plugin dependencies come from, unless `add`'s caller names another. */
const PLUGIN_REGISTRY = "https://registry.npmjs.org";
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
  /** For a plugin of the app's own checkout: its `plugins/` folder, which the copy follows from then on. */
  readonly checkout?: string;
  /**
   * The plugins it pulls in, as a preview resolved and showed them, each tree (`tree`) staged on
   * this machine too: installed only while each still hashes to its shown hash. Absent: none, and
   * none is resolved, as for Turn on, where the gate says what a plugin still needs.
   */
  readonly dependencies?: readonly PlannedDependency[];
}

/** What `add` shows before it enables anything. */
export interface PluginShown {
  readonly name: string;
  readonly version: string;
  /** The keys it takes (`flowState.keys`). Absent: none. */
  readonly keys?: PluginManifest["flowState"]["keys"];
  /** Every file in the tree, as the walk lists it. */
  readonly files: readonly string[];
  /** The working-root files its `package.json` → `flowState.workingRoot` names, by path from the working root: read and hashed with the tree, never copied. */
  readonly workingRootFiles: readonly string[];
  /** The hash of the tree and the working-root files: what is enabled. */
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

/**
 * One plugin a plugin pulls in, as `add` shows it: the preview's shape, with where it lands, and
 * its libraries and script switch always named (the preview leaves out none and off).
 */
export type DependencyShown = Omit<DependencyShownAnswer, "libraries" | "scriptsAllowed"> & {
  readonly path: string;
  /** The libraries its lockfile installs after the allow, as {@link PluginShown.libraries}. */
  readonly libraries: readonly PluginLibrary[];
  /** As {@link PluginShown.scriptsAllowed}. */
  readonly scriptsAllowed: boolean;
};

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
    const { files, workingRootFiles, hash, manifest } = await inspectPluginTree(tree, label, { workingRoot: scope === "folder" ? options.workingRoot : undefined });
    if (from === undefined && hash !== (source as StagedPlugin).hash) {
      throw new Error(`The staged tree changed since its preview: it hashes to ${hash} now, not ${(source as StagedPlugin).hash}. Preview it again.`);
    }
    const resolved =
      from === undefined
        ? await stagedDependencies((source as StagedPlugin).dependencies ?? [], work)
        : await resolvePluginDependencies(manifest, { where: startWhere(options.workingRoot, options.principals), scope, work: join(work, "dependencies"), ...(options.registry === undefined ? {} : { registry: options.registry }) });
    const path = join(scopePath, PLUGINS_DIR, manifest.name);
    const enabled = (await readEnables(scopePath))[manifest.name];
    const registry = options.registry ?? defaultRegistry();
    const libraries = await showLibraries({ tree, files, hash, manifest, label }, resolved.dependencies, { workingRoot: options.workingRoot, scope, registry });
    const shown: PluginShown = {
      name: manifest.name,
      version: manifest.version,
      files,
      workingRootFiles,
      ...(manifest.flowState.keys === undefined ? {} : { keys: manifest.flowState.keys }),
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
    // The folder's version of a plugin another one pulled in stays that one's: removing it still offers this.
    const checkout = from === undefined ? (source as StagedPlugin).checkout : undefined;
    const followed = checkout === undefined ? {} : { checkout, ...(enabled?.pulledInBy === undefined ? {} : { mark: enabled.pulledInBy }) };
    const entries: SetEntry[] = [...resolved.dependencies, { name: manifest.name, scope, tree, files, hash, path, ...(recorded === undefined ? {} : { source: recorded }), ...followed }];
    // After the yes, never before: each tree with libraries is installed in a copy, scripts per its switch or safe mode,
    // and enabled at the installed tree's hash.
    const installed: SetEntry[] = [];
    for (const entry of entries) {
      const plan = plans.get(entry.name);
      if (plan === undefined) {
        installed.push(entry);
        continue;
      }
      const label = `"${entry.name}"`;
      const done = await installLibraries({ tree: entry.tree ?? entry.path, files: entry.files, hash: entry.hash, libraries: plan.libraries }, { work, label, registry, scripts: !safeMode || switched.has(entry.name) });
      installed.push({ ...entry, ...done, ...(switched.has(entry.name) ? { scripts: entry.hash } : {}) });
    }
    await installPluginSet(installed, { workingRoot: options.workingRoot, trust });
    return { added: true, name: manifest.name, hash: installed.at(-1)!.hash, path };
  } finally {
    await rm(work, { recursive: true, force: true });
  }
}

/**
 * The plugins `manifest`'s plugin needs that a `scope` add would install or turn on for the start
 * `where` names, each fetched tree written under `work` (made here), and the folder
 * dependencies it waits on: what `add` shows, and what the Plugins page's preview shows.
 *
 * @throws Error as `resolveDependencies` does, or naming a fetch that fails or breaks a rule.
 */
export async function resolvePluginDependencies(
  manifest: PluginManifest,
  { where, scope, work, registry = defaultRegistry() }: { readonly where: Where; readonly scope: "user" | "folder"; readonly work: string; readonly registry?: string },
): Promise<ResolvedDependencies> {
  const pluginsDir = (at: "user" | "folder") => {
    const folder = scopeFolderOf(where, at);
    if (folder === undefined) throw new Error("This server reads no person's own folder, so no plugin is added there. Add it to the folder everyone shares.");
    return join(folder, PLUGINS_DIR);
  };
  return resolveDependencies(manifest, scope, pluginsDir, await installedPlugins(where, scope), createDependencyFetchers(work, registry));
}

/**
 * What the lockfiles of a plugin (`top`, its shown tree) and of each of `dependencies` install, as
 * the card shows it: read, with every address checked, before anything runs. Each tree's plan by
 * name, for the install after the yes; whether safe mode is on; and the switch each tree's enable
 * stored for the same tree.
 *
 * @throws Error as `readLibraries` does, on a host with no npm when a tree has libraries, or for a
 *   lockfile address that isn't the library's own on the registry, a Git one included.
 */
export async function showLibraries(
  top: { readonly tree: string; readonly files: readonly string[]; readonly hash: string; readonly manifest: PluginManifest; readonly label: string },
  dependencies: readonly PlannedDependency[],
  { workingRoot, scope, registry = defaultRegistry() }: { readonly workingRoot: string; readonly scope: "user" | "folder"; readonly registry?: string },
): Promise<{ plans: Map<string, LibraryPlan | undefined>; libraries: readonly PluginLibrary[]; scriptsAllowed: boolean; safeMode: boolean; dependencies: DependencyShown[] }> {
  const plans = new Map<string, LibraryPlan | undefined>();
  plans.set(top.manifest.name, librariesOf(top.tree, top.files, top.label, registry, top.manifest));
  for (const dependency of dependencies) plans.set(dependency.name, librariesOf(dependency.tree ?? dependency.path, dependency.files, `"${dependency.name}"`, registry));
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
    files: [...dependency.files],
    hash: dependency.hash,
    path: dependency.path,
    ...(dependency.source === undefined ? {} : { source: dependency.source }),
    ...(dependency.replaces === undefined ? {} : { replaces: dependency.replaces }),
    ...(dependency.keys === undefined ? {} : { keys: dependency.keys }),
    turnsOn: dependency.tree === undefined,
    pulledInBy: [...dependency.pulledInBy],
  };
}

/**
 * The plugins installed where a plugin added to `scope` would read them: the user scope's, when
 * `where` has one, and for a folder-scope add the folder's too, each with its `package.json` (when it reads) and its enable;
 * one linked in developer mode at its source folder.
 */
export async function installedPlugins(where: Where, scope: "user" | "folder"): Promise<InstalledPlugin[]> {
  const found: InstalledPlugin[] = [];
  for (const entry of resolveScopes(where)) {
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
      found.push({ name, scope: entry.scope, path, ...(manifest === undefined ? {} : { manifest }), ...(enabled === undefined ? {} : { enabled }), ...(enabled?.developer === undefined ? {} : { developer: true as const }) });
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
  readonly checkout?: string;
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
        ...(entry.checkout === undefined ? {} : { checkout: entry.checkout }),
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
 * What the lockfile of the plugin at `dir` (`files` its listing) installs, `undefined` for one with
 * no libraries, once npm can run here and every address the lockfile would send npm to is that
 * library's own on the registry. A Git address is refused: npm would fetch it itself, following its
 * submodules and redirects, and run its `prepare` with scripts off. `manifest`, given, is its
 * `package.json` already read.
 *
 * @throws Error as `readLibraries` and `hostNpm` do, or naming an address elsewhere.
 */
function librariesOf(dir: string, files: readonly string[], label: string, registry: string, manifest: PluginManifest = readPluginManifest(dir, { range: false })): LibraryPlan | undefined {
  const plan = readLibraries(dir, files, manifest, label);
  if (plan === undefined) return undefined;
  hostNpm(label);
  for (const { library, url } of plan.resolved) {
    if (!isRegistryAddress(url, library, registry)) {
      throw new Error(`${label}'s lockfile resolves library "${library.name}" to ${url}, not to ${library.name} ${library.version} on the registry ${registry}, so nothing is installed: a plugin's libraries install from the registry only.`);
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
