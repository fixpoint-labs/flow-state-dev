/**
 * How the workspace host runs its own git.
 *
 * Every local git call goes through {@link hostGit}, which pins no repository
 * hooks, no fsmonitor program, the host's git settings and no credential. A
 * call that reaches a remote holds the host's credentials (`gitCredentials`),
 * so it runs `run("git", …)` under {@link remoteCallConfig} instead. Lint
 * (`eslint.config.mjs`) refuses any other `run("git", …)` in this package;
 * `safe-git.ts`, which reads repositories the host doesn't trust, keeps its
 * own runner.
 */
import { HOST_GIT_PASS } from "./child-env";
import { GIT_TIMEOUT_MS, run, type RunOptions } from "./exec";
import type { Git } from "./land";

/**
 * No repository hooks, on every git call the host makes. `worktree add` runs
 * post-checkout (a build hook fails in a fresh tree), and cutting, moving or
 * resetting a branch runs reference-transaction. A run can plant a hook in the
 * shared hooks directory that the next provision would run outside the
 * sandbox. `/dev/null` holds no hooks and beats `core.hooksPath`.
 */
const NO_HOOKS: readonly string[] = ["-c", "core.hooksPath=/dev/null"];

/**
 * The host's own git, the one way this package runs it locally: no repository
 * hooks (`NO_HOOKS`), no fsmonitor program, the host's git settings
 * (`HOST_GIT_PASS`) and no credential. Arguments a site needs before the
 * command (`--git-dir`, more `-c`) go first in `args`.
 */
export async function hostGit(args: string[], options: Omit<RunOptions, "pass" | "gitCredentials">): Promise<{ stdout: string; stderr: string }> {
  return await run("git", [...NO_HOOKS, "-c", "core.fsmonitor=false", ...args], { ...options, pass: HOST_GIT_PASS });
}

/** `hostGit` as a `Git`: trimmed stdout, each call bounded by `timeoutMs()` (a fixed budget or a deadline), `env` under each call's own. */
export function hostGitText(timeoutMs: () => number, env: Record<string, string> = {}): Git {
  return async (cwd, args, extra = {}) => (await hostGit(args, { cwd, timeoutMs: timeoutMs(), env: { ...env, ...extra } })).stdout.trim();
}

/** The author a host-made commit names when this host's git names none. */
const HOST_AUTHOR = { name: "fsdev host", email: "host@fsdev.invalid" } as const;

/**
 * The author and committer env for a host-made commit in `cwd`: `{}` when
 * `git` reads both a `user.name` and a `user.email` there, else
 * {@link HOST_AUTHOR}'s, so the commit neither fails for want of one nor
 * takes a name git makes up. Set in the commit's env, it is written to no
 * config.
 *
 * @throws the git error when a config read fails other than as unset (exit 1).
 */
export async function authorEnv(git: Git, cwd: string): Promise<Record<string, string>> {
  if ((await configValue(git, cwd, "user.name")) !== "" && (await configValue(git, cwd, "user.email")) !== "") return {};
  return {
    GIT_AUTHOR_NAME: HOST_AUTHOR.name,
    GIT_AUTHOR_EMAIL: HOST_AUTHOR.email,
    GIT_COMMITTER_NAME: HOST_AUTHOR.name,
    GIT_COMMITTER_EMAIL: HOST_AUTHOR.email,
  };
}

/** `git config <key>` in `cwd`, `""` when it is unset: git exits 1 then, and only then. */
async function configValue(git: Git, cwd: string, key: string): Promise<string> {
  try {
    return await git(cwd, ["config", key]);
  } catch (error) {
    if ((error as { code?: unknown }).code === 1) return "";
    throw error;
  }
}

/** {@link authorEnv} read through {@link hostGit}: the env for a commit the host makes in `cwd`. */
export async function hostAuthorEnv(cwd: string): Promise<Record<string, string>> {
  return await authorEnv(hostGitText(() => GIT_TIMEOUT_MS), cwd);
}

/**
 * The `-c` settings every call that reaches a remote runs under, in an empty
 * repository of its own: no hooks, no askpass, no fsmonitor, ssh as itself,
 * only the judged `scheme`, and only the person's own credential `helpers`
 * (read at start, from outside any repository) after an empty one clears the
 * rest. These calls hold the host's credentials, so nothing in config that
 * starts a program is obeyed.
 */
export function remoteCallConfig(scheme: string, helpers: ReadonlyArray<readonly [string, string]>): string[] {
  return [
    "-c", "core.sshCommand=ssh",
    "-c", "core.askPass=",
    ...NO_HOOKS,
    "-c", "core.fsmonitor=false",
    "-c", "protocol.allow=never",
    "-c", `protocol.${scheme}.allow=always`,
    "-c", "credential.helper=",
    ...helpers.flatMap(([key, value]) => ["-c", `${key}=${value}`]),
  ];
}
