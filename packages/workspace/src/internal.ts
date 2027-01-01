/**
 * `@flow-state-dev/workspace/internal` — what only FSD's own packages read.
 *
 * Not for apps. Published, so a sibling package's installed tarball resolves
 * it, but outside semver: a name here can change between minors, and the
 * packages that read it (tools, app) move with it under exact pins. A name an app,
 * example, lab or docs page imports belongs on the root instead; the export
 * check's import census holds that line.
 *
 * @internal
 */

// The group probe local bash uses to forget emptied groups.
export { signalProcessGroup } from "./process-group";

// The host's own local git (no hooks, no fsmonitor, no credential): the app kit's `init` runs `git init` through it.
export { hostGit } from "./host-git";
// The author a host-made commit falls back to when the host's git names none, as turn commits do: `init`'s first commit.
export { hostAuthorEnv } from "./host-git";

// The base copy a run's screenshots are taken in is archived from the checkout's objects alone.
export { isolatedArchive } from "./safe-git";
// The app kit's preview of a plugin draft diffs it against the installed plugin, on copies in a scratch folder.
export { scratchDiff } from "./safe-git";

// Reads of a run's checkout that run none of its commands: harness-manager's
// run-end and plan-run checks. Each git argument they pass is fixed here, in
// workspace (see `safe-git.ts`). The copy cap is exported for tests.
export { branchHead, pathsCommittedUnder } from "./run-commits";
// The host's info/exclude line for a run's files, which harness-manager names.
export { writeExcludeRule } from "./worktree";
export { MAX_COPIED_BYTES, treeChangedSince, uncommittedFiles, workingTreeChanged } from "./working-tree";

// The one read of a file a run wrote: no link at its end, a regular file, a byte cap.
// Harness-manager reads the files a run leaves for it through this; its spec
// brief opens through `openRegularFile` because it cuts a long file rather than refusing it.
export { openRegularFile, readRegularFileBounded, type RegularFileRefusal } from "./regular-file";

// Whether a lease still holds its lock: harness-manager keeps the user's own checkout past a step.
export { holds as holdsLock } from "./lock";

// The branch a run's checkout switched to beside its own, read as a landing
// reads it: harness-manager's review checks a recorded pull request against it.
export { switchedBranch } from "./land";
// Which GitHub repository a checkout's remote names: the GitHub package matches a pull request to the branches a host cut.
export { repoOf as remoteRepositoryOf } from "./land";
// FIX-3022: whether a merged pull request's head holds a run's head, as GitHub says; the harness manager asks it.
export { commitInPullRequestHead, type CommitInPullRequestHeadOptions } from "./branch-pull-requests";

// Which collections on a block context can be mounted: the bash tool's and the Claude Code workspace's one rule.
export {
  collectionMountSpec,
  mountsOf,
  type CollectionMount,
  type CollectionMountSkip,
  type CollectionMountSpec
} from "./collection-mounts";

// The app kit's per-principal user scope (`@flow-state-dev/app/host`'s `resolveScopes`):
// scopeFolder's encoder, keyed on tenant, org and user.
export { principalFolder } from "./segments";

// The app kit's plugin `add` (`@flow-state-dev/app/host`): a remote judged by its
// shape before any git process starts, the settings its one clone runs under,
// what that call may see of the host's environment, and a remote `share` prints
// with any credential in it removed.
export { checkRemoteShape, withoutCredential, type AllowedRemote } from "./remotes";
export { remoteCallConfig } from "./host-git";
export { HOST_REMOTE_PASS } from "./child-env";
// Its clone reads none of the host user's git config, and replays only their credential helpers, read outside any repository.
export { NO_HOST_CONFIG } from "./safe-git";
export { readCredentialHelpers } from "./repository";

// The one network policy for a server-side fetch of a URL someone else chose: every hop checked as a
// public address, the address connected to included, under a deadline and a byte cap. tools' built-in
// fetch and crawl providers and the app kit's plugin-dependency registry fetch go through it.
export { assertPublicHttpUrl, BlockedUrlError, isPublicIp, normalizeHostname, resolvePublicAddresses } from "./public-url";
export { fetchValidated, publicHostFetch, ResponseTooLargeError, type FetchValidatedOptions, type ValidatedFetchResult } from "./fetch-validated";

// FIX-3453: the hook Codex and Cursor start after each tool, and the run's line from it to this server.
export { openToolHook, TOOL_HOOK_COMMAND, TOOL_HOOK_TIMEOUT_S, type ToolHook, type ToolHookFired } from "./tool-hook";
