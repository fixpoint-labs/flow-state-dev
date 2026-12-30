// FIX-3337 D3: a package or Git plugin's libraries install with npm, after the yes, from its lockfile.
/**
 * A plugin's libraries: the packages its `package.json` → `dependencies` names, installed by npm
 * from its `package-lock.json` into its own `node_modules`.
 *
 * - {@link readLibraries} reads what the card shows, before anything runs: each library the
 *   lockfile installs (not a dev or peer one, which `--omit` leaves out), and whether it carries an
 *   install script (`hasInstallScript`). A plugin with libraries and no lockfile, a `.npmrc` or an
 *   `npm-shrinkwrap.json` in its tree, a lockfile npm can't install from, or an entry that links to a
 *   folder is refused by name.
 * - {@link installLibraries} runs after the yes, never before, in a copy of the shown tree it
 *   first checks still hashes to the hash shown: `npm ci --omit=dev --omit=peer --ignore-scripts`,
 *   against one registry named on the command line, with empty user and global npm config, a temp
 *   `HOME` (so a fresh cache) and no token in its environment. It then holds what npm laid down to
 *   what the card listed, since npm reads more than the lockfile (a dependency named by address).
 *   Only then, and only when the caller allows the libraries' install scripts, it
 *   installs once more with them on, from the cache that first install filled: npm runs the scripts
 *   of the libraries it was held to, and leaves out an optional one whose script fails. It hands
 *   back the installed tree, `node_modules` included, and its hash: what the enable records, so a
 *   changed `node_modules` fails the gate.
 *
 * Where the lockfile may send npm is `add`'s check (`librariesOf`, by {@link isRegistryAddress}),
 * run before the card is shown.
 */
import { constants, existsSync, readFileSync } from "node:fs";
import { copyFile, mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { delimiter, join, posix } from "node:path";
import { PLUGIN_INSTALLED_MAX_BYTES, PLUGIN_LIBRARIES_DIR, PLUGIN_LOCKFILE } from "@flow-state-dev/core/flow-state-dir";
import { hashFiles, listFiles } from "@flow-state-dev/engine/folder";
import { run } from "@flow-state-dev/workspace";
import { valid } from "semver";
import { hostUserFolder } from "../../scopes";
import { getAt, readSettingsFile } from "../../settings";
import type { PluginManifest } from "./manifest";

/** The npm config file no plugin's tree may hold: its author, not the person adding it, would configure npm. */
const NPMRC = ".npmrc";
/** The lockfile npm installs from before the one the card is read from. */
const SHRINKWRAP = "npm-shrinkwrap.json";
/** A library's name as npm publishes one: with no character that would change the address built from it. */
const LIBRARY_NAME = /^(?:@[\w.~-]+\/)?[\w.~-]+$/;
/** The longest `npm ci` may take. */
const NPM_TIMEOUT_MS = 10 * 60_000;

/** One library a plugin's lockfile installs, as the card lists it. */
export interface PluginLibrary {
  /** The name it is published under: for an alias (`"pad": "npm:left-pad@1"`), the library's own. */
  readonly name: string;
  readonly version: string;
  /** Whether it carries an install script: one that runs at Add only when scripts are allowed. */
  readonly installScript: boolean;
}

/** What a plugin's lockfile installs, read before anything runs. */
export interface LibraryPlan {
  readonly libraries: readonly PluginLibrary[];
  /** Each address npm would fetch a library from, by library. */
  readonly resolved: readonly { readonly library: PluginLibrary; readonly url: string }[];
}

/** Where npm records what it laid down, in the lockfile's own shape. */
const INSTALLED_LOCKFILE = ".package-lock.json";

/** A lockfile entry, as npm writes one under `packages`. */
interface LockEntry {
  /** Written only where it differs from the folder's: an alias. */
  readonly name?: unknown;
  readonly version?: unknown;
  readonly resolved?: unknown;
  readonly link?: unknown;
  readonly dev?: unknown;
  readonly peer?: unknown;
  readonly hasInstallScript?: unknown;
}

/**
 * What the lockfile of the plugin at `tree` (`files` its listing, `manifest` its `package.json`)
 * installs; `undefined` for a plugin with no libraries, which needs no npm. `label` names it.
 *
 * @throws Error naming a `.npmrc` or an `npm-shrinkwrap.json` in the tree, a missing lockfile, one
 *   that isn't npm's v2 or v3 shape, or an entry that links to a folder or names no published library.
 */
export function readLibraries(tree: string, files: readonly string[], manifest: PluginManifest, label: string): LibraryPlan | undefined {
  if (Object.keys(manifest.dependencies ?? {}).length === 0) return undefined;
  const npmrc = files.filter((file) => posix.basename(file) === NPMRC);
  if (npmrc.length > 0) {
    throw new Error(`${label} holds ${npmrc.map((file) => `"${file}"`).join(", ")}: npm is never configured by a plugin's tree, since its author, not the person adding it, wrote it. Delete it and pack again.`);
  }
  if (files.includes(SHRINKWRAP)) {
    throw new Error(`${label} holds "${SHRINKWRAP}": npm would install from it, not from the ${PLUGIN_LOCKFILE} its card is read from. Delete it and pack again.`);
  }
  if (!files.includes(PLUGIN_LOCKFILE)) {
    throw new Error(`${label} has libraries in package.json's "dependencies" and no ${PLUGIN_LOCKFILE}: a plugin with libraries ships its lockfile, so what installs is what the card shows. Run npm install in its folder, then pack it again.`);
  }
  let lock: { packages?: unknown };
  try {
    lock = JSON.parse(readFileSync(join(tree, PLUGIN_LOCKFILE), "utf8")) as { packages?: unknown };
  } catch (error) {
    throw new Error(`${label}'s ${PLUGIN_LOCKFILE} does not read: ${(error as Error).message}`);
  }
  if (typeof lock !== "object" || lock === null || typeof lock.packages !== "object" || lock.packages === null) {
    throw new Error(`${label}'s ${PLUGIN_LOCKFILE} has no "packages": it is npm's lockfile version 2 or 3 that installs a plugin's libraries. Run npm install in its folder with npm 7 or later.`);
  }
  const libraries: PluginLibrary[] = [];
  const resolved: { library: PluginLibrary; url: string }[] = [];
  const packages = lock.packages as Record<string, LockEntry>;
  // Every entry npm ci lays down, nested ones too, not only the direct dependencies: the card
  // shows all of what is installed, and each one's resolved address is checked.
  for (const [path, value] of Object.entries(packages)) {
    if (path === "") continue;
    const name = libraryName(path, value);
    // A folder dependency (`file:`) in peerDependencies: npm links it, and flags the folder it links to (keyed by its path from the plugin) as a peer.
    if (value.link === true && typeof value.resolved === "string" && packages[posix.normalize(value.resolved)]?.peer === true) continue;
    if (value.link === true) throw new Error(`${label}'s ${PLUGIN_LOCKFILE} links "${name}" to a folder (${String(value.resolved)}): a plugin's libraries install from the registry, never a folder.`);
    // Left out by `--omit=dev --omit=peer`: never fetched, never installed.
    if (value.dev === true || value.peer === true) continue;
    const version = String(value.version);
    if (!LIBRARY_NAME.test(name) || valid(version) === null) throw new Error(`${label}'s ${PLUGIN_LOCKFILE} lists "${name}" at version "${version}", which no registry serves. Run npm install in its folder, then pack it again.`);
    const library = { name, version, installScript: value.hasInstallScript === true };
    libraries.push(library);
    if (value.resolved !== undefined) resolved.push({ library, url: String(value.resolved) });
  }
  return { libraries, resolved };
}

/** The library a lockfile entry installs: the name it carries, an alias's, else what follows its path's last `node_modules/`. */
function libraryName(path: string, { name }: LockEntry): string {
  if (typeof name === "string") return name;
  const at = path.lastIndexOf(`${PLUGIN_LIBRARIES_DIR}/`);
  return at < 0 ? path : path.slice(at + PLUGIN_LIBRARIES_DIR.length + 1);
}

/**
 * Whether `url` is where `registry` serves this version of this library. The host alone is not
 * enough: a lockfile can name one library and give the address of another on the same registry.
 */
export function isRegistryAddress(url: string, { name, version }: Pick<PluginLibrary, "name" | "version">, registry: string): boolean {
  return url === `${registry.replace(/\/$/, "")}/${name}/-/${posix.basename(name)}-${version}.tgz`;
}

/**
 * Hold what npm laid down in `tree` to `shown`, the libraries the card listed: each by name and
 * version, from its own address on `registry`. One with no address recorded is that library too:
 * npm asked the registry for the name and version, or found it inside a listed library's archive.
 * An optional library left out for this platform is fine.
 *
 * @throws Error naming the first library that isn't one of them, or came from elsewhere.
 */
function checkInstalled(tree: string, shown: readonly PluginLibrary[], label: string, registry: string): void {
  // Every library left out: npm lays down nothing, and records nothing.
  if (!existsSync(join(tree, PLUGIN_LIBRARIES_DIR))) return;
  const listed = new Set(shown.map((library) => `${library.name}@${library.version}`));
  const { packages } = JSON.parse(readFileSync(join(tree, PLUGIN_LIBRARIES_DIR, INSTALLED_LOCKFILE), "utf8")) as { packages: Record<string, LockEntry> };
  for (const [path, entry] of Object.entries(packages)) {
    // A folder a peer links to is recorded by its own path: npm puts nothing of it in the tree.
    if (!path.startsWith(`${PLUGIN_LIBRARIES_DIR}/`)) continue;
    const [name, version, from] = [libraryName(path, entry), String(entry.version), entry.resolved];
    if (listed.has(`${name}@${version}`) && (from === undefined || isRegistryAddress(String(from), { name, version }, registry))) continue;
    throw new Error(`${label}: npm installed "${name}@${version}"${from === undefined ? "" : ` from ${String(from)}`}, which its card didn't show, so nothing is added. The plugin's ${PLUGIN_LOCKFILE} isn't all that npm installs it from.`);
  }
}

/**
 * The `npm` this host runs, from its `PATH`.
 *
 * @throws Error naming `label`, the plugin that needs it, on a host with no npm.
 */
export function hostNpm(label: string): string {
  const names = process.platform === "win32" ? ["npm.cmd", "npm.exe"] : ["npm"];
  for (const dir of (process.env.PATH ?? "").split(delimiter)) {
    if (dir === "") continue;
    for (const name of names) if (existsSync(join(dir, name))) return join(dir, name);
  }
  throw new Error(`${label} has libraries, which install with npm, and this host has no npm on its PATH. Install Node.js with npm, or add a plugin with no libraries.`);
}

/**
 * Install the libraries of the shown tree at `tree` (`files`, hashing to `hash`, its card listing
 * `libraries`) into a copy under `work`, as the module header says, and hand back the installed
 * tree: its folder, every file in it with `node_modules`, and its hash.
 *
 * @throws Error when the copy no longer hashes to `hash`, npm fails or lays down a library the
 *   card didn't list, it writes a link, or the installed tree passes `PLUGIN_INSTALLED_MAX_BYTES`;
 *   each names `label`.
 */
export async function installLibraries(
  shown: { readonly tree: string; readonly files: readonly string[]; readonly hash: string; readonly libraries: readonly PluginLibrary[] },
  { work, label, registry, scripts }: { readonly work: string; readonly label: string; readonly registry: string; readonly scripts: boolean },
): Promise<{ tree: string; files: readonly string[]; hash: string }> {
  const npm = hostNpm(label);
  const root = await mkdtemp(join(work, "npm-"));
  const tree = join(root, "tree");
  for (const file of shown.files) {
    await mkdir(join(tree, file, ".."), { recursive: true });
    await copyFile(join(shown.tree, file), join(tree, file), constants.COPYFILE_EXCL);
  }
  const copied = await hashFiles(tree, shown.files);
  if (copied.hash !== shown.hash) throw new Error(`${label} changed since its card: it hashes to ${copied.hash} now, not ${shown.hash}, so nothing is installed. Add it again.`);
  // The plugin's own lifecycle scripts never run: the card's switch is for its libraries' scripts.
  // npm runs from a package.json without them, and the shown one is put back after.
  const manifestPath = join(tree, "package.json");
  const shownManifest = readFileSync(manifestPath, "utf8");
  if (scripts) await writeFile(manifestPath, JSON.stringify(withoutLifecycleScripts(JSON.parse(shownManifest) as Record<string, unknown>)));
  const home = join(root, "home");
  await mkdir(home);
  const userconfig = join(root, "user.npmrc");
  const globalconfig = join(root, "global.npmrc");
  await writeFile(userconfig, "");
  await writeFile(globalconfig, "");
  const runNpm = (...args: string[]) =>
    run(
      npm,
      [
        ...args,
        `--registry=${registry}`,
        `--userconfig=${userconfig}`,
        `--globalconfig=${globalconfig}`,
        // No links in the tree: the walk and the gate refuse one. With scripts on, a script may call a
        // library's command by name, so npm links them, and the links are removed after.
        ...(scripts ? [] : ["--no-bin-links"]),
        "--no-audit",
        "--no-fund",
        "--no-update-notifier",
      ],
      // The child's environment is the workspace base (no credential), with a HOME of its own: no npm token reaches it.
      { cwd: tree, timeoutMs: NPM_TIMEOUT_MS, env: { HOME: home, npm_config_cache: join(home, ".npm") } },
    ).catch((error: { stderr?: string; message: string }) => {
      throw new Error(`${label}: npm ${args[0]} could not install its libraries: ${error.stderr?.trim() || error.message}`, { cause: error });
    });
  const install = ["ci", "--omit=dev", "--omit=peer"];
  await runNpm(...install, "--ignore-scripts");
  checkInstalled(tree, shown.libraries, label, registry);
  if (scripts) await runNpm(...install, "--prefer-offline");
  await writeFile(manifestPath, shownManifest);
  if (scripts) await removeCommandLinks(join(tree, PLUGIN_LIBRARIES_DIR));
  const { files, refused } = await listFiles(tree, new Set(), { droppings: true });
  if (refused.length > 0) throw new Error(`${label}: npm wrote what a plugin can't hold: ${refused.map((entry) => entry.error.message).join("; ")}`);
  const tooLarge = () => new Error(`${label} holds more than ${PLUGIN_INSTALLED_MAX_BYTES / 1024 / 1024} MB once its libraries are installed; a plugin holds at most that.`);
  const { hash } = await hashFiles(tree, files, { maxBytes: PLUGIN_INSTALLED_MAX_BYTES, tooLarge, retain: () => false });
  return { tree, files, hash };
}

/** npm's lifecycle scripts for the package it installs in: `npm ci` runs these of the root package when scripts are on. */
const LIFECYCLE_SCRIPTS = ["preinstall", "install", "postinstall", "prepublish", "preprepare", "prepare", "postprepare"];

function withoutLifecycleScripts(manifest: Record<string, unknown>): Record<string, unknown> {
  if (typeof manifest.scripts !== "object" || manifest.scripts === null) return manifest;
  const scripts = Object.fromEntries(Object.entries(manifest.scripts).filter(([name]) => !LIFECYCLE_SCRIPTS.includes(name)));
  return { ...manifest, scripts };
}

/** Remove every `.bin` folder of command links npm made under `dir`, nested packages' too. */
async function removeCommandLinks(dir: string): Promise<void> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const path = join(dir, entry.name);
    if (entry.name === ".bin") await rm(path, { recursive: true, force: true });
    else await removeCommandLinks(path);
  }
}

/** Where safe mode is set: the host user's own `settings.json`, never a folder's, which a repository's author could write. */
const SAFE_MODE_KEY = ["plugins", "safeMode"] as const;

/**
 * Whether safe mode is on: it keeps install scripts off for every package and Git plugin, unless a
 * card's switch allows them for one. On unless the host user's `~/.flow-state/settings.json` sets
 * `plugins.safeMode` to `false`; a file that doesn't read leaves it on.
 */
export function safeModeOn(): boolean {
  try {
    return getAt(readSettingsFile(hostUserFolder()), SAFE_MODE_KEY) !== false;
  } catch {
    return true;
  }
}
