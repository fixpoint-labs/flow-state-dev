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
 * What is named, and why no wider:
 *
 * - The worktree's own administrative directory.
 * - `objects`: content-addressed and append-only, so writing it moves no ref.
 * - The FOLDER holding the run's branch under `refs/heads` (and its reflogs):
 *   `workstation/` for `workstation/abc123`. Git takes a ref's lock as a sibling
 *   file (`<branch>.lock`), so naming the branch's file alone fails every
 *   commit. A branch with no folder (`main`) gets none: its folder is
 *   `refs/heads`, every branch the repository has.
 * - One remote's tracking refs (`refs/remotes/<origin, or the only remote>`)
 *   and their reflogs, which fetch and push update.
 *
 * Never the common dir itself: its `config` and `hooks` are what git obeys
 * when a person or the host later runs git in the primary checkout, so a run
 * that could write them could run code outside its sandbox. Nor `refs` whole:
 * that would let a run move `main`. What that leaves unwritable: `packed-refs`
 * (deleting a ref fails; an update warns and goes on), `refs/stash` (stash
 * fails), a new branch outside the run's folder, and `config` (`push -u`
 * pushes but records no upstream). Another run's branch in the same folder IS
 * writable.
 *
 * Read from the filesystem (a missing ref folder is made), never by starting
 * git, and decided by what the
 * HOST knows: the repository it cut the worktree from, the checkout's path and
 * the run's branch. The checkout's own `.git` file is never read, because the
 * run writes it: the administrative directory is the one whose `gitdir`
 * back-pointer names this checkout.
 */
import { lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { isStrictlyInside } from "./worktree";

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
    const folder = realpath(dirname(pointer));
    return folder !== undefined && join(folder, ".git") === wanted;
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
 * The folder under `refs/heads` holding `branch`, relative to it, or
 * `undefined` for a branch with none or a name that is not a plain ref path.
 */
function branchFolder(branch: string): string | undefined {
  const segments = branch.split("/");
  if (segments.length < 2 || segments.some((segment) => segment === "" || segment === "." || segment === "..")) return undefined;
  return segments.slice(0, -1).join("/");
}

/**
 * The remote whose tracking refs a run updates: `origin`, or the only remote,
 * as the host picks one. Read from the common `config` (which a run can't
 * write), so a remote whose tracking refs are all packed is still found.
 */
function trackedRemote(common: string): string | undefined {
  const names = [...(readTrimmed(join(common, "config")) ?? "").matchAll(/^\s*\[remote\s+"([^"\n]+)"\]/gm)].map((m) => m[1]!);
  const plain = [...new Set(names)].filter((name) => !name.split("/").some((part) => part === "" || part === "." || part === ".."));
  return plain.includes("origin") ? "origin" : plain.length === 1 ? plain[0] : undefined;
}

const exists = (path: string): boolean => {
  try {
    lstatSync(path);
    return true;
  } catch {
    return false;
  }
};

/**
 * `dir`, made when missing, when no part of it under `common` is a link: git
 * removes a ref folder once its refs are packed, and the next run must still
 * be able to take a lock there. `undefined` when it is reached through a link
 * (nothing is made then) or can't be made.
 */
function ownDirectory(common: string, dir: string): string | undefined {
  if (!isStrictlyInside(dir, common)) return undefined;
  for (let at = dir; at !== common; at = dirname(at)) {
    if (exists(at) && !isDirectory(at)) return undefined;
  }
  try {
    mkdirSync(dir, { recursive: true });
  } catch {
    return undefined;
  }
  return realpath(dir) === dir ? dir : undefined;
}

/** Where `checkoutGitDirs` looks: what the host knows about a run's checkout. */
export interface CheckoutGitDirsRequest {
  /** The repository the host cut the worktree from (a place's `repo.clone`). */
  repository: string;
  /** The run's checkout (a place's `cwd`). */
  checkout: string;
  /** The run's branch as the host named it (`workstation/abc123`), never as read from the checkout. */
  branch: string;
}

/**
 * The directories outside `checkout` that git writes when a run commits,
 * fetches, rebases, merges or pushes on its branch: the worktree's own
 * administrative directory, `objects`, the run's branch folder under
 * `refs/heads` and one remote's tracking refs, each with its reflogs. A ref
 * folder packing removed is made again. Never the common dir's `config`,
 * `hooks`, or `refs` whole, and never a directory reached through a link.
 *
 * Empty when `checkout` is not a linked worktree of `repository` that can be
 * found from the host's side. Real paths, as a sandbox compares them.
 */
export function checkoutGitDirs(request: CheckoutGitDirsRequest): string[] {
  const common = commonDirOf(request.repository);
  if (common === undefined) return [];
  const admin = adminDirOf(common, request.checkout);
  if (admin === undefined || !isStrictlyInside(admin, join(common, "worktrees"))) return [];
  const folder = branchFolder(request.branch);
  const remote = trackedRemote(common);
  const refDirs = [
    ...(folder === undefined ? [] : [join("refs", "heads", folder)]),
    ...(remote === undefined ? [] : [join("refs", "remotes", remote)]),
  ];
  const objects = join(common, "objects");
  const owned = refDirs.flatMap((dir) => [join(common, dir), join(common, "logs", dir)]).map((dir) => ownDirectory(common, dir));
  return [admin, ...(realpath(objects) === objects ? [objects] : []), ...owned.filter((dir): dir is string => dir !== undefined)];
}
