/**
 * Whether the login git sends may push to a repository's remote: how a push
 * that was turned away for its login reads (`pushDenied`), and the same push
 * tried without sending anything (`checkPushAccess`). A push uses git's own
 * login, which can be another account than `gh`'s, so a `gh` that answers
 * proves nothing about it.
 */
import { rmSync } from "node:fs";
import { join } from "node:path";
import { HOST_REMOTE_PASS } from "./child-env";
import { run } from "./exec";
import { scratchDir } from "./held-work";
import { hostGit, remoteCallConfig } from "./host-git";
import { singleRemote } from "./remote-default";
import { checkRemoteShape, redactRemote } from "./remotes";
import { readPinnedRemotes } from "./repository";

/** What git and GitHub print when a push is turned away for who is pushing, and not for what is pushed. */
const DENIED =
  /Permission to .+ denied to|returned error: 40[13]\b|Authentication failed for|could not read (Username|Password) for|Permission denied \(publickey|Write access to repository not granted|deploy key .*read.only|key you are authenticating with has been marked as read only/i;

/** The line of a failed push that says its login was refused, or `undefined` when it failed for another reason. */
export function pushDenied(error: unknown): string | undefined {
  return String((error as { stderr?: unknown })?.stderr ?? "")
    .split("\n")
    .find((line) => DENIED.test(line))
    ?.trim();
}

/** What a user does about a push to `url` that was refused for its login. */
export function pushDeniedRemedy(url: string): string {
  if (!/^https:/i.test(url)) return `Check that the SSH key this machine uses may push to ${redactRemote(url)}, then try again.`;
  return /^https:\/\/github\.com\//i.test(url)
    ? "Git signs in by itself, and not with gh's login. Run gh auth setup-git so it uses gh's, then restart."
    : `Sign git in as an account that may push to ${redactRemote(url)}, then restart.`;
}

/**
 * Try a push to `repository`'s one remote with the login a landing would use,
 * as a dry run: the remote checks the login and nothing is sent or written.
 * `root` is the workspace host's: the login only goes to the remote that host
 * pinned, never to one a run put in its place.
 *
 * Answers what refuses it and what to do, or `undefined` when it isn't refused
 * or can't be told (no single pinned remote, no commit, one that doesn't answer).
 */
export async function checkPushAccess(root: string, repository: string, options: { timeoutMs?: number } = {}): Promise<{ reason: string; remedy: string } | undefined> {
  const timeoutMs = options.timeoutMs ?? 15_000;
  const pins = readPinnedRemotes(root, repository);
  const name = singleRemote(pins);
  const remote = name === undefined ? undefined : checkRemoteShape(pins.remotes.get(name)!);
  if (remote === undefined || "reason" in remote) return undefined;
  let scratch: string | undefined;
  try {
    const commit = (await hostGit(["rev-parse", "--verify", "HEAD^{commit}"], { cwd: repository, timeoutMs })).stdout.trim();
    const common = (await hostGit(["rev-parse", "--path-format=absolute", "--git-common-dir"], { cwd: repository, timeoutMs })).stdout.trim();
    scratch = scratchDir();
    await hostGit(["init", "--quiet", "--bare", scratch], { cwd: scratch, timeoutMs });
    const env = {
      GIT_DIR: scratch,
      GIT_OBJECT_DIRECTORY: join(common, "objects"),
      GIT_ALLOW_PROTOCOL: remote.scheme,
      GIT_SSH_COMMAND: "ssh -o BatchMode=yes",
      GIT_TERMINAL_PROMPT: "0",
    };
    const args = [...remoteCallConfig(remote.scheme, pins.credentialHelpers), "push", "--dry-run", "--quiet", "--no-verify", "--", remote.url, `${commit}:refs/heads/push-access-check`];
    await run("git", args, { cwd: scratch, timeoutMs, env, pass: HOST_REMOTE_PASS, gitCredentials: true });
    return undefined;
  } catch (error) {
    const denied = pushDenied(error);
    return denied === undefined ? undefined : { reason: `a push to ${redactRemote(remote.url)} is refused (${denied})`, remedy: pushDeniedRemedy(remote.url) };
  } finally {
    try {
      if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
    } catch {}
  }
}
