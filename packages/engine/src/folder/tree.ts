/**
 * Every file under a root, and the hash of that tree.
 *
 * {@link listFiles} is the one enumeration the shared walk and a plugin's
 * enable both use: the walk matches slot patterns against what it lists, and
 * {@link treeHash} hashes the same list, so the tree a person allowed and the
 * tree that fills slots are read alike. It never follows a symlink: a link or
 * an entry that can't be read is handed back as a refusal, never skipped.
 *
 * {@link readPluginTree} reads a plugin with the working-root files its
 * `package.json` → `flowState.workingRoot` names. The allow-list of what it may name
 * ({@link workingRootRefusal}) lives here, naming `.agents/skills/`,
 * `.claude/skills/` and `AGENTS.md`, because the engine is the gate: one list,
 * read by the gate and by `add`, so the two can't disagree.
 *
 * Node-only (`node:fs`).
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { PLUGIN_KIT_DIR, PLUGIN_MANIFEST } from "@flow-state-dev/core/flow-state-dir";
import { classify, ignoredEntry, openRoot, refusedIgnoredName, refusedSymlink, unreadable, type PathReport } from "./walk";

/** Why an entry under a root can't be read: a link, a failure to read it, or an ignored name that is not a file. */
export type TreeRefusalKind = "symlink" | "unreadable" | "ignored-name";

/** What {@link listFiles} found under a root. */
export interface ListedTree {
  /** Every real file, by slash-separated path relative to the root, sorted. */
  readonly files: readonly string[];
  /** Every link and every entry that could not be read, by the same paths. */
  readonly refused: readonly PathReport<TreeRefusalKind>[];
}

/**
 * List every real file under `root`, past `IGNORED_ENTRIES` files (a folder or link by one of those names is refused, {@link ignoredEntry}) and the
 * top-level names in `skip` (lowercase; matched whatever the entry's case, since
 * on a case-insensitive file system `PLUGINS/` is `plugins/`). Does not open the root: callers open it first
 * (`openRoot`), which refuses a linked root.
 *
 * With `droppings`, those ignored files are listed too: what {@link treeHash}
 * reads, and what `add` shows and installs. Only filling slots passes over them.
 * With `only`, just those top-level names are read: an app's own folder, where
 * the walk reads only what a slot's pattern reaches.
 */
export async function listFiles(
  root: string,
  skip: ReadonlySet<string> = new Set(),
  { droppings = false, only }: { droppings?: boolean; only?: ReadonlySet<string> } = {},
): Promise<ListedTree> {
  const files: string[] = [];
  const refused: PathReport<TreeRefusalKind>[] = [];
  async function walk(dir: string, prefix: string): Promise<void> {
    let names: string[];
    try {
      names = await fs.readdir(dir);
    } catch (err) {
      refused.push({ path: prefix, kind: "unreadable", error: unreadable("Folder", prefix, err as Error) });
      return;
    }
    for (const name of names.sort()) {
      if (prefix === "" && (skip.has(name.toLowerCase()) || (only !== undefined && !only.has(name)))) continue;
      const rel = prefix === "" ? name : `${prefix}/${name}`;
      const entry = await classify(path.join(dir, name));
      const ignored = ignoredEntry(name, entry);
      if (ignored === "skip" && !droppings) continue;
      if (ignored === "refuse") refused.push({ path: rel, kind: "ignored-name", error: refusedIgnoredName(rel, entry) });
      else if (entry.kind === "symlink") refused.push({ path: rel, kind: "symlink", error: refusedSymlink("entry", rel) });
      else if (entry.kind === "unreadable") refused.push({ path: rel, kind: "unreadable", error: unreadable("Entry", rel, entry.error) });
      else if (entry.kind === "directory") await walk(path.join(dir, name), rel);
      else if (entry.kind === "file") files.push(rel);
    }
  }
  await walk(root, "");
  return { files: files.sort(), refused };
}

/**
 * The sha256 of the tree at `root`: every regular file's path and bytes, in
 * path order, `IGNORED_ENTRIES` files included, since a plugin's code can
 * load a file by any name. A plugin is enabled by this hash, and `add` records
 * it, so a changed byte, an added file (an OS dropping too) or a rename all
 * change it.
 *
 * @throws Error when the root is a link or unreadable, or when anything under
 *   it is a link or can't be read: such a tree is never enabled.
 */
export async function treeHash(root: string): Promise<string> {
  return (await readTree(root)).hash;
}

/**
 * What a developer-mode plugin's source folder is hashed and read past: its repository, and the
 * author's own `npm install`, which runs there with scripts, dev libraries and links. The rest of
 * the folder is the plugin, held to its hash like any.
 */
export const DEVELOPER_SKIP: ReadonlySet<string> = new Set([".git", "node_modules"]);

/**
 * Why the developer-mode folder at `folder` can't be trusted as this process's user's, or `undefined`.
 * Its `node_modules` is past the hash, so only its owner may write it: it must be this user's, and
 * neither world-writable nor group-writable by a group other than this user's own.
 */
export async function developerFolderProblem(folder: string): Promise<string | undefined> {
  if (process.getuid === undefined || process.getgid === undefined) return undefined;
  const { uid, gid, mode } = await fs.lstat(folder);
  if (uid !== process.getuid()) return `${folder} isn't yours (its owner is user ${uid}): a plugin in developer mode is trusted as its folder's owner's, so only your own folder is linked. Add a pack of it instead.`;
  if ((mode & 0o002) !== 0 || ((mode & 0o020) !== 0 && gid !== process.getgid())) {
    return `others can write it (${folder}, mode ${(mode & 0o777).toString(8)}): its node_modules runs as yours, so a developer folder is one only you can write. Run chmod go-w on it.`;
  }
  return undefined;
}

/** A tree as one pass read it: its {@link treeHash}, its total size, and each file's bytes, the ones hashed. */
export interface ReadTree {
  readonly hash: string;
  readonly bytes: number;
  /** Each listed file's bytes, by its path, in path order. */
  readonly contents: ReadonlyMap<string, Buffer>;
}

/** Why {@link hashFiles} stops: the most the files may total, and the error it refuses with. */
export interface TreeCap {
  readonly maxBytes: number;
  readonly tooLarge: () => Error;
  /** Which files' bytes are handed back in `contents`; every file's when absent. Every file is hashed either way. */
  readonly retain?: (file: string) => boolean;
}

/**
 * {@link treeHash}'s tree, kept: the root opened and listed as `treeHash` does,
 * each file read once, and the bytes hashed handed back, so a caller uses
 * exactly the content the hash is of, never a later read.
 *
 * With `skip`, those top-level names are left out, as {@link listFiles} leaves them
 * ({@link DEVELOPER_SKIP} for a developer-mode plugin's source folder).
 *
 * @throws Error as {@link treeHash} does, or `cap.tooLarge()` (see {@link hashFiles}).
 */
export async function readTree(root: string, cap?: TreeCap, skip: ReadonlySet<string> = new Set()): Promise<ReadTree> {
  await openRoot(root, "plugin folder");
  const { files, refused } = await listFiles(root, skip, { droppings: true });
  if (refused.length > 0) {
    throw new Error(`${refused.map((report) => report.error.message).join("; ")} (${root})`);
  }
  return hashFiles(root, files, cap);
}

/**
 * The {@link treeHash} of `files` under `root`, as {@link listFiles} listed
 * them, their total size, and the bytes hashed (those `cap.retain` keeps): each file read once. For a
 * caller that has the listing already (`add`), so the hash it records is of
 * exactly the files it shows and installs.
 *
 * With `cap`, each file's size is checked before it is read, and the tree is
 * refused with `cap.tooLarge()` before any file that would take the total past
 * `cap.maxBytes` is read.
 */
export async function hashFiles(root: string, files: readonly string[], cap?: TreeCap): Promise<ReadTree> {
  const tree = createHash("sha256");
  const contents = new Map<string, Buffer>();
  let total = 0;
  for (const file of files) {
    const absolute = path.join(root, ...file.split("/"));
    if (cap !== undefined && total + (await fs.lstat(absolute)).size > cap.maxBytes) throw cap.tooLarge();
    const bytes = await fs.readFile(absolute);
    total += bytes.length;
    if (cap !== undefined && total > cap.maxBytes) throw cap.tooLarge(); // grew between the size check and the read
    if (cap?.retain === undefined || cap.retain(file)) contents.set(file, bytes);
    tree.update(`${file}\0${createHash("sha256").update(bytes).digest("hex")}\n`);
  }
  return { hash: tree.digest("hex"), bytes: total, contents };
}

/**
 * Why a plugin is refused before anything outside its folder is read: its
 * `workingRoot` names a path off the allow-list, or it is in the user scope.
 * The gate lists it as not enabled, with this message; `add` refuses it.
 */
export class PluginRefused extends Error {}

/** The working-root folders a plugin's `workingRoot` may name, or any path under them. */
const WORKING_ROOT_FOLDERS: readonly string[] = [".agents/skills/", ".claude/skills/"];
/** The working-root files a plugin's `workingRoot` may name. */
const WORKING_ROOT_FILES: ReadonlySet<string> = new Set(["AGENTS.md"]);

/** Whether `rel` is a plain relative path: no leading `/`, drive, backslash, empty, `.` or `..` segment, and no glob character. */
function plainPath(rel: string): boolean {
  if (rel.length === 0 || rel.startsWith("/") || /^[A-Za-z]:/.test(rel) || /[\\*?[\]{}()!]/.test(rel)) return false;
  const segments = (rel.endsWith("/") ? rel.slice(0, -1) : rel).split("/");
  return segments.every((segment) => segment !== "" && segment !== "." && segment !== "..");
}

/**
 * The one rule for what a plugin's `workingRoot` may name, read by the gate and
 * by `add` through {@link readPluginTree}: `.agents/skills/`, `.claude/skills/`,
 * a path under either, or `AGENTS.md`. Anything else (a settings file, `.env`,
 * `.mcp.json`, hooks, `.flow-state/`) refuses the whole plugin, naming the path.
 *
 * @returns Why `target` is refused, or `undefined` when it is allowed.
 */
export function workingRootRefusal(target: string): string | undefined {
  const allowed = plainPath(target) && (WORKING_ROOT_FILES.has(target) || WORKING_ROOT_FOLDERS.some((folder) => target.startsWith(folder)));
  if (allowed) return undefined;
  return `its package.json's flowState.workingRoot names "${target}"; a plugin may name only ${[...WORKING_ROOT_FOLDERS, ...WORKING_ROOT_FILES].map((entry) => `"${entry}"`).join(", ")}, or a path under those folders`;
}

/** A plugin as the gate and `add` read it: its own tree, and the working-root files its `package.json` → `flowState.workingRoot` names. */
export interface PluginTree extends ReadTree {
  /** The named working-root files, by path from the working root, sorted; empty for a plugin with no `workingRoot`. */
  readonly workingRootFiles: readonly string[];
  /** Each named file in `contents`, by its plugin path, mapped to its path from the working root. */
  readonly named: ReadonlyMap<string, string>;
  /** Its `package.json`, parsed from the bytes hashed; `undefined` when there is none or it isn't JSON. For the host's manifest check, so it isn't read again. */
  readonly manifest: unknown;
}

/**
 * A plugin's tree and its enable hash, the one read the gate, `add` and the
 * put-back share. With no `workingRoot` in its `package.json` → `flowState`, exactly
 * {@link readTree}'s (or {@link hashFiles}' over `files`). With one, each
 * named working-root path is checked against {@link workingRootRefusal},
 * listed (a link anywhere on the way is refused, never followed), and each
 * file read once; the hash is the sha256 of the plugin folder's digest and the
 * named files' digest, and `contents` holds the named files under the plugin
 * paths they map to, so what fills is what was hashed. `cap` covers both.
 *
 * @param options.workingRoot The folder holding the plugin's `.flow-state/`; absent in the user scope, which refuses a plugin with `workingRoot`.
 * @param options.files The plugin's files, when the caller listed them (`add`).
 * @param options.skip Top-level names left out of the plugin's own read, as `readTree` takes them (`DEVELOPER_SKIP` for a developer-mode source folder).
 * @throws PluginRefused for a path off the allow-list, a malformed map, or no working root;
 *   Error as {@link readTree} does, naming a link or an unreadable entry; or `cap.tooLarge()`.
 */
export async function readPluginTree(
  pluginPath: string,
  options: { readonly workingRoot?: string; readonly files?: readonly string[]; readonly cap?: TreeCap; readonly skip?: ReadonlySet<string> } = {},
): Promise<PluginTree> {
  const { cap } = options;
  const own = options.files === undefined ? await readTree(pluginPath, cap, options.skip) : await hashFiles(pluginPath, options.files, cap);
  const manifest = parsedJson(own.contents.get(PLUGIN_MANIFEST));
  const named = workingRootOf(manifest);
  if (named === undefined) return { ...own, workingRootFiles: [], named: new Map(), manifest };
  if (options.workingRoot === undefined) {
    throw new PluginRefused("its package.json's flowState.workingRoot reads files of the folder it is added to, so it is added to a folder scope's .flow-state/ only, never the user scope");
  }
  const workingRoot = options.workingRoot;
  const mapped = new Map<string, string>();
  for (const [into, target] of Object.entries(named)) {
    const refusal = workingRootRefusal(target);
    if (refusal !== undefined) throw new PluginRefused(refusal);
    const top = into.split("/")[0]!;
    if (!plainPath(into) || into.endsWith("/") !== target.endsWith("/") || top === PLUGIN_MANIFEST || top === PLUGIN_KIT_DIR) {
      throw new PluginRefused(`its package.json's flowState.workingRoot maps "${target}" to "${into}"; a key is a path in the plugin, outside package.json and kit/, ending in "/" exactly when its target does`);
    }
    for (const file of await workingRootListing(workingRoot, target)) {
      const at = target.endsWith("/") ? `${into}${file.slice(target.length)}` : into;
      if (own.contents.has(at) || mapped.has(at)) throw new PluginRefused(`its package.json's flowState.workingRoot maps "${file}" to "${at}", a path the plugin already has`);
      mapped.set(at, file);
    }
  }
  const files = [...new Set(mapped.values())].sort();
  const remaining: TreeCap | undefined = cap === undefined ? undefined : { maxBytes: cap.maxBytes - own.bytes, tooLarge: cap.tooLarge };
  const namedTree = await hashFiles(workingRoot, files, remaining);
  const contents = new Map(own.contents);
  for (const [at, file] of [...mapped].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))) contents.set(at, namedTree.contents.get(file)!);
  const hash = createHash("sha256").update(`${own.hash}\n${namedTree.hash}`).digest("hex");
  return { hash, bytes: own.bytes + namedTree.bytes, contents, workingRootFiles: files, named: mapped, manifest };
}

/** `bytes` parsed as JSON, or `undefined` when absent or not JSON (the host's manifest check refuses that one). */
function parsedJson(bytes: Buffer | undefined): unknown {
  try {
    return bytes === undefined ? undefined : JSON.parse(bytes.toString("utf8"));
  } catch {
    // Read as no workingRoot: the host's manifest check (the gate's `plugin` answer, and `add`) refuses a malformed package.json.
    return undefined;
  }
}

/**
 * The `workingRoot` map of a plugin's parsed `package.json` (under `flowState`), or `undefined`
 * when it names none or doesn't read.
 *
 * @throws PluginRefused when `workingRoot` is there but not an object of paths.
 */
function workingRootOf(parsed: unknown): Readonly<Record<string, string>> | undefined {
  const flowState = typeof parsed === "object" && parsed !== null ? (parsed as { flowState?: unknown }).flowState : undefined;
  if (typeof flowState !== "object" || flowState === null || !Object.hasOwn(flowState, "workingRoot")) return undefined;
  const named = (flowState as { workingRoot: unknown }).workingRoot;
  if (typeof named !== "object" || named === null || Array.isArray(named) || Object.values(named).some((target) => typeof target !== "string")) {
    throw new PluginRefused("its package.json's flowState.workingRoot is not an object of plugin paths to working-root paths");
  }
  return named as Record<string, string>;
}

/**
 * The files at `target` under `root`, by path from `root`: none when it is
 * absent, the file itself, or every file under the folder. Every segment on
 * the way is checked, so a link anywhere is refused, naming it, and never
 * followed.
 */
async function workingRootListing(root: string, target: string): Promise<string[]> {
  const folder = target.endsWith("/");
  const segments = (folder ? target.slice(0, -1) : target).split("/");
  for (let index = 1; index <= segments.length; index++) {
    const rel = segments.slice(0, index).join("/");
    const entry = await classify(path.join(root, ...segments.slice(0, index)));
    if (entry.kind === "absent") return [];
    if (entry.kind === "symlink") throw refusedSymlink("path", rel);
    if (entry.kind === "unreadable") throw unreadable("Entry", rel, entry.error);
    const last = index === segments.length;
    if (last ? entry.kind !== (folder ? "directory" : "file") : entry.kind !== "directory") {
      throw new Error(`"${rel}" is not a ${last && !folder ? "file" : "folder"} (${root})`);
    }
  }
  if (!folder) return [target];
  const { files, refused } = await listFiles(path.join(root, ...segments), new Set(), { droppings: true });
  if (refused.length > 0) throw new Error(`${refused.map((report) => report.error.message).join("; ")} (${path.join(root, ...segments)})`);
  return files.map((file) => `${target}${file}`);
}
