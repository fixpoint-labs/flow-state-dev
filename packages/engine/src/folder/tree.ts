/**
 * Every file under a root, and the hash of that tree.
 *
 * {@link listFiles} is the one enumeration the shared walk and a plugin's
 * enable both use: the walk matches slot patterns against what it lists, and
 * {@link treeHash} hashes the same list, so the tree a person allowed and the
 * tree that fills slots are read alike. It never follows a symlink: a link or
 * an entry that can't be read is handed back as a refusal, never skipped.
 *
 * Node-only (`node:fs`).
 */
import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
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
