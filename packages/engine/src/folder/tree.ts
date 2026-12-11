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
import { IGNORED_ENTRIES, classify, openRoot, refusedSymlink, unreadable, type PathReport } from "./walk";

/** Why an entry under a root can't be read: a link, or a failure to read it. */
export type TreeRefusalKind = "symlink" | "unreadable";

/** What {@link listFiles} found under a root. */
export interface ListedTree {
  /** Every real file, by slash-separated path relative to the root, sorted. */
  readonly files: readonly string[];
  /** Every link and every entry that could not be read, by the same paths. */
  readonly refused: readonly PathReport<TreeRefusalKind>[];
}

/**
 * Whether a top-level `name` is one of the layout names in `skip` (all
 * lowercase), whatever its case: on a case-insensitive file system `PLUGINS/`
 * is `plugins/`, so it must be skipped alike.
 */
export const inLayout = (skip: ReadonlySet<string>, name: string): boolean => skip.has(name.toLowerCase());

/**
 * List every real file under `root`, past {@link IGNORED_ENTRIES} and the
 * top-level names in `skip` ({@link inLayout}). Does not open the root: callers open it first
 * (`openRoot`, `openKitFolder`), which refuses a linked root.
 */
export async function listFiles(root: string, skip: ReadonlySet<string> = new Set()): Promise<ListedTree> {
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
      if (IGNORED_ENTRIES.has(name) || (prefix === "" && inLayout(skip, name))) continue;
      const rel = prefix === "" ? name : `${prefix}/${name}`;
      const entry = await classify(path.join(dir, name));
      if (entry.kind === "symlink") refused.push({ path: rel, kind: "symlink", error: refusedSymlink("entry", rel) });
      else if (entry.kind === "unreadable") refused.push({ path: rel, kind: "unreadable", error: unreadable("Entry", rel, entry.error) });
      else if (entry.kind === "directory") await walk(path.join(dir, name), rel);
      else if (entry.kind === "file") files.push(rel);
    }
  }
  await walk(root, "");
  return { files: files.sort(), refused };
}

/**
 * The sha256 of the tree at `root`: every file's path and bytes, in path
 * order, past {@link IGNORED_ENTRIES}. A plugin is enabled by this hash, and
 * `add` records it, so a changed byte, an added file or a rename all change it.
 *
 * @throws Error when the root is a link or unreadable, or when anything under
 *   it is a link or can't be read: such a tree is never enabled.
 */
export async function treeHash(root: string): Promise<string> {
  await openRoot(root, "plugin folder");
  const { files, refused } = await listFiles(root);
  if (refused.length > 0) {
    throw new Error(`${refused.map((report) => report.error.message).join("; ")} (${root})`);
  }
  const tree = createHash("sha256");
  for (const file of files) {
    const bytes = await fs.readFile(path.join(root, ...file.split("/")));
    tree.update(`${file}\0${createHash("sha256").update(bytes).digest("hex")}\n`);
  }
  return tree.digest("hex");
}
