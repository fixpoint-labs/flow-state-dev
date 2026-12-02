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
import { run, type RunOptions } from "./exec";
import type { Git } from "./land";

/**
 * No repository hooks, on every git call the host makes. `worktree add` runs
 * post-checkout (a build hook fails in a fresh tree), and cutting, moving or
 * resetting a branch runs reference-transaction. A run can plant a hook in the
 * shared hooks directory that the next provision would run outside the
 * sandbox. `/dev/null` holds no hooks and beats `core.hooksPath`.
 */
export const NO_HOOKS: readonly string[] = ["-c", "core.hooksPath=/dev/null"];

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
