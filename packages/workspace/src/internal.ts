/**
 * `@flow-state-dev/workspace/internal` — what only FSD's own packages read.
 *
 * Not for apps. Published, so a sibling package's installed tarball resolves
 * it, but outside semver: a name here can change between minors, and the
 * packages that read it (tools) move with it under exact pins. A name an app,
 * example, lab or docs page imports belongs on the root instead; the export
 * check's import census holds that line.
 *
 * @internal
 */

// The group probe local bash uses to forget emptied groups.
export { signalProcessGroup } from "./process-group";

// Git in a run's checkout that runs none of the checkout's commands, and the
// working-tree read beside it: harness-manager's run-end check reads both.
// The limits are exported so tests can lower them. The base copy a run's
// screenshots are taken in is archived from the checkout's objects alone.
export { checkoutGit, isolatedArchive } from "./safe-git";
// A listed file read without following a link and never past its size: the screenshots read the same way.
export { MAX_COPIED_BYTES, readListedFile, WORKING_TREE_LIMITS, workingTreeChanged } from "./working-tree";

// The branch a run's checkout switched to beside its own, read as a landing
// reads it: harness-manager's review checks a recorded pull request against it.
export { switchedBranch } from "./land";
// FIX-3022: whether a merged pull request's head holds a run's head, as GitHub says; the harness manager asks it.
export { commitInPullRequestHead, type CommitInPullRequestHeadOptions } from "./branch-pull-requests";
