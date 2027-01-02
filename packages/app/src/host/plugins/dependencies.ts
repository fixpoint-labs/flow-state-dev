// FIX-3337 D2: a plugin dependency installs once per app, as its own plugin, at the one version every dependent accepts.
/**
 * What `add` resolves before it shows anything: the plugins a plugin needs that this app lacks.
 *
 * A plugin dependency is a peer dependency of a plugin's `package.json` that isn't a host package
 * (`@flow-state-dev/*`), written one of three ways:
 *
 * - **a version range** (`"^2.1.0"`): an npm package, from the registry;
 * - **a Git address** (`"git+https://host/board.git#v1"`, or `git+ssh:`): cloned at the ref, a
 *   name only, from a public host, with none of the host's credentials;
 * - **a folder** (`"file:../base"`): never fetched. It names a plugin that must already be
 *   installed and on; the path is only the author's hint for `npm install`. Absent, the plugin
 *   that needs it doesn't load (the gate says why), and the rest of the app starts.
 *
 * Every dependency is matched by package name. An installed copy, in a scope the dependent's
 * start reads, counts when it satisfies every range and is never installed twice (if it is off,
 * the same allow turns it on); for each other one, the highest version every dependent's range
 * accepts is chosen (the plugins installed here included), shown as a replacement where it
 * replaces a copy. Ranges that share no version are refused, naming each plugin and its range,
 * and so is a loop of plugins that need each other, before any tarball is fetched. The set is
 * capped by count before anything is fetched, and by bytes as it arrives.
 *
 * Pure over {@link DependencyFetchers}, which `add` builds from its own fetchers.
 */
import { join } from "node:path";
import { maxSatisfying, satisfies, validRange } from "semver";
import { isHostPackage, type PluginManifest } from "./manifest";

/** The most plugins one add may pull in. */
export const MAX_DEPENDENCIES = 32;
/** The most bytes the fetched dependencies of one add may total; each is under a plugin's own cap too. */
const MAX_DEPENDENCY_BYTES = 100 * 1024 * 1024;
/** How many rounds resolution takes before it stops: each round follows the versions the last one chose. */
const MAX_ROUNDS = 16;
/** A Git ref, as a dependency's address may name one: a name only, no `..` and no `:`. */
const GIT_REF = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,127}$/;

/** A plugin dependency, as its dependent's `package.json` wrote it (`from`). */
export type PluginDependency =
  | { readonly name: string; readonly from: string; readonly via: "npm"; readonly range: string }
  | { readonly name: string; readonly from: string; readonly via: "git"; readonly url: string; readonly ref?: string }
  | { readonly name: string; readonly from: string; readonly via: "folder"; readonly path: string };

/**
 * Plugin dependency `name`, as `from` writes it.
 *
 * @throws Error naming it, for a ref that isn't a name, or a value that is none of a range, a
 *   `git+https:` / `git+ssh:` address and a `file:` folder.
 */
function readDependency(name: string, from: string): PluginDependency {
  if (from.startsWith("file:")) return { name, from, via: "folder", path: from.slice("file:".length) };
  if (/^git\+(https|ssh):\/\//.test(from)) {
    const hash = from.indexOf("#");
    const url = from.slice("git+".length, hash < 0 ? undefined : hash);
    const ref = hash < 0 ? undefined : from.slice(hash + 1);
    if (ref !== undefined && (!GIT_REF.test(ref) || ref.includes(".."))) {
      throw new Error(`plugin dependency "${name}": "#${ref}" is not a Git ref name (letters, digits, ".", "_", "/" and "-", no ".." or ":").`);
    }
    return { name, from, via: "git", url, ...(ref === undefined ? {} : { ref }) };
  }
  if (validRange(from) !== null) return { name, from, via: "npm", range: from };
  throw new Error(`plugin dependency "${name}": "${from}" is not a version range, a git+https:// or git+ssh:// address, or a file: folder.`);
}

/** A plugin already in a scope the dependent's start reads. */
export interface InstalledPlugin {
  readonly name: string;
  readonly scope: "user" | "folder";
  readonly path: string;
  /** Its `package.json`'s version and peers; absent when it doesn't read. */
  readonly manifest?: PluginManifest;
  /** Its enable there; absent when it is off. */
  readonly enabled?: { readonly hash: string; readonly source?: string; readonly pulledInBy?: readonly string[] };
  /** Linked in developer mode: it runs from its author's source folder, `path`. */
  readonly developer?: true;
}

/** A tree a fetcher wrote, inspected as `add` shows it. */
export interface FetchedTree {
  readonly tree: string;
  readonly files: readonly string[];
  readonly hash: string;
  readonly manifest: PluginManifest;
  /** Where it came from, as its enable records it. */
  readonly source: string;
  /** The bytes fetched for it, counted against the set's cap. */
  readonly bytes: number;
}

/** How resolution reaches the registry, Git and the plugins installed here. */
export interface DependencyFetchers {
  /** The versions the registry has of `name`, each with its peer dependencies. */
  versions(name: string): Promise<readonly { readonly version: string; readonly peers: Readonly<Record<string, string>> }[]>;
  /** Fetch `name` at `version` from the registry. */
  npm(name: string, version: string): Promise<FetchedTree>;
  /** Clone a Git dependency at its ref. */
  git(dependency: Extract<PluginDependency, { via: "git" }>): Promise<FetchedTree>;
  /** An installed plugin's tree as it is now, for an allow that turns it on. */
  inspect(installed: InstalledPlugin): Promise<{ readonly files: readonly string[]; readonly hash: string }>;
}

/** One plugin an add brings in or turns on with the plugin added. */
export interface PlannedDependency {
  readonly name: string;
  readonly version: string;
  /** How the dependency was written: npm, Git, or an installed copy turned on. */
  readonly via: "npm" | "git";
  readonly scope: "user" | "folder";
  /** Its plugin folder: where it is installed, or the installed copy turned on. */
  readonly path: string;
  /** The fetched tree to install; absent for an installed copy the allow only turns on. */
  readonly tree?: string;
  readonly files: readonly string[];
  readonly hash: string;
  readonly source?: string;
  /** The enabled hash of the copy it replaces. */
  readonly replaces?: string;
  /** The keys it takes (`flowState.keys`). Absent: none. */
  readonly keys?: PluginManifest["flowState"]["keys"];
  /** The plugins in this add that need it. */
  readonly pulledInBy: readonly string[];
  /** The enable's own mark: who pulled it in, kept from a copy it replaces; absent for a plugin added on its own. */
  readonly mark?: readonly string[];
}

/** What resolution found for one add. */
export interface ResolvedDependencies {
  /** Each plugin to install or turn on, in the order found. */
  readonly dependencies: readonly PlannedDependency[];
  /** Each folder dependency that isn't installed and on here: the plugin that needs it won't load until it is. */
  readonly waiting: readonly { readonly name: string; readonly from: string; readonly by: string }[];
}

/** A dependency's resolution in one round. */
type Decision =
  | { readonly use: "installed"; readonly installed: InstalledPlugin }
  | { readonly use: "npm"; readonly version: string; readonly peers: Readonly<Record<string, string>> }
  | { readonly use: "git"; readonly fetched: FetchedTree }
  | { readonly use: "folder" }
  /** An npm dependency no round has chosen a version for yet. */
  | { readonly use: "pending" };

/**
 * Resolve the plugins `top` (being added to `scope`) needs that aren't installed and on here,
 * fetching each package at most once: npm metadata and Git trees while resolving, npm tarballs
 * once every version is chosen.
 *
 * Each dependency installs in `scope`, unless a plugin in the user scope needs it: then in the user
 * scope, the only one that plugin's start reads.
 *
 * @param pluginsDir The `plugins/` folder of a scope, where a fetched dependency installs.
 * @param installed The plugins in the scopes the dependent's start reads: for a user-scope add,
 *   the user scope's; for a folder-scope add, both.
 * @throws Error naming the plugins and ranges that share no version, the plugins in a loop, a
 *   dependency written two ways, an installed copy in another scope that no range accepts, an
 *   installed plugin in `scope` whose range `top`'s version is outside, or the cap passed.
 */
export async function resolveDependencies(
  top: PluginManifest,
  scope: "user" | "folder",
  pluginsDir: (scope: "user" | "folder") => string,
  installed: readonly InstalledPlugin[],
  fetchers: DependencyFetchers,
): Promise<ResolvedDependencies> {
  const packuments = new Map<string, Awaited<ReturnType<DependencyFetchers["versions"]>>>();
  const versionsOf = async (name: string) => packuments.get(name) ?? packuments.set(name, await fetchers.versions(name)).get(name)!;
  const counted = installed.filter((plugin) => plugin.name !== top.name);
  // The copy `top` replaces in its scope must still suit each plugin there that needs it.
  for (const plugin of counted) {
    const range = plugin.enabled === undefined || plugin.scope !== scope ? undefined : plugin.manifest?.peerDependencies[top.name];
    if (range === undefined || validRange(range) === null || satisfies(top.version, range)) continue;
    throw new Error(`plugin "${top.name}" ${top.version} would replace the copy installed plugin "${plugin.name}" loads with: "${plugin.name}" needs ${range}. Nothing was added.`);
  }
  const add: Resolution = { top, scope, pluginsDir, counted, fetchers, cloned: new Map() };
  let previous = new Map<string, Decision>();
  let refusal: Error | undefined;
  for (let round = 0; ; round++) {
    if (round === MAX_ROUNDS) throw refusal ?? new Error(`plugin "${top.name}": its dependencies' versions don't settle after ${MAX_ROUNDS} rounds of resolution.`);
    const wants = new Map<string, Want>();
    const edges = new Map<string, string[]>();
    const decisions = new Map<string, Decision>();
    // Each plugin whose peers are read, with the scope it is (or will be) installed in.
    const queue: [string, "user" | "folder", Readonly<Record<string, string>>][] = [[top.name, scope, top.peerDependencies]];
    const seen = new Set([top.name]);
    while (queue.length > 0) {
      const [by, byScope, peers] = queue.shift()!;
      for (const [name, from] of Object.entries(peers)) {
        if (isHostPackage(name)) continue;
        (edges.get(by) ?? edges.set(by, []).get(by)!).push(name);
        const dependency = readDependency(name, from);
        const want = wants.get(name) ?? wants.set(name, { dependency, ranges: [], by: [], scope }).get(name)!;
        if (want.dependency.via !== dependency.via) {
          throw new Error(`plugin "${name}" is needed two ways: "${want.by[0]}" writes "${want.dependency.from}", "${by}" writes "${from}". Write it one way in both.`);
        }
        want.by.push(by);
        // A user-scope plugin reads its dependencies from the user scope only.
        if (byScope === "user") want.scope = "user";
        if (dependency.via === "npm") want.ranges.push({ by, range: dependency.range });
        if (seen.has(name)) continue;
        seen.add(name);
        const decision = await decide(add, dependency, previous.get(name), want.scope);
        decisions.set(name, decision);
        const next = decision.use === "installed" ? decision.installed.manifest?.peerDependencies : decision.use === "npm" ? decision.peers : decision.use === "git" ? decision.fetched.manifest.peerDependencies : undefined;
        if (next !== undefined) queue.push([name, decision.use === "installed" ? decision.installed.scope : want.scope, next]);
      }
    }
    // Every plugin installed here that needs one of these constrains its version too, unless this add replaces it.
    for (const plugin of counted) {
      if (plugin.enabled === undefined || plugin.manifest === undefined || wants.has(plugin.name)) continue;
      for (const [name, from] of Object.entries(plugin.manifest.peerDependencies)) {
        const want = wants.get(name);
        if (want?.dependency.via === "npm" && validRange(from) !== null) want.ranges.push({ by: plugin.name, range: from });
        if (want !== undefined) (edges.get(plugin.name) ?? edges.set(plugin.name, []).get(plugin.name)!).push(name);
      }
    }
    refuseLoop(top.name, edges);
    // Each npm dependency: an installed copy every range accepts, else the highest version they all do.
    // A refusal stands only once a round changes nothing: until then its ranges may be a replaced version's.
    let settled = true;
    refusal = undefined;
    for (const [name, want] of wants) {
      if (want.dependency.via !== "npm") continue;
      const copy = installedCopy(add, name, want.scope);
      const before = previous.get(name);
      if (copy?.manifest !== undefined && want.ranges.every(({ range }) => satisfies(copy.manifest!.version, range))) {
        decisions.set(name, { use: "installed", installed: copy });
      } else {
        const versions = await versionsOf(name);
        // Never a prerelease: a plugin's own version can't be one.
        const version = maxSatisfying(
          versions.filter(({ version }) => want.ranges.every(({ range }) => satisfies(version, range))).map(({ version }) => version),
          "*",
        );
        const needed = want.ranges.map(({ by, range }) => `"${by}" needs ${range}`).join(", ");
        if (version === null || (copy !== undefined && copy.scope !== want.scope)) {
          refusal ??=
            version === null
              ? new Error(`no version of plugin "${name}" satisfies every plugin that needs it: ${needed}. Nothing was added.`)
              : new Error(`plugin "${name}" is installed in the ${copy!.scope} scope at ${copy!.manifest?.version ?? "a version that doesn't read"}, and ${needed}. Replace it there first; a second copy is never installed beside it.`);
          decisions.set(name, before ?? { use: "pending" });
          continue;
        }
        decisions.set(name, { use: "npm", version, peers: versions.find((entry) => entry.version === version)!.peers });
      }
      const after = decisions.get(name)!;
      if (before === undefined || before.use !== after.use || (before.use === "npm" && after.use === "npm" && before.version !== after.version)) settled = false;
    }
    previous = decisions;
    if (!settled) continue;
    if (refusal !== undefined) throw refusal;
    return plan(add, wants, decisions);
  }
}

/** One dependency as a round found it: how it is written, who needs it at which range, and the scope it lands in. */
interface Want {
  readonly dependency: PluginDependency;
  readonly ranges: { by: string; range: string }[];
  readonly by: string[];
  scope: "user" | "folder";
}

/** One add's resolution: what every round reads, and the Git trees fetched so far, each once. */
interface Resolution {
  readonly top: PluginManifest;
  readonly scope: "user" | "folder";
  readonly pluginsDir: (scope: "user" | "folder") => string;
  /** The plugins installed where the dependent's start reads them, less the one being added. */
  readonly counted: readonly InstalledPlugin[];
  readonly fetchers: DependencyFetchers;
  readonly cloned: Map<string, FetchedTree>;
}

/** The copy of `name` a dependent landing in `scope` reads at its start: in that scope first, then the user scope. */
function installedCopy({ counted }: Resolution, name: string, scope: "user" | "folder"): InstalledPlugin | undefined {
  return counted.find((plugin) => plugin.name === name && plugin.scope === scope) ?? counted.find((plugin) => plugin.name === name && plugin.scope === "user");
}

/** How `dependency`, landing in `scope`, resolves this round, from what the last round chose. */
async function decide(add: Resolution, dependency: PluginDependency, before: Decision | undefined, scope: "user" | "folder"): Promise<Decision> {
  if (dependency.via === "folder") return { use: "folder" };
  if (dependency.via === "npm") return before ?? { use: "pending" };
  const { cloned, fetchers } = add;
  const copy = installedCopy(add, dependency.name, scope);
  if (copy !== undefined) return { use: "installed", installed: copy };
  let fetched = cloned.get(dependency.name);
  if (fetched === undefined) {
    if (cloned.size + 1 > MAX_DEPENDENCIES) throw capPassed(add.top);
    fetched = await fetchers.git(dependency);
    if (fetched.manifest.name !== dependency.name) {
      throw new Error(`plugin dependency "${dependency.name}" (${dependency.from}) is a plugin named "${fetched.manifest.name}": a dependency's package.json names it as its dependent does.`);
    }
    cloned.set(dependency.name, fetched);
  }
  return { use: "git", fetched };
}

/** The settled set: what to fetch, install and turn on, and the folder dependencies that wait. */
async function plan(add: Resolution, wants: ReadonlyMap<string, Want>, decisions: ReadonlyMap<string, Decision>): Promise<ResolvedDependencies> {
  const { top, pluginsDir, fetchers } = add;
  // The plugins this add installs or turns on, with the plugin added: who pulls each dependency in.
  const members = new Set([
    top.name,
    ...[...decisions].filter(([, decision]) => decision.use === "npm" || decision.use === "git" || (decision.use === "installed" && decision.installed.enabled === undefined)).map(([name]) => name),
  ]);
  if (members.size - 1 > MAX_DEPENDENCIES) throw capPassed(top);
  const dependencies: PlannedDependency[] = [];
  const waiting: { name: string; from: string; by: string }[] = [];
  let bytes = 0;
  for (const [name, want] of wants) {
    const decision = decisions.get(name)!;
    const pulledInBy = [...new Set(want.by.filter((by) => members.has(by)))];
    if (decision.use === "folder" || decision.use === "pending") {
      const copy = installedCopy(add, name, want.scope);
      if (copy?.enabled === undefined) waiting.push({ name, from: want.dependency.from, by: want.by[0]! });
      continue;
    }
    if (decision.use === "installed") {
      if (decision.installed.enabled !== undefined) continue;
      const { files, hash } = await fetchers.inspect(decision.installed);
      dependencies.push({ name, version: decision.installed.manifest?.version ?? "", via: want.dependency.via === "git" ? "git" : "npm", scope: decision.installed.scope, path: decision.installed.path, files, hash, ...keysOf(decision.installed.manifest), pulledInBy });
      continue;
    }
    const fetched = decision.use === "git" ? decision.fetched : await fetchers.npm(name, decision.version);
    if (decision.use === "npm" && (fetched.manifest.name !== name || fetched.manifest.version !== decision.version)) {
      throw new Error(`the registry's tarball for ${name}@${decision.version} is a plugin named "${fetched.manifest.name}" at ${fetched.manifest.version}.`);
    }
    bytes += fetched.bytes;
    if (bytes > MAX_DEPENDENCY_BYTES) throw new Error(`plugin "${top.name}"'s dependencies total more than ${MAX_DEPENDENCY_BYTES / 1024 / 1024} MB, the most one add fetches. Nothing was added.`);
    const copy = installedCopy(add, name, want.scope);
    const replaced = copy?.scope === want.scope ? copy.enabled : undefined;
    dependencies.push({
      name,
      version: fetched.manifest.version,
      via: decision.use,
      scope: want.scope,
      path: join(pluginsDir(want.scope), name),
      tree: fetched.tree,
      files: fetched.files,
      hash: fetched.hash,
      source: fetched.source,
      ...keysOf(fetched.manifest),
      pulledInBy,
      ...(replaced === undefined ? {} : { replaces: replaced.hash }),
      // A copy added on its own stays so once replaced; a pulled-in one keeps who pulled it in.
      ...(replaced !== undefined && replaced.pulledInBy === undefined ? {} : { mark: [...new Set([...(replaced?.pulledInBy ?? []), ...pulledInBy])] }),
    });
  }
  return { dependencies, waiting };
}

/** The refusal for `top` pulling in more than {@link MAX_DEPENDENCIES} plugins. */
function capPassed(top: PluginManifest): Error {
  return new Error(`plugin "${top.name}" pulls in more than ${MAX_DEPENDENCIES} plugins, the most one add installs. Nothing was fetched or added.`);
}

/**
 * Refuse a loop among the plugins `edges` names (each plugin to the plugins it needs) that
 * reaches the plugin being added, naming the plugins in it.
 */
function refuseLoop(top: string, edges: ReadonlyMap<string, readonly string[]>): void {
  const path: string[] = [];
  const done = new Set<string>();
  const visit = (name: string): void => {
    if (path.includes(name)) {
      const loop = [...path.slice(path.indexOf(name)), name];
      throw new Error(`plugins ${loop.map((entry) => `"${entry}"`).join(" → ")} need each other, so none of them can load first. Nothing was added.`);
    }
    if (done.has(name)) return;
    path.push(name);
    for (const next of edges.get(name) ?? []) visit(next);
    path.pop();
    done.add(name);
  };
  visit(top);
}

/** The keys a plugin's manifest names, when it names any. */
function keysOf(manifest: PluginManifest | undefined): Pick<PlannedDependency, "keys"> {
  const keys = manifest?.flowState.keys;
  return keys === undefined ? {} : { keys };
}
