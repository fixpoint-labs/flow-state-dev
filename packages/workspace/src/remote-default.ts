// FIX-3018.
/**
 * What a repository's pinned remote answers when it is asked for its refs,
 * and the default branch it names. A leaf module, so the workspace host
 * (`local-host.ts`), a landing (`land.ts`) and the merged-worktree sweep
 * (`merged.ts`) can all read it without importing each other.
 */
import { rmSync } from "node:fs";
import { BRANCH_PULL_REQUESTS_TIMEOUT_MS } from "./branch-pull-requests";
import { HOST_REMOTE_PASS } from "./child-env";
import { run } from "./exec";
import { scratchDir } from "./held-work";
import { checkRemoteShape, type AllowedRemote } from "./remotes";
import type { KeptFetchPins } from "./repository";
import { hostGit, remoteCallConfig } from "./host-git";
import { firstLine } from "./worktree";

/** The one remote to ask when nothing names another: the pinned `origin`, else the only pinned remote. */
export function singleRemote(pins: Pick<KeptFetchPins, "remotes"> | undefined): string | undefined {
  const names = [...(pins?.remotes.keys() ?? [])];
  return names.includes("origin") ? "origin" : names.length === 1 ? names[0] : undefined;
}

/** How a remote is asked: the pinned credential helpers, the names git may see (default `HOST_REMOTE_PASS`), and each command's time. */
interface RemoteCall {
  readonly credentialHelpers: ReadonlyArray<readonly [string, string]>;
  readonly pass?: readonly string[];
  readonly left: () => number;
}

/**
 * `git ls-remote --symref` of `refs` on `remote`, asked from an empty
 * repository of its own, so nothing in the repository's shared config (which
 * every run can write) is read.
 */
export async function lsRemote(remote: AllowedRemote, refs: string[], { credentialHelpers, pass = HOST_REMOTE_PASS, left }: RemoteCall): Promise<string> {
  const scratch = scratchDir();
  try {
    const env = { GIT_DIR: scratch, GIT_ALLOW_PROTOCOL: remote.scheme, GIT_SSH_COMMAND: "ssh", GIT_TERMINAL_PROMPT: "0" };
    await hostGit(["init", "--quiet", "--bare", scratch], { cwd: scratch, timeoutMs: left(), env });
    const args = [...remoteCallConfig(remote.scheme, credentialHelpers), "ls-remote", "--symref", "--", remote.url, ...refs];
    return (await run("git", args, { cwd: scratch, timeoutMs: left(), env, pass, gitCredentials: true })).stdout;
  } finally {
    try {
      rmSync(scratch, { recursive: true, force: true });
    } catch {}
  }
}

/** The branch the remote's own `HEAD` names, and its commit. */
export async function readRemoteHead(remote: AllowedRemote, call: RemoteCall): Promise<{ branch: string | undefined; commit: string | undefined }> {
  const stdout = await lsRemote(remote, ["HEAD"], call);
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
  options: { timeoutMs?: number; pass?: readonly string[] } = {},
): Promise<string | undefined> {
  const remote = singleRemote(pins);
  if (remote === undefined) return undefined;
  const shape = checkRemoteShape(pins.remotes.get(remote)!);
  if ("reason" in shape) throw new Error(`${repository}: the ${remote} remote can't be asked for its default branch (${shape.message}).`);
  const timeoutMs = options.timeoutMs ?? BRANCH_PULL_REQUESTS_TIMEOUT_MS;
  try {
    const { branch } = await readRemoteHead(shape, { credentialHelpers: pins.credentialHelpers, pass: options.pass, left: () => timeoutMs });
    if (branch === undefined) throw new Error("it names no default branch");
    return `${remote}/${branch}`;
  } catch (error) {
    throw new Error(`${repository}: the ${remote} remote didn't name its default branch (${firstLine(error) ?? "no reason given"}), so there is no base to cut runs from.`);
  }
}
