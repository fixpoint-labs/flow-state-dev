// FIX-2997.
/**
 * `commitTurn`: the host's commit of a turn's changes, for a run that can't
 * commit itself.
 *
 * A contained run writes only inside its place, and git's directory is outside
 * it: every host makes a checkout a worktree of a shared clone or of a listed
 * repository. So the host commits what the turn changed, when the turn ends.
 *
 * The commit runs in a checkout a run had a hand in, against a git directory
 * shared with every worktree, whose config a run elsewhere on the host may
 * have written. So every git command here runs with no hook (`hostGit`,
 * `--no-verify`) and `land.ts`'s `programsOff` overrides (no clean or smudge
 * filter, fsmonitor, merge driver or signing program from the checkout's own
 * config), with `blankTrusted` so every filter is off whatever scope
 * configured it, after `requireGit`. It is pinned to the git directory
 * recorded when the place was provisioned (`--git-dir`), and refused when the
 * worktree's `.git` file no longer points there: a run can rewrite that file
 * to aim the host's commit at another repository. Submodules are never looked inside
 * (their `.git` file is in the place too), so a run's changes in one are not
 * committed.
 */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { childEnv, HOST_GIT_PASS } from "./child-env";
import { GIT_TIMEOUT_MS } from "./exec";
import { programsOff, requireGit, type Git } from "./land";
import type { WorkspacePlace } from "./local-host";
import { WorkspaceRefusedError } from "./refused";
import { authorEnv, hostGitText } from "./host-git";
import { writeExcludeRule } from "./worktree";

/** What {@link commitTurn} is told. */
export interface CommitTurnOptions {
  /** The commit message: name the task the turn worked. */
  message: string;
  /** The budget for every git call, together. Default `GIT_TIMEOUT_MS`. */
  timeoutMs?: number;
  /**
   * An `info/exclude` line written into the place's common git directory
   * before anything is staged (`writeExcludeRule`), so a turn that rewrote
   * that file has its rule back before the host commits.
   */
  exclude?: string;
  /**
   * Whether a changed file, by its path from the checkout's root, is the
   * run's own to commit. One that isn't stays as it is, uncommitted, and is
   * named in {@link TurnCommit.left}. Absent: every changed file is.
   */
  own?: (path: string) => boolean;
}

/** What {@link commitTurn} made: the commit, or `null` when the turn changed nothing of its own. */
export interface TurnCommit {
  commit: string | null;
  /** The changed files left uncommitted, because `own` said they aren't the run's. */
  left: string[];
}

/**
 * Commit the changes in `place`'s checkout that are the run's own (`own`, else
 * all of them), git's ignore rules applied, as one commit with `message`.
 * Commits nothing when nothing of its own changed.
 *
 * @throws `WorkspaceRefusedError`: `git-dir-unrecorded` for a place whose
 *   record has no git directory (one provisioned before it was kept),
 *   `git-dir-moved` when the worktree's `.git` file no longer names it,
 *   `git-too-old` for a git that can't take the overrides. Nothing is
 *   committed on any of them.
 */
export async function commitTurn(place: WorkspacePlace, options: CommitTurnOptions): Promise<TurnCommit> {
  const cwd = place.cwd;
  const gitDir = place.repo?.gitDir;
  if (gitDir == null) {
    throw new WorkspaceRefusedError(
      "git-dir-unrecorded",
      `The host can't commit this turn's changes in ${cwd}: the place's record names no git directory to commit to. Nothing was committed.`,
    );
  }
  assertGitFilePointsAt(cwd, gitDir);
  const deadline = Date.now() + (options.timeoutMs ?? GIT_TIMEOUT_MS);
  const plain = pinnedGit(gitDir, cwd, deadline, {});
  await requireGit(plain, cwd, (needed, have) =>
    new WorkspaceRefusedError(
      "git-too-old",
      `The host's commit of a contained turn needs git ${needed} or later, to keep the checkout's own config from running a program, ` +
        `and this host has ${have}. Nothing was committed; the turn's changes are still in ${cwd}.`,
    ),
  );
  const inherited = childEnv({ pass: HOST_GIT_PASS });
  const programs = await programsOff(plain, cwd, inherited, { blankTrusted: true });
  const git = pinnedGit(gitDir, cwd, deadline, { ...programs, ...(await authorEnv(plain, cwd)) });
  if (options.exclude !== undefined) await writeExcludeRule((args) => plain(cwd, args), cwd, options.exclude);
  const changed = await changedPaths(git, cwd);
  const own = options.own ?? (() => true);
  const left = changed.filter((path) => !own(path));
  if (left.length === changed.length) return { commit: null, left };
  const skipped = [...(await submodulePaths(git, cwd)), ...left];
  const paths = ["--", ".", ...skipped.map((path) => `:(exclude,literal)${path}`)];
  await git(cwd, ["add", "--all", ...paths]);
  // By path when some are left out: one of those may be staged by someone else, and stays so.
  await git(cwd, ["commit", "--quiet", "--no-verify", "--no-gpg-sign", "--message", options.message, ...(left.length > 0 ? paths : [])]);
  return { commit: await git(cwd, ["rev-parse", "HEAD"]), left };
}

/** Every changed path in the checkout, a rename as its two paths, submodules left out. */
async function changedPaths(git: Git, cwd: string): Promise<string[]> {
  // Porcelain v2, whose lines start with a letter: `git`'s output comes trimmed.
  const listed = await git(cwd, ["status", "--porcelain=v2", "-z", "--untracked-files=all", "--no-renames", "--ignore-submodules=all"]);
  // `1 XY sub mH mI mW hH hI <path>`, `u XY sub m1 m2 m3 mW h1 h2 h3 <path>`, `? <path>`.
  const before: Record<string, number> = { "1": 8, u: 10, "?": 1 };
  return listed.split("\0").flatMap((entry) => {
    const fields = before[entry[0] ?? ""];
    return fields === undefined ? [] : [entry.split(" ").slice(fields).join(" ")];
  });
}

/** Refuse unless `<cwd>/.git` is `gitDir` itself (a repository's own checkout) or a file whose `gitdir:` line names it. */
function assertGitFilePointsAt(cwd: string, gitDir: string): void {
  const file = resolve(cwd, ".git");
  if (realOrSelf(file) === realOrSelf(gitDir)) return;
  const moved = (why: string) =>
    new WorkspaceRefusedError(
      "git-dir-moved",
      `The host didn't commit this turn's changes in ${cwd}: ${why}, not the git directory it was made with (${gitDir}). Nothing was committed.`,
    );
  let named: string;
  try {
    if (!lstatSync(file).isFile()) throw moved("its .git is no longer a file");
    const line = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(file, "utf8"));
    if (line === null) throw moved("its .git file names no git directory");
    named = resolve(cwd, line[1]!);
  } catch (error) {
    if (error instanceof WorkspaceRefusedError) throw error;
    throw moved("its .git file can't be read");
  }
  if (realOrSelf(named) !== realOrSelf(gitDir)) throw moved(`its .git file names ${named}`);
}

function realOrSelf(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * Never look inside a submodule. Git reads a submodule's status with the
 * submodule's own config, through the `.git` file in its folder, which a run
 * can repoint at a git directory it wrote: a clean filter or fsmonitor
 * program there would run as the host. A run's changes inside a submodule
 * are not committed.
 */
const NO_SUBMODULES = ["-c", "diff.ignoreSubmodules=all", "-c", "status.submoduleSummary=false", "-c", "submodule.recurse=false"];

/**
 * The checkout's submodules, as the index lists them. `git add` reads a
 * submodule's status whatever `diff.ignoreSubmodules` says, so they are left
 * out by path. The index is in the git directory, out of a run's reach.
 */
async function submodulePaths(git: Git, cwd: string): Promise<string[]> {
  return (await git(cwd, ["ls-files", "--stage", "-z"]))
    .split("\0")
    .filter((entry) => entry.startsWith("160000 "))
    .map((entry) => entry.slice(entry.indexOf("\t") + 1));
}

/** Git pinned to `gitDir` and `workTree`, with no hook, `env` laid over the host's, inside one deadline. */
function pinnedGit(gitDir: string, workTree: string, deadline: number, env: Record<string, string>): Git {
  const git = hostGitText(() => Math.max(1, deadline - Date.now()), env);
  return (cwd, args, extra) => git(cwd, [...NO_SUBMODULES, `--git-dir=${gitDir}`, `--work-tree=${workTree}`, ...args], extra);
}
