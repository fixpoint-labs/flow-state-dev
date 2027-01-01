/**
 * Which files git ignores in a worktree that nothing would rebuild.
 *
 * Removing a worktree takes every file git ignores with it, and git does not
 * count them as changes. Most of that is output a build or an install makes
 * again (`node_modules`, `dist`, `.next`). Some of it is somebody's work: a
 * design mockup a run wrote into an ignored `ideas/` folder, a local config
 * copied in by hand. {@link handMadeIgnored} names the second kind, so a sweep
 * can keep what it finds. It keeps on doubt: only entries whose name is a
 * known kind of rebuildable output are let go, and anything else counts.
 */
import { hostGit } from "./host-git";

/** Directory names that hold output a build, install or tool writes again. */
const REBUILDABLE_DIRS: ReadonlySet<string> = new Set([
  "dist",
  "build",
  ".turbo",
  ".docusaurus",
  ".vite",
  ".cache",
  ".parcel-cache",
  "coverage",
  "test-results",
]);

/** File names and suffixes of the same kind: compiler caches and the operating system's litter. */
const REBUILDABLE_FILE = /(?:\.tsbuildinfo|^\.DS_Store|^next-env\.d\.ts)$/;

/** `path` as segments, with no empty one (a listed folder ends in `/`). */
const segmentsOf = (path: string) => path.split("/").filter((segment) => segment !== "");

/** Whether `inside` is `folder` or a path under it. */
const within = (folder: readonly string[], inside: readonly string[]) => folder.length <= inside.length && folder.every((segment, at) => inside[at] === segment);

/**
 * Whether `entry`, a path git listed as ignored (a folder ends in `/`), is output something makes again.
 * A folder counts by its own name (`packages/app/dist/`), or by sitting under `node_modules`. Its name
 * is not enough to excuse a file, or anything under a folder that isn't itself listed: `ideas/build/home.html`
 * is somebody's work whatever its parent is called. Then the caller's `also` folders, and the file kinds.
 */
function isRebuildable(entry: string, also: readonly (readonly string[])[]): boolean {
  const segments = segmentsOf(entry);
  if (also.some((folder) => within(folder, segments))) return true;
  // `.husky/_` is what `husky install` writes, its own .gitignore included.
  if (segments[0] === ".husky" && segments[1] === "_") return true;
  if (segments.includes("node_modules")) return true;
  const last = segments.at(-1) ?? "";
  if (entry.endsWith("/") && (REBUILDABLE_DIRS.has(last) || /^\.next(?:-.*)?$/.test(last))) return true;
  return REBUILDABLE_FILE.test(last);
}

/**
 * The files and folders git ignores in the worktree at `cwd` that are not a
 * known kind of rebuildable output, as paths from `cwd` (a folder ends in
 * `/`): an ignored folder is named once, not by what is in it. `rebuildable`
 * names more folders (from `cwd`, `/` or `\` between names) the caller's own
 * app writes and makes again; the host's run files are one. Empty when
 * there are none. `null` when git could not say, which a caller treats as
 * "there may be some".
 */
export async function handMadeIgnored(cwd: string, options: { timeoutMs?: number; rebuildable?: readonly string[] } = {}): Promise<readonly string[] | null> {
  // A folder with no name would be a prefix of every path, and `..` leaves the worktree: neither can excuse a file.
  const also = (options.rebuildable ?? []).map((folder) => segmentsOf(folder.replaceAll("\\", "/"))).filter((folder) => folder.length > 0 && !folder.includes(".."));
  const run = async (args: string[]) => (await hostGit(args, { cwd, timeoutMs: options.timeoutMs ?? 30_000 })).stdout.split("\0").filter((entry) => entry !== "");
  try {
    // `status` names each ignored thing once, a folder whole. (`ls-files --directory` also names every folder above one.)
    const ignored = (await run(["--no-optional-locks", "status", "--porcelain=v1", "-z", "--ignored=matching", "--untracked-files=all"]))
      .filter((line) => line.startsWith("!! "))
      .map((line) => line.slice(3));
    const held: string[] = [];
    for (const entry of ignored) {
      // A folder named whole that holds a folder of `also` hides what else is in it: look inside.
      const parts = segmentsOf(entry);
      const holdsOne = entry.endsWith("/") && also.some((folder) => folder.length > parts.length && within(parts, folder));
      const found = holdsOne ? await run(["ls-files", "--others", "--ignored", "--exclude-standard", "-z", "--", entry]) : [entry];
      for (const path of found) if (!isRebuildable(path, also)) held.push(path);
    }
    return held;
  } catch {
    return null;
  }
}
