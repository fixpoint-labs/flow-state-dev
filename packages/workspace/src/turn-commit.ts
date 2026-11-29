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
 * have written. So every git command here runs with no hook (`NO_HOOKS`,
 * `--no-verify`) and `land.ts`'s `programsOff` overrides (no clean or smudge
 * filter, fsmonitor, merge driver or signing program from the checkout's own
 * config), with every filter off whatever scope configured it, after
 * `requireGit`. It is pinned to the git directory recorded when the place was
 * provisioned (`--git-dir`), and refused when the worktree's `.git` file no
 * longer points there: a run can rewrite that file to aim the
 * host's commit at another repository. Submodules are never looked inside
 * (their `.git` file is in the place too), so a run's changes in one are not
 * committed.
 */
import { lstatSync, readFileSync, realpathSync } from "node:fs";
import { resolve } from "node:path";
import { childEnv, HOST_GIT_PASS } from "./child-env";
import { GIT_TIMEOUT_MS, run } from "./exec";
import { programsOff, requireGit, type Git } from "./land";
import type { WorkspacePlace } from "./local-host";
import { WorkspaceRefusedError } from "./refused";
import { NO_HOOKS } from "./worktree";

/** What {@link commitTurn} is told. */
export interface CommitTurnOptions {
  /** The commit message: name the task the turn worked. */
  message: string;
  /** The budget for every git call, together. Default `GIT_TIMEOUT_MS`. */
  timeoutMs?: number;
}

/** What {@link commitTurn} made: the commit, or `null` when the turn changed nothing. */
export interface TurnCommit {
  commit: string | null;
}

/** The author a commit names when this host's git names none. */
const HOST_AUTHOR = { name: "fsdev host", email: "host@fsdev.invalid" } as const;

/**
 * Commit every change in `place`'s checkout, git's ignore rules applied, as one
 * commit with `message`. Commits nothing when nothing changed.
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
  const programs = await filtersOff(plain, cwd, await programsOff(plain, cwd, inherited));
  const git = pinnedGit(gitDir, cwd, deadline, { ...programs, ...(await authorEnv(plain, cwd)) });
  if ((await git(cwd, ["status", "--porcelain", "--untracked-files=all", "--ignore-submodules=all"])) === "") return { commit: null };
  await git(cwd, ["add", "--all", "--", ".", ...(await submodulePaths(git, cwd)).map((path) => `:(exclude,literal)${path}`)]);
  await git(cwd, ["commit", "--quiet", "--no-verify", "--no-gpg-sign", "--message", options.message]);
  return { commit: await git(cwd, ["rev-parse", "HEAD"]) };
}

/** Refuse unless `<cwd>/.git` is a file whose `gitdir:` line names `gitDir`. */
function assertGitFilePointsAt(cwd: string, gitDir: string): void {
  const file = resolve(cwd, ".git");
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
 * `env` with every filter program off, whatever scope configured it: the
 * run's `.gitattributes` picks which filter `git add` runs, so a host's own
 * filter (Git LFS among them) would run on what the run chose, as the host.
 * Files are committed as they are; a filter marked required is not required.
 */
async function filtersOff(git: Git, cwd: string, env: Record<string, string>): Promise<Record<string, string>> {
  const keys = (await git(cwd, ["config", "-z", "--name-only", "--includes", "--get-regexp", FILTER_KEYS.source]).catch(() => ""))
    .split("\0")
    .filter((key) => key !== "");
  const start = Number.parseInt(env.GIT_CONFIG_COUNT ?? "0", 10);
  const out = { ...env };
  [...new Set(keys)].forEach((key, i) => {
    out[`GIT_CONFIG_KEY_${start + i}`] = key;
    out[`GIT_CONFIG_VALUE_${start + i}`] = key.endsWith(".required") ? "false" : "";
    out.GIT_CONFIG_COUNT = String(start + i + 1);
  });
  return out;
}

/** Every filter's program and its `required` switch. */
const FILTER_KEYS = /^filter\..+\.(clean|smudge|process|required)$/;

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
  return async (cwd, args, extra = {}) =>
    (
      await run("git", [...NO_HOOKS, ...NO_SUBMODULES, `--git-dir=${gitDir}`, `--work-tree=${workTree}`, ...args], {
        cwd,
        timeoutMs: Math.max(1, deadline - Date.now()),
        env: { ...env, ...extra },
        pass: HOST_GIT_PASS,
      })
    ).stdout.trim();
}

/** The author and committer when this host's git names none, so the commit doesn't fail for want of one. */
async function authorEnv(git: Git, cwd: string): Promise<Record<string, string>> {
  const email = await git(cwd, ["config", "user.email"]).catch(() => "");
  if (email !== "") return {};
  return {
    GIT_AUTHOR_NAME: HOST_AUTHOR.name,
    GIT_AUTHOR_EMAIL: HOST_AUTHOR.email,
    GIT_COMMITTER_NAME: HOST_AUTHOR.name,
    GIT_COMMITTER_EMAIL: HOST_AUTHOR.email,
  };
}
