// FIX-3018.
/**
 * The default branch a repository's pinned remote names, read with
 * `ls-remote --symref` from an empty scratch repository. A leaf module, so the
 * workspace host (`local-host.ts`) and the merged-worktree sweep
 * (`merged.ts`) can both read it without importing each other.
 */
import { rmSync } from "node:fs";
import { BRANCH_PULL_REQUESTS_TIMEOUT_MS } from "./branch-pull-requests";
import { HOST_GIT_PASS, HOST_REMOTE_PASS } from "./child-env";
import { run } from "./exec";
import { scratchDir } from "./held-work";
import { checkRemoteShape } from "./remotes";
import type { KeptFetchPins } from "./repository";
import { firstLine, remoteCallConfig } from "./worktree";

/**
 * The remote's own `HEAD`, asked with `ls-remote --symref` from the empty
 * repository `scratch`, so nothing in the repository's shared config (which
 * every run can write) is read.
 */
export async function readRemoteHead(
  scratch: string,
  shape: Exclude<ReturnType<typeof checkRemoteShape>, { reason: unknown }>,
  credentialHelpers: ReadonlyArray<readonly [string, string]>,
  timeoutMs: number,
): Promise<{ branch: string | undefined; commit: string | undefined }> {
  const env = { GIT_DIR: scratch, GIT_ALLOW_PROTOCOL: shape.scheme, GIT_SSH_COMMAND: "ssh", GIT_TERMINAL_PROMPT: "0" };
  await run("git", ["init", "--quiet", "--bare", scratch], { cwd: scratch, timeoutMs, env, pass: HOST_GIT_PASS });
  const { stdout } = await run("git", [...remoteCallConfig(shape.scheme, credentialHelpers), "ls-remote", "--symref", "--", shape.url, "HEAD"], {
    cwd: scratch,
    timeoutMs,
    env,
    pass: HOST_REMOTE_PASS,
    gitCredentials: true,
  });
  return {
    branch: /^ref: refs\/heads\/(\S+)\tHEAD$/m.exec(stdout)?.[1],
    commit: /^([0-9a-f]{40}(?:[0-9a-f]{24})?)\tHEAD$/m.exec(stdout)?.[1],
  };
}

/**
 * `remoteDefaultBranch` (`merged.ts`), from pins the caller already holds: a host
 * reads the ones it pinned when it started, so nothing a run wrote to the
 * repository's config since is pinned or asked.
 */
export async function pinnedDefaultBranch(
  pins: Pick<KeptFetchPins, "remotes" | "credentialHelpers">,
  repository: string,
  options: { timeoutMs?: number } = {},
): Promise<string | undefined> {
  const names = [...pins.remotes.keys()];
  const remote = names.includes("origin") ? "origin" : names.length === 1 ? names[0] : undefined;
  if (remote === undefined) return undefined;
  const shape = checkRemoteShape(pins.remotes.get(remote)!);
  if ("reason" in shape) throw new Error(`${repository}: the ${remote} remote can't be asked for its default branch (${shape.message}).`);
  const scratch = scratchDir();
  try {
    const { branch } = await readRemoteHead(scratch, shape, pins.credentialHelpers, options.timeoutMs ?? BRANCH_PULL_REQUESTS_TIMEOUT_MS);
    if (branch === undefined) throw new Error("it names no default branch");
    return `${remote}/${branch}`;
  } catch (error) {
    throw new Error(`${repository}: the ${remote} remote didn't name its default branch (${firstLine(error) ?? "no reason given"}), so there is no base to cut runs from.`);
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}
