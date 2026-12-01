/**
 * `@flow-state-dev/workspace` — the file projection, the workspace host built
 * on it, the host's turn-end check for the pull requests on a checkout's
 * branch (`./branch-pull-requests`), the user's list of worktrees the host
 * writes (`./worktrees`), the proof that a worktree's work merged with the
 * sweep that removes those worktrees (`./merged`), and the preview that
 * merges a repository's in-flight branches in its primary checkout
 * (`./preview`).
 *
 * One piece of machinery moving file content between resource collections and
 * wherever an agent works, so the shell path and the coding path share a
 * behaviour instead of drifting apart with a copy each. The host
 * (`./local-host`) turns a run source's answer (`./run-source`) into that
 * place: a branch of a repository, or a set of kept files, and reads the
 * same files without making one (`./source-read`), and can run the
 * operator's setup command in each checkout it makes (`./setup`). It runs the
 * long-running processes an app declares in its worktrees, until they are
 * stopped or the worktree is removed (`./processes`, stopped through
 * `./process-group`, which the local bash sandbox shares). Every git process
 * the package starts goes through `./exec` (a project's check commands too,
 * `./checkout-commands`), each with an allowlisted environment (`./child-env`), and the git that cuts and hands
 * back a run's worktree lives in `./worktree`.
 *
 * See `projection.ts` for why the baseline exists and what it costs to get
 * wrong; it is the whole of the fix.
 */
export { createProjection, hashContent } from "./projection";
export type { Projection, ProjectionOptions } from "./projection";
export { projectionSession } from "./projection-session";
export type { ProjectionSession, SettledFlush } from "./projection-session";
export { createMemoryPlace } from "./memory-place";
export type { MemoryPlace } from "./memory-place";
export { createHostPlace } from "./host-place";
export type { HostPlace } from "./host-place";
export { PlaceUnreadableError } from "./types";
export type {
  FlushOutcome,
  FlushReport,
  Mount,
  Place,
  ProjectedEntryExtra,
  ProjectedEntryState,
} from "./types";
export { claimKey, createClaimRegistry, sharedClaimRegistry } from "./claims";
export type { ClaimHolder, ClaimRegistry } from "./claims";
export {
  collectionIdFor,
  frameComponents,
  principalFromContext,
  scopeComponents,
  unscopedCollectionId,
} from "./scope-identity";
export type { ScopeName, ScopePrincipal } from "./scope-identity";
export { encodeSegment, readableSegment,
  segmentDigest, scopeFolder, tenantSegment, workspacesRoot } from "./segments";
export { localWorkspaceHost, WorkspaceRefusedError } from "./local-host";
export { localRepoWorkspaceHost } from "./local-repo-host";
export type { LocalRepoWorkspaceHostOptions } from "./local-repo-host";
export { fileHeldWorkStore, HeldWorkMismatchError } from "./held-work";
export type { HeldWork, HeldWorkMismatchField, HeldWorkStore, RecordedHold, SkippedPath } from "./held-work";
export type { IgnoredDirectory, MovedBack, OffBranch } from "./worktree";
export type { PlaceSetup, WorkspaceSetup } from "./setup";
export { isStrictlyInside } from "./worktree";
export { CHECKOUT_CLEANUP_TIMEOUT_MS, GIT_TIMEOUT_MS, run, runBytes, runToEnd } from "./exec";
export type { RunToEndResult } from "./exec";
export {
  CHECK_OUTPUT_TAIL_CHARS,
  checkCommandsFrom,
  checkoutCommandPassed,
  checkoutCommandProblem,
  parseCheckoutCommand,
  runCheckoutCommands,
  setupCommandFrom,
  splitCheckoutCommand,
} from "./checkout-commands";
export type { CheckoutCommandResult, RunCheckoutCommandsOptions } from "./checkout-commands";
export { BRANCH_PULL_REQUESTS_TIMEOUT_MS, pullRequestHead, readPullRequest, recordBranchPullRequests } from "./branch-pull-requests";
export { mergeTarget, remoteDefaultBranch, removeMergedWorktrees, workMerged } from "./merged";
export type { MergedProof, MergeTarget, RemoveMergedOptions, RemoveMergedReport, SweptWorktree, UnmergedCode, WorkMergedOptions } from "./merged";
export type {
  BranchPullRequestsContext,
  BranchPullRequestsResult,
  PullRequestHead,
  PullRequestHeadOptions,
  PullRequestRead,
  ReadPullRequestOptions,
  RecordBranchPullRequestsOptions,
} from "./branch-pull-requests";
export type { RunOptions } from "./exec";
export {
  WORKTREES,
  worktreeAttachedSchema,
  worktreeKey,
  worktreeName,
  worktreeOwnerSchema,
  worktreePullRequestSchema,
  worktreeResourceStateSchema,
  worktreesCollection,
  worktreeStatusSchema,
} from "./worktrees";
export type { CheckoutSnapshot } from "./worktrees";
export type { WorktreeAttached, WorktreeCollection, WorktreeOwner, WorktreePullRequest, WorktreeRecording, WorktreeResourceState, WorktreeStatus } from "./worktrees";
export { acquireLock, refreshLock, releaseLock, sleep, tryAcquireLock } from "./lock";
export { privateTempRoot } from "./private-temp";
export { stopProcessGroups } from "./process-group";
export { declaredProcesses } from "./processes";
export type { HostProcess, WorkspaceProcess } from "./processes";
export { checkedOutBranch, occupyWorktree, worktreeLockPath } from "./occupancy";
export type { AcquireOptions, LockBounds, LockHolder, LockLease } from "./lock";
export { identityFromCommonDir, repositoryIdentity, resolvesToCommit } from "./repository";
export { checkoutGitDirs, type CheckoutGitDirsRequest } from "./checkout-git-dirs";
export { redactRemote } from "./remotes";
export type { ExistingPullRequest, Landed, LandRequest, LandTarget, PullRequestTip } from "./land";
// FIX-2997: the host's commit of a turn a contained run could not make.
export { commitTurn, type CommitTurnOptions, type TurnCommit } from "./turn-commit";
export {
  effectiveCut,
  headCommit,
  MAX_COMMIT_SUBJECTS,
  MAX_COUNTED_FILES,
  MAX_DIFF_FILES,
  MAX_PATCH_CHARS,
  headInBase,
  mergedBaseOf,
  readRunChanges,
  readRunCommits,
  readRunDiff,
  readRunFilePatch,
  RunFileNotChanged,
  runChangesSchema,
  runCommitEntrySchema,
  runDiffSchema,
  runFilePatchSchema,
  turnDiffStart,
} from "./run-commits";
export type { RunChanges, RunCommitEntry, RunCommits, RunDiff, RunDiffFile, RunDiffOptions, RunFilePatch } from "./run-commits";
export { buildPreview, previewStatus } from "./preview";
export type { PreviewBoot, PreviewLeftOut, PreviewLeftOutReason, PreviewOptions, PreviewReport, PreviewStatus } from "./preview";
export type {
  LeftBehind,
  ListedWorktree,
  LocalWorkspaceHostOptions,
  PlaceOrigin,
  PlaceRequest,
  RecordedPlace,
  RemovedWorktree,
  RemoveOptions,
  RemoveTarget,
  RepositoryCheckResult,
  WorkspaceHost,
  WorkspacePlace,
  WorktreeRemovalHook,
} from "./local-host";
export { SOURCE_READ_FRESH_MS, SOURCE_READ_LIMITS } from "./source-read";
export type { GrepDialect, SourceReadAt, SourceReadCut, SourceReadRequest, SourceReadResult } from "./source-read";
export { listedRepository, sessionRepositorySource, type SessionRepositorySourceOptions } from "./session-repository";
export type {
  FilesRunSource,
  RepoRunSource,
  RunFiles,
  RunSource,
  RunSourceAnswer,
  RunSourceRefusal,
} from "./run-source";
