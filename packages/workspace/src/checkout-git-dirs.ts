/**
 * The git directories a run's checkout keeps outside itself, for a sandbox
 * that has to name what a run may write.
 *
 * A run's checkout is a linked worktree: its index, `HEAD` and `FETCH_HEAD`
 * live in the repository's `worktrees/<name>`, and its objects, refs and
 * reflogs in the repository's common git dir. A sandbox that lets the run
 * write only its working directory leaves it unable to add, commit, fetch or
 * push.
 *
 * Only those four are named, never the common dir itself: its `config` and
 * `hooks` are what git obeys when a person or the host later runs git in the
 * primary checkout, so a run that could write them could run code outside its
 * sandbox. What that leaves unwritable: `packed-refs` (deleting a ref fails;
 * an update warns and goes on) and `config` (`push -u` pushes but records no
 * upstream).
 *
 * Read from the filesystem, never by starting git, and decided by what the
 * HOST knows: the repository it cut the worktree from, and the checkout's
 * path. The checkout's own `.git` file is never read, because the run writes
 * it: the administrative directory is the one whose `gitdir` back-pointer names
 * this checkout.
 */
import { lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isStrictlyInside } from "./worktree";

/** What a run's git writes in the common git dir. */
const COMMON_WRITES = ["objects", "refs", "logs"] as const;

const isDirectory = (path: string): boolean => {
  try {
    return lstatSync(path).isDirectory();
  } catch {
    return false;
  }
};

const isFile = (path: string): boolean => {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
};

const readTrimmed = (path: string): string | undefined => {
  try {
    return readFileSync(path, "utf8").trim();
  } catch {
    return undefined;
  }
};

const realpath = (path: string): string | undefined => {
  try {
    return realpathSync(path);
  } catch {
    return undefined;
  }
};

/**
 * The common git dir of `repository`: its `.git` directory, the git dir a
 * `.git` file names (resolving `commondir` when that is itself a worktree),
 * or the repository itself when it is bare. `undefined` when it is none of
 * these.
 */
function commonDirOf(repository: string): string | undefined {
  const repo = realpath(repository);
  if (repo === undefined) return undefined;
  const dotGit = join(repo, ".git");
  let gitDir: string | undefined;
  if (isDirectory(dotGit)) gitDir = dotGit;
  else if (isFile(dotGit)) {
    const named = /^gitdir:\s*(.+)$/m.exec(readTrimmed(dotGit) ?? "")?.[1]?.trim();
    if (named !== undefined) gitDir = resolve(repo, named);
  } else if (isDirectory(join(repo, "objects")) && isFile(join(repo, "HEAD"))) gitDir = repo;
  if (gitDir === undefined) return undefined;
  const common = readTrimmed(join(gitDir, "commondir"));
  return realpath(common === undefined ? gitDir : resolve(gitDir, common));
}

/**
 * The worktree administrative directory under `common` whose `gitdir` file
 * names `checkout`'s `.git`. Git names it after the checkout's folder, with a
 * number added on a clash; the named one is tried first, and otherwise exactly
 * one entry must match.
 */
function adminDirOf(common: string, checkout: string): string | undefined {
  const realCheckout = realpath(checkout);
  if (realCheckout === undefined) return undefined;
  const wanted = join(realCheckout, ".git");
  const worktrees = join(common, "worktrees");
  // The back-pointer's folder resolved, its leaf kept: a `.git` the run swapped
  // for a link to another checkout's must not match that checkout's entry.
  const pointsHere = (admin: string): boolean => {
    if (!isDirectory(admin)) return false;
    const pointer = readTrimmed(join(admin, "gitdir"));
    if (pointer === undefined || basename(pointer) !== ".git") return false;
    return realpath(dirname(pointer)) !== undefined && join(realpath(dirname(pointer))!, ".git") === wanted;
  };
  const named = join(worktrees, basename(realCheckout));
  if (pointsHere(named)) return named;
  let entries: string[];
  try {
    entries = readdirSync(worktrees);
  } catch {
    return undefined;
  }
  const matches = entries.map((entry) => join(worktrees, entry)).filter(pointsHere);
  return matches.length === 1 ? matches[0] : undefined;
}

/**
 * The directories outside `checkout` that git writes when a run adds,
 * commits, fetches, rebases or pushes in it: the worktree's own administrative
 * directory, and the common git dir's `objects`, `refs` and `logs` that exist.
 * Never the common dir's `config` or `hooks`.
 *
 * Empty when `checkout` is not a linked worktree of `repository` that can be
 * found from the host's side. Real paths, as a sandbox compares them.
 *
 * @param repository The repository the host cut the worktree from (a place's `repo.clone`).
 * @param checkout The run's checkout (a place's `cwd`).
 */
export function checkoutGitDirs(repository: string, checkout: string): string[] {
  const common = commonDirOf(repository);
  if (common === undefined) return [];
  const admin = adminDirOf(common, checkout);
  if (admin === undefined || !isStrictlyInside(admin, join(common, "worktrees"))) return [];
  return [admin, ...COMMON_WRITES.map((name) => join(common, name)).filter(isDirectory)];
}
