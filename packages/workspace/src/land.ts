/**
 * Landing a run's accepted work, from a repository the operator listed on
 * this machine (`LocalWorkspaceHostOptions.localRepositories`): push the
 * run's branch and open a pull request, or merge it into the base branch
 * where the person has it checked out. `localWorkspaceHost`'s `land` calls
 * {@link landRun}; nothing else does.
 *
 * - **A push goes to a pinned URL, never a remote's name.** The run shares
 *   the repository's config and can repoint `origin` or add a
 *   `url.insteadOf`, so the push runs in an empty repository of its own over
 *   the person's objects, to the URL the host pinned at start, with the
 *   person's own credential helpers and nothing in config that runs a
 *   program. A remote repointed since is refused, naming the pin file, the
 *   same as a fetch. Never a force push.
 * - **Only the remote calls hold the host's credentials.** The push,
 *   `ls-remote`, fetch and `gh` start with `HOST_REMOTE_PASS` (gh's tokens,
 *   the ssh agent); every local git call starts with `HOST_GIT_PASS`, which
 *   carries none (`./child-env`).
 * - **A merge never resolves a conflict.** It runs in the person's checkout
 *   of the base branch, refuses one with uncommitted changes, and on a
 *   conflict aborts, so the checkout is as it was, and says which files.
 * - **The run's branch only ever moves forward, to the run's own commits.**
 *   A run that switched its checkout to a branch it named and committed there
 *   has the run's branch fast-forwarded to that commit, and that lands, but
 *   only when every commit it adds was made in that checkout (its HEAD
 *   reflog, see `notMadeHere`): another branch's commits are refused
 *   `off-branch`, as are branches that each hold commits the other lacks.
 *   A landing refused after the move puts the branch back.
 *   A pull request the run opened itself from its own branch, holding that
 *   commit, is the landing instead: nothing is moved or pushed.
 *   Whatever fails, its commits stay where they are, so the person can try again.
 * - **A run with no commits over its base lands nothing**: refused
 *   `no-commits` before anything is pushed or merged.
 * - **Work the remote's base already holds is landed**: a pull request of it
 *   is one GitHub refuses, so nothing is pushed or opened, and the landing
 *   says `in-base`.
 *
 * - **A pull request goes into a branch the remote has.** When the run's base
 *   is gone from the remote (its pull request merged and the branch was
 *   deleted), it asks to merge into the remote's default branch instead.
 *
 * Every refusal is a `WorkspaceRefusedError` whose message says what
 * happened and, where there is one, what clears it. A git read that fails
 * while the landing is judged is raised as git's own error, and nothing lands.
 * One that fails after git finished the merge undoes nothing, and says so.
 */
import { appendGitConfigEnv, GH_TOKEN_CREDENTIAL_HELPER, pullRequestKey, pullRequestRefFromUrl } from "@flow-state-dev/core/harness";
import { existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { childEnv, HOST_GIT_PASS, HOST_REMOTE_PASS } from "./child-env";
import { run } from "./exec";
import { scratchDir } from "./held-work";
import { WorkspaceRefusedError } from "./refused";
import { lsRemote, singleRemote } from "./remote-default";
import { checkRemoteShape, redactRemote, withoutCredential, type AllowedRemote } from "./remotes";
import type { KeptFetchPins } from "./repository";
import { hostGit, hostGitText, remoteCallConfig } from "./host-git";
import { firstLine, isAncestor } from "./worktree";
import { errorText } from "@flow-state-dev/core/helpers";

/** How long one landing may take, by default: every command in it shares this one deadline. */
const LAND_TIMEOUT_MS = 2 * 60_000;

/**
 * How long each command that puts a checkout back after a failed merge may
 * take: its own bound, not what is left of the landing's, so a merge that ran
 * out the landing's time is still undone.
 */
const RESTORE_TIMEOUT_MS = 30_000;

/** The run whose work lands: its checkout and branch, and the ref it was cut from. */
export interface LandTarget {
  /** The run's checkout. */
  readonly cwd: string;
  /** The run's branch. */
  readonly branch: string;
  /**
   * The ref the run's branch was cut from, as its place recorded it. Absent
   * or `"HEAD"`: the branch the repository's own checkout is on now.
   */
  readonly baseRef?: string | null;
  /**
   * The commit the run's branch was cut at. When the run's branch is gone
   * (the run renamed it, or moved its work to a branch of its own), the
   * branch the checkout has checked out is landed instead, but only when it
   * holds commits over this one, no pull request open from it is someone
   * else's (see {@link ownPullRequests}), and, with none of the run's open
   * from it, the remote doesn't have it yet. A merge takes it only when the
   * run's branch was renamed to it in the run's checkout, and refuses it
   * `moved-branch` otherwise. Absent: a gone branch is refused.
   */
  readonly baseCommit?: string | null;
  /**
   * The pull requests known to be the run's own, by `pullRequestKey`. When
   * the run's branch is gone and the branch its checkout is on is pushed
   * instead, a pull request open from that branch that isn't one of these may
   * be someone else's, so nothing is pushed and the landing is refused
   * `foreign-pull-request`. And one open from the run's branch into a branch
   * other than its base (stacked on another pull request) is the run's only
   * when it is one of these. Absent: none is.
   */
  readonly ownPullRequests?: readonly string[] | null;
  /**
   * The commit a check of the run's work passed (harness-manager's settlement
   * check). What would land must be exactly this commit: a branch that moved
   * past it since is refused `moved-since-check`, and nothing moves. Absent:
   * whatever the branch holds lands.
   */
  readonly checkedCommit?: string | null;
  /**
   * The open pull request the run was started on
   * (`WorkspaceHost.pullRequestStart`): `baseRef` is that pull request's own
   * branch on the remote. The one landing is a push of the run's commits to
   * that branch, never forced. None is opened, and nothing is merged here.
   */
  readonly pullRequest?: number | null;
}

/** How a run's accepted work lands. */
export type LandRequest =
  | {
      readonly kind: "pull-request";
      /** The pull request's title. */
      readonly title: string;
      /** The pull request's description. */
      readonly body: string;
      /** The `gh` to run. Default `"gh"` on `PATH`. */
      readonly gh?: string;
      /** The whole landing's wall clock. Default two minutes. */
      readonly timeoutMs?: number;
      /**
       * Land only on a pull request already open from the branch into its
       * base: when none is (it was closed or merged since it was found), or
       * GitHub can't say, nothing is pushed and none is opened, and the
       * landing is refused `pull-request-gone` or `pull-request-failed`.
       */
      readonly onlyExisting?: boolean;
    }
  | {
      readonly kind: "merge";
      /** The whole landing's wall clock. Default two minutes. */
      readonly timeoutMs?: number;
    };

/** Where a run's work landed. */
export type Landed =
  | {
      readonly kind: "pull-request";
      /** The pull request's web link. */
      readonly url: string;
      readonly number: number;
      /**
       * The branch pushed: the run's own, or the one its checkout is on when
       * the run moved its work off it (see `LandTarget.baseCommit`).
       */
      readonly branch: string;
      /** The branch the pull request asks to merge into, on the remote. */
      readonly base: string;
      /**
       * The base the run's work was cut from, when the remote no longer has
       * that branch (its pull request merged and the branch was deleted), so
       * the pull request asks to merge into the remote's default branch,
       * `base`, instead. Absent when it went into the run's own base.
       */
      readonly baseGone?: string;
      /** The remote pushed to, with any credential removed. */
      readonly remote: string;
      /**
       * `true` when the pull request was already open from the branch: the
       * branch was pushed to it and no pull request was opened. Absent on a
       * landing that opened one.
       */
      readonly existing?: boolean;
    }
  | {
      readonly kind: "merge";
      /** The branch merged into: the base, in the person's checkout. */
      readonly branch: string;
      /** The commit that branch is at after the merge. */
      readonly commit: string;
      /** The checkout the base branch is checked out in, where the merge ran. */
      readonly checkout: string;
      /** The run's branch, merged: its own, or the one its checkout is on (see `LandTarget.baseCommit`). */
      readonly from: string;
    }
  | {
      /** Asked for a pull request, and the remote's base already held the work: nothing was pushed or opened. */
      readonly kind: "in-base";
      /** The branch on the remote that holds it. */
      readonly base: string;
      /** The commit that would have landed. */
      readonly commit: string;
    };

/** What {@link landRun} needs from the host. */
export interface LandHost {
  /** The listed repository the run's checkout is a worktree of. */
  readonly repo: string;
  /** That repository's pins, as the host read them at start. */
  readonly pins: KeptFetchPins | undefined;
  /** The host's environment for git. */
  readonly env: Record<string, string>;
  /**
   * The names a remote call (push, `ls-remote`, fetch, `gh`) may see from the
   * host's environment: `HOST_REMOTE_PASS` and the host's `remotes.pass`.
   * Default `HOST_REMOTE_PASS`.
   */
  readonly remotePass?: readonly string[];
  /**
   * The GitHub repository (`host/owner/name`, gh's `--repo`) a pinned remote's
   * URL names, or `undefined` when it names none. Default {@link repoOf}.
   */
  readonly pullRequestRepo?: (url: string) => string | undefined;
  /** The GitHub account a pull request is pushed and opened as: `LocalWorkspaceHostOptions.pullRequestsAs`. */
  readonly pullRequestsAs?: { readonly token: string };
}

/**
 * The ways a run's branch can land on this host, asked before the review is:
 * `merge` for a run in a listed repository; `pull-request` too when its base
 * has a pinned remote that names a GitHub repository, the same checks
 * {@link landRun} makes before it pushes. Never throws: what can't be read
 * offers nothing.
 */
export async function landWays(host: LandHost, target: LandTarget): Promise<Array<LandRequest["kind"]>> {
  const git = hostGitText(() => RESTORE_TIMEOUT_MS, host.env);
  try {
    const { repo } = await pullRequestPlace(git, host, target.baseRef);
    if (target.pullRequest != null) return repo === undefined ? [] : ["pull-request"];
    return repo === undefined ? ["merge"] : ["pull-request", "merge"];
  } catch {
    return [];
  }
}

/**
 * The GitHub repository (`host/owner/name`) a run's base lands in: the one
 * its pinned remote's URL names, read the way {@link landRun} reads it, so
 * `gh` can be told the repository instead of reading it from a checkout the
 * run can configure. `undefined` when there is none or it can't be read.
 * Never throws.
 */
export async function pullRequestRepository(host: LandHost, target: Pick<LandTarget, "baseRef">): Promise<string | undefined> {
  const git = hostGitText(() => RESTORE_TIMEOUT_MS, host.env);
  try {
    return (await pullRequestPlace(git, host, target.baseRef)).repo;
  } catch {
    return undefined;
  }
}

/** The pull request already open from a run's branch, as {@link existingPullRequest} finds it. */
export interface ExistingPullRequest {
  /** The pull request's web link. */
  readonly url: string;
  readonly number: number;
  /**
   * The branch it is open from: the run's own; the one its checkout is on when
   * the run's own is gone, which a landing pushes (see `LandTarget.baseCommit`);
   * or, `unreachable`, the one its checkout switched to beside the run's own.
   */
  readonly branch: string;
  /**
   * The branch's tip against the pull request's head: `pushed` when the head
   * is the tip or already holds it (a push would change nothing), `ahead`
   * when the tip holds the head and more (a push adds the rest), `diverged`
   * when the head has commits the tip lacks, or one this repository doesn't
   * have (a push wouldn't fast-forward). Absent when GitHub gave no head, or
   * the branch couldn't be read.
   */
  readonly tip?: PullRequestTip;
  /**
   * Set when the pull request is open from the branch the run's checkout
   * switched to, beside the run's own branch: a landing pushes the run's
   * branch, never this one, so no push can reach it. It is taken as the
   * landing only when it is the run's own and already holds HEAD. `tip` is
   * the checkout's HEAD against its head.
   */
  readonly unreachable?: true;
}

/** How a run's branch tip stands against the head of the pull request open from it: see {@link ExistingPullRequest.tip}. */
export type PullRequestTip = "pushed" | "ahead" | "diverged";

// FIX-2781.
/**
 * The pull request already open from the branch {@link landRun} would land,
 * into the base it would land on, asked before the review is, so a run whose
 * work goes onto an open pull request is never offered a second one. The
 * same checks `landRun` makes before it pushes (the branch, the pinned
 * remote, the GitHub repository it names), then `gh pr list --head <branch>
 * --state open`. With none, a run whose checkout switched to a branch it
 * named (one a landing moves the run's branch up to) is asked about that
 * branch too, and a pull request open from it comes back `unreachable`.
 * `null` when there is none, or no pull request can be opened here.
 *
 * @throws when it can't be told: the branch, the base or GitHub can't be read.
 */
export async function existingPullRequest(
  host: LandHost,
  target: LandTarget,
  options: { readonly gh?: string; readonly timeoutMs?: number } = {},
): Promise<ExistingPullRequest | null> {
  const deadline = Date.now() + (options.timeoutMs ?? LAND_TIMEOUT_MS);
  const left = () => Math.max(1, deadline - Date.now());
  const git = hostGitText(left, host.env);
  const { branch, catchUp } = await branchToLand(git, target).catch((error: unknown) => {
    // A checkout a landing would refuse is no answer here: the pull request is still the branch's.
    if (error instanceof WorkspaceRefusedError && error.reason === "off-branch") return { branch: target.branch, catchUp: undefined };
    throw error;
  });
  const { remote, repo } = await pullRequestPlace(git, host, target.baseRef);
  if (remote === undefined || repo === undefined) return null;
  const ghDir = scratchDir();
  try {
    const gh = { gh: options.gh ?? "gh", ghDir, ghEnv: { GH_PROMPT_DISABLED: "1", GIT_CEILING_DIRECTORIES: dirname(ghDir), ...ghTokenOf(host, repo) }, where: ["--repo", repo], pass: host.remotePass ?? HOST_REMOTE_PASS };
    if (target.pullRequest != null) {
      const on = await startedOn(gh, remote.base, target.pullRequest, left());
      if (on === undefined) return null;
      const tip = on.head === undefined ? undefined : await tipAgainst(git, target.cwd, catchUp?.tip ?? `refs/heads/${branch}`, on.head);
      return { url: on.url, number: target.pullRequest, branch: remote.base, ...(tip === undefined ? {} : { tip }) };
    }
    // Into the base a landing would ask for: the remote's default branch when the run's is gone.
    const judged = checkRemoteShape(remote.url);
    // A base gone with no default to fall back on throws `base-gone`: it can't be told where a pull request would be.
    const base = "reason" in judged ? remote.base : (await baseOnRemote(host, remote, judged, left)).base;
    // One the run stacked on another's branch is into that branch: found as one of the run's own.
    const own = await openPullRequestOf(gh, branch, base, left(), target.ownPullRequests);
    // A run that switched to a branch it named may have opened its pull request from there (FIX-3021).
    const switched = own === undefined ? catchUp?.head : undefined;
    const beside = switched === undefined ? undefined : await openPullRequestOf(gh, switched, base, left(), target.ownPullRequests);
    const open = own ?? beside;
    const ref = open === undefined ? null : pullRequestRefFromUrl(open.url);
    if (open === undefined || ref === null) return null;
    const tip = open.head === undefined ? undefined : await tipAgainst(git, target.cwd, catchUp?.tip ?? `refs/heads/${branch}`, open.head);
    return {
      url: open.url,
      number: ref.number,
      branch: beside === undefined || switched === undefined ? branch : switched,
      ...(tip === undefined ? {} : { tip }),
      ...(beside === undefined ? {} : { unreachable: true as const }),
    };
  } finally {
    try {
      rmSync(ghDir, { recursive: true, force: true });
    } catch {}
  }
}

/**
 * Land a run's branch, by `request.kind`.
 *
 * A pull request already open from the branch into its base is the
 * landing: the branch is pushed to it, and no second one is opened.
 * A pull request of work the remote's base already holds is never asked for:
 * it lands `in-base`, with nothing pushed.
 *
 * A run started on an open pull request (`target.pullRequest`) lands only
 * there: its `baseRef` is that pull request's branch, which its commits are
 * pushed to, and a merge is refused.
 *
 * @throws WorkspaceRefusedError `pull-request-run`, `branch-gone`, `off-branch`, `branch-checked-out`, `no-commits`, `base-unknown`, `no-push-remote`, `no-pull-request-repo`,
 *   `remote-repointed`, `base-gone`, `foreign-pull-request`, `foreign-branch`, `push-failed`, `pull-request-failed`, `pull-request-gone`, `pull-request-host`,
 *   `moved-branch`, `base-not-checked-out`, `checkout-dirty`, `checkout-busy`, `merge-conflict` or
 *   `merge-failed`, each saying what happened.
 */
export async function landRun(host: LandHost, target: LandTarget, request: LandRequest): Promise<Landed> {
  const deadline = Date.now() + (request.timeoutMs ?? LAND_TIMEOUT_MS);
  const left = () => Math.max(1, deadline - Date.now());
  const git = hostGitText(left, host.env);
  const restoreGit = hostGitText(() => RESTORE_TIMEOUT_MS, host.env);
  const { branch, moved, catchUp } = await branchToLand(git, target);
  if (target.checkedCommit != null) await refuseUnchecked(git, target, catchUp?.tip ?? `refs/heads/${branch}`, target.checkedCommit);
  const landing = { ...target, branch };
  const place = await pullRequestPlace(git, host, target.baseRef);
  if (target.pullRequest != null) {
    if (request.kind === "merge") {
      throw new WorkspaceRefusedError("pull-request-run", `This run works on pull request #${target.pullRequest}, so its work is pushed there and nothing was merged here.`);
    }
    // Its commits go onto someone's open pull request, so only from the run's own branch.
    if (moved) {
      throw new WorkspaceRefusedError(
        "branch-gone",
        `The run's branch "${target.branch}" no longer exists, so nothing was pushed to pull request #${target.pullRequest}. ` +
          `Put the run's commits back on "${target.branch}", then land again.`,
      );
    }
  }
  if (request.kind === "merge" && moved) await refuseUnrenamed(git, target, branch);
  // `rev-list --verify-objects` says a mismatch on stderr and still exits 0.
  const gitErr = async (cwd: string, args: string[]) =>
    (await hostGit(args, { cwd, timeoutMs: left(), env: { ...host.env } })).stderr.trim();
  // Caught up, the branch holds HEAD's commits over it, so it isn't empty.
  if (catchUp === undefined) await refuseEmpty(git, target, branch);
  // Before anything moves, on what lands: HEAD's commit when the branch is caught up to it.
  await refuseCorruptObjects(git, gitErr, target, branch, place.base, target.checkedCommit ?? catchUp?.tip);
  if (request.kind === "merge") {
    const merging = () => merge(git, restoreGit, host.repo, place.base, landing.branch, childEnv({ pass: HOST_GIT_PASS, env: host.env }), target.checkedCommit ?? undefined);
    return catchUp === undefined ? await merging() : await movedUpFor(git, target, catchUp, merging);
  }
  // A pull request moves the branch only once it is known the run opened none from its own (see `openPullRequest`).
  return await openPullRequest(git, host, landing, moved ? target.branch : undefined, place, request, left, catchUp);
}

/** Refuse when `landing` (what would land) is no longer the commit a check passed. */
async function refuseUnchecked(git: Git, target: LandTarget, landing: string, checked: string): Promise<void> {
  const tip = await git(target.cwd, ["rev-parse", "--verify", "--quiet", `${landing}^{commit}`]).catch(() => "");
  if (tip === checked) return;
  throw new WorkspaceRefusedError(
    "moved-since-check",
    `The run's branch moved since its work was checked (checked ${checked.slice(0, 12)}, now ${tip === "" ? "unreadable" : tip.slice(0, 12)}), so nothing was landed. ` +
      `Send it back to the run, which settles it again.`,
  );
}

/**
 * The branch that holds the run's work: its own when it still exists, else
 * the one its checkout has checked out, when that holds commits over the
 * run's base commit. A run that renamed its branch, or moved its work to one
 * it named, lands from there. `moved` says which: such a branch may be
 * someone else's, which a pull request landing checks before it pushes.
 */
async function branchToLand(git: Git, target: LandTarget): Promise<{ branch: string; moved: boolean; catchUp?: CatchUp }> {
  const has = (ref: string) => isCommit(git, target.cwd, ref);
  const head = await currentBranch(git, target.cwd);
  if (await has(`refs/heads/${target.branch}`)) {
    const catchUp = head === target.branch ? undefined : await catchUpTo(git, target, head);
    return { branch: target.branch, moved: false, ...(catchUp === undefined ? {} : { catchUp }) };
  }
  const base = target.baseCommit ?? undefined;
  if (head !== undefined && base !== undefined && (await has(base))) {
    const holds =
      (await isAncestor(git, target.cwd, base, `refs/heads/${head}`)) &&
      Number(await git(target.cwd, ["rev-list", "--count", `${base}..refs/heads/${head}`]).catch(() => "0")) > 0;
    if (holds) return { branch: head, moved: true };
  }
  throw new WorkspaceRefusedError(
    "branch-gone",
    `The run's branch "${target.branch}" no longer exists, and the checkout in ${target.cwd} is ` +
      (head === undefined ? "on no branch" : `on "${head}", which holds no commits over the run's base`) +
      `, so there is nothing to land.`,
  );
}

/**
 * Refuse to land work whose objects don't hash to their names. A run may write
 * the shared object store (`checkoutGitDirs`), so it can swap a loose
 * object's file for another object's: git reads it without complaint, and a
 * merge would land content no commit names. Every object the branch reaches
 * past its base is read and hashed (`rev-list --verify-objects`): from `tip`
 * when the branch is caught up to its checkout's HEAD, which is what lands.
 *
 * The base is told by what the run can't move: the commit the host recorded
 * it at, and the base's local branch. Never a remote-tracking ref: the run
 * writes those, and one moved to its tip would leave nothing to check.
 *
 * Defence in depth, not a guarantee. It does not cover an object the base
 * already reaches (a run that overwrote one of those passes, and the merge
 * carries it), and a run still working in the same store can change an
 * object between this check and the merge or push. Closing both needs a
 * store each run writes on its own, whose objects are checked as they move
 * into the shared one.
 */
async function refuseCorruptObjects(
  git: Git,
  gitErr: (cwd: string, args: string[]) => Promise<string>,
  target: LandTarget,
  branch: string,
  base: Base,
  tip?: string,
): Promise<void> {
  const has = (ref: string) => isCommit(git, target.cwd, ref);
  const exclude: string[] = [];
  for (const ref of [target.baseCommit ?? undefined, base.local === undefined ? undefined : `refs/heads/${base.local}`]) {
    if (ref !== undefined && ref !== `refs/heads/${branch}` && (await has(ref))) exclude.push(ref);
  }
  const landing = tip ?? `refs/heads/${branch}`;
  const args = ["rev-list", "--objects", "--verify-objects", landing, ...(exclude.length > 0 ? ["--not", ...exclude] : []), "--"];
  const said = await gitErr(target.cwd, args).catch((err: unknown) => errorText(err) || "rev-list failed");
  if (said !== "") {
    throw new WorkspaceRefusedError(
      "corrupt-object",
      `"${branch}" reaches an object in the repository's store whose content doesn't match its name, so nothing was landed. ` +
        `Run \`git fsck\` in ${target.cwd} to see which. (${firstLine(said)})`,
    );
  }
}

/**
 * The run's branch moved forward to the commit its checkout is on: see {@link catchUpTo}.
 * The run's branch is what lands, not the one the checkout switched to: landing from that one
 * would be a `moved` landing, which merges only a renamed branch (`refuseUnrenamed`). A pull
 * request open from the switched branch is never pushed to; it is the landing only when it is
 * the run's own and already holds HEAD (`runOpenedPullRequest`).
 */
interface CatchUp {
  /** The run's branch's tip now. */
  readonly from: string;
  /** The checkout's HEAD commit, which holds `from` and more. */
  readonly tip: string;
  /** What the checkout is on, for messages: a branch's name or `a detached HEAD`. */
  readonly on: string;
  /** The branch the checkout is on; absent on a detached HEAD. */
  readonly head?: string;
}

/**
 * The branch the run's checkout switched to beside the run's branch, holding
 * its tip and more: the one a landing catches the run's branch up to, read
 * the same way. `null` when the checkout is on the run's branch, a detached
 * HEAD or a branch that diverged from it, or the run's branch is gone.
 */
export async function switchedBranch(target: Pick<LandTarget, "cwd" | "branch" | "baseRef">): Promise<string | null> {
  const git = hostGitText(() => RESTORE_TIMEOUT_MS);
  const head = await currentBranch(git, target.cwd);
  if (head === undefined || head === target.branch) return null;
  const caught = await catchUpTo(git, target, head).catch(() => undefined);
  return caught?.head ?? null;
}

/**
 * When the run's checkout is off the run's branch (the run switched to a
 * branch of its own and committed there), the move that lands its commits on
 * the run's branch: a fast-forward, only when HEAD holds the branch's tip and
 * more. `undefined` when HEAD is at the branch's tip, or can't be read.
 * A branch with commits HEAD lacks is refused `off-branch`: neither can
 * stand for the other without dropping work.
 */
async function catchUpTo(git: Git, target: Pick<LandTarget, "cwd" | "branch" | "baseRef">, head: string | undefined): Promise<CatchUp | undefined> {
  const rev = (ref: string) => commitAt(git, target.cwd, ref);
  const from = await rev(`refs/heads/${target.branch}`);
  const tip = await rev("HEAD");
  if (from === undefined || tip === undefined || from === tip) return undefined;
  const on = head === undefined ? "a detached HEAD" : `"${head}"`;
  // HEAD left behind the branch (a look at the base, a bisect): the branch already holds everything.
  if (await isAncestor(git, target.cwd, tip, from)) return undefined;
  if (!(await isAncestor(git, target.cwd, from, tip))) {
    throw new WorkspaceRefusedError(
      "off-branch",
      `The run's checkout in ${target.cwd} is on ${on}, not the run's branch "${target.branch}", and each has commits the other lacks, ` +
        `so nothing was landed. Put all of the run's work on "${target.branch}", then land again.`,
    );
  }
  const foreign = await notMadeHere(git, target, from, tip);
  if (foreign !== undefined) {
    throw new WorkspaceRefusedError(
      "off-branch",
      `The run's checkout in ${target.cwd} is on ${on}, not the run's branch "${target.branch}", and ${on} holds commits this checkout ` +
        `didn't make (${foreign.slice(0, 12)} among them), so it may be someone else's work and nothing was landed. ` +
        `Put only the run's own commits on "${target.branch}", then land again.`,
    );
  }
  return { from, tip, on, ...(head === undefined ? {} : { head }) };
}

/**
 * The first commit between `from` and `tip` that wasn't made in the run's
 * checkout, or `undefined` when all were. HEAD's reflog is the checkout's
 * own, so a commit made there (`commit`, `commit (amend)`, `cherry-pick`,
 * `rebase`) is in it; a branch fetched or made elsewhere and checked out or
 * detached onto is in it only as a `checkout`. Commits the base already
 * holds (the run merged its base in) are passed over. What git can say, no
 * more: the run can write its own reflog, as with `refuseUnrenamed`.
 */
async function notMadeHere(git: Git, target: Pick<LandTarget, "cwd" | "baseRef">, from: string, tip: string): Promise<string | undefined> {
  const base = target.baseRef == null || target.baseRef === "HEAD" ? undefined : target.baseRef;
  const baseKnown = base !== undefined && (await isCommit(git, target.cwd, base));
  const listed = await git(target.cwd, ["rev-list", tip, "--not", from, ...(baseKnown ? [base!] : [])]);
  const log = await git(target.cwd, ["reflog", "show", "--format=%H %gs", "HEAD", "--"]).catch(() => "");
  const made = new Set(
    log
      .split("\n")
      .filter((line) => /^[0-9a-f]{40} (commit|cherry-pick|rebase)/.test(line))
      .map((line) => line.slice(0, 40)),
  );
  return listed.split("\n").find((commit) => commit !== "" && !made.has(commit));
}

/**
 * Fast-forward the run's branch to the checkout's HEAD, only from the tip it
 * was read at, and only when no checkout has it checked out: moving a branch
 * under a checkout would leave that checkout's files behind it.
 */
async function moveUp(git: Git, target: LandTarget, catchUp: CatchUp): Promise<void> {
  const listed = await git(target.cwd, ["worktree", "list", "--porcelain"]);
  if (listed.split("\n").includes(`branch refs/heads/${target.branch}`)) {
    throw new WorkspaceRefusedError(
      "branch-checked-out",
      `The run's checkout in ${target.cwd} is on ${catchUp.on}, not the run's branch "${target.branch}", which another checkout has checked out, ` +
        `so it wasn't moved up to the run's commits and nothing was landed. Free "${target.branch}" there, or merge ${catchUp.on} into it, then land again.`,
    );
  }
  await git(target.cwd, ["update-ref", "-m", `land: fast-forward to ${catchUp.on}`, `refs/heads/${target.branch}`, catchUp.tip, catchUp.from]);
}

/**
 * Run `landing` with the run's branch moved up to the checkout's HEAD, and
 * move it back when the landing throws, so a refused or failed landing
 * leaves the branch where it was. Only from the tip it was moved to.
 */
async function movedUpFor<T>(git: Git, target: LandTarget, catchUp: CatchUp, landing: () => Promise<T>): Promise<T> {
  await moveUp(git, target, catchUp);
  try {
    return await landing();
  } catch (error) {
    await git(target.cwd, ["update-ref", "-m", "land: refused, moved back", `refs/heads/${target.branch}`, catchUp.from, catchUp.tip]).catch(() => undefined);
    throw error;
  }
}

// FIX-3021.
/**
 * The pull request the run opened itself from the branch its checkout is on,
 * into `base`: open from it, with a head that holds the checkout's HEAD. That
 * one is the landing, so a second of the same commits is never opened from
 * the run's branch, but only when it is one of the run's own
 * (`LandTarget.ownPullRequests`); another is refused `foreign-pull-request`.
 * Not knowing is refused, before anything is pushed.
 */
async function runOpenedPullRequest(
  git: Git,
  gh: GhCall,
  target: LandTarget,
  catchUp: CatchUp,
  base: string,
  timeoutMs: number,
): Promise<string | undefined> {
  if (catchUp.head === undefined) return undefined;
  let open: { url: string; head?: string } | undefined;
  try {
    open = await openPullRequestOf(gh, catchUp.head, base, timeoutMs);
  } catch (error) {
    throw new WorkspaceRefusedError(
      "pull-request-failed",
      `The run's checkout is on "${catchUp.head}", not "${target.branch}", and GitHub couldn't be asked whether a pull request is already open from it, ` +
        `so nothing was pushed: ${firstLine(error) ?? "gh gave no reason"}.`,
    );
  }
  const ref = open === undefined ? null : pullRequestRefFromUrl(open.url);
  if (open?.head === undefined || ref === null) return undefined;
  const holds =
    open.head === catchUp.tip ||
    ((await git(target.cwd, ["cat-file", "-e", `${open.head}^{commit}`]).then(() => true, () => false)) &&
      (await isAncestor(git, target.cwd, catchUp.tip, open.head)));
  if (!holds) return undefined;
  // Its head being HEAD says nothing of whose it is: the run may have checked out someone else's.
  if ((target.ownPullRequests ?? []).includes(pullRequestKey(ref))) return open.url;
  throw new WorkspaceRefusedError(
    "foreign-pull-request",
    `The run's checkout is on "${catchUp.head}", not "${target.branch}", where pull request #${ref.number} is open and isn't one of this run's, ` +
      `so it wasn't taken as the landing and nothing was pushed. If it is the run's, land it there; otherwise put the run's commits on "${target.branch}".`,
  );
}

/**
 * Refuse a branch with no commits over the run's base commit, before anything
 * is pushed or merged: a pull request of it is one GitHub refuses, and a merge
 * of it lands nothing. Not told without a base commit.
 */
async function refuseEmpty(git: Git, target: LandTarget, branch: string): Promise<void> {
  const base = target.baseCommit ?? undefined;
  if (base === undefined) return;
  const counted = await git(target.cwd, ["rev-list", "--count", `${base}..refs/heads/${branch}`]).catch(() => undefined);
  if (counted === undefined || Number(counted) > 0) return;
  throw new WorkspaceRefusedError(
    "no-commits",
    `The run made no commits on "${branch}", so there is nothing to land and nothing was pushed or merged. ` +
      `If its work is on another branch, put it on "${branch}", then land again.`,
  );
}

// FIX-2991.
/**
 * Refuse a merge from `branch`, the one the checkout is on, unless the run's
 * own branch was renamed to it in the run's checkout: that checkout's own
 * HEAD reflog holds `Branch: renamed` entries leading from `target.branch` to
 * `branch`. HEAD's, not the branch's: a branch's reflog moves with it, so an
 * earlier branch of the run's name renamed elsewhere would carry the entry
 * too. A merge asks GitHub nothing, so this is all git can say: a branch the
 * checkout was moved onto, someone else's or one cut from the run's work,
 * looks the same, and merging it would land whatever else it holds.
 */
async function refuseUnrenamed(git: Git, target: LandTarget, branch: string): Promise<void> {
  const log = await git(target.cwd, ["reflog", "show", "--format=%gs", "HEAD", "--"]).catch(() => "");
  // Newest first: walk them oldest first, following the name from the run's branch.
  let name = target.branch;
  for (const entry of log.split("\n").reverse()) {
    const rename = /^Branch: renamed refs\/heads\/(.+) to refs\/heads\/(.+)$/.exec(entry);
    if (rename !== null && rename[1] === name) name = rename[2]!;
  }
  if (name === branch) return;
  throw new WorkspaceRefusedError(
    "moved-branch",
    `The run's branch "${target.branch}" no longer exists, and its checkout is on "${branch}", which wasn't renamed from it, ` +
      `so it may hold someone else's work and nothing was merged. ` +
      `If it is the run's, rename it back to "${target.branch}" and merge again, or open a pull request instead.`,
  );
}

/** A git call: run in `cwd`, resolving with its trimmed output, rejecting on a non-zero exit. */
export type Git = (cwd: string, args: string[], env?: Record<string, string>) => Promise<string>;

/** The commit `ref` names at `cwd`, or `undefined` when it names none or the probe failed. */
export const commitAt = (git: Git, cwd: string, ref: string): Promise<string | undefined> =>
  git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).catch(() => undefined);

/**
 * Whether `ref` names a commit at `cwd`. A probe that failed reads as no. Held-work
 * verification uses `hasCommit` in `local-host.ts` instead, which raises such a failure.
 */
export const isCommit = (git: Git, cwd: string, ref: string): Promise<boolean> =>
  git(cwd, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`]).then(() => true, () => false);

/** The branch checked out at `cwd`, or `undefined` when HEAD is detached or the probe failed. */
export const currentBranch = (git: Git, cwd: string): Promise<string | undefined> =>
  git(cwd, ["symbolic-ref", "--quiet", "--short", "HEAD"]).catch(() => undefined);

/** The remote a push goes to, as {@link pushRemote} reads it. */
type PushRemote = { remoteName: string; url: string; base: string };

/**
 * Where a run's branch would land, read the same way by {@link landWays},
 * {@link existingPullRequest} and {@link landRun}: the run's base, the pinned
 * remote a push goes to, and the GitHub repository that remote names
 * (`undefined` where there is none).
 */
async function pullRequestPlace(
  git: Git,
  host: LandHost,
  baseRef: string | null | undefined,
): Promise<{ base: Base; remote: PushRemote | undefined; repo: string | undefined }> {
  const base = await resolveBase(git, host.repo, host.pins, baseRef);
  const remote = pushRemote(host.pins, base);
  return { base, remote, repo: remote === undefined ? undefined : (host.pullRequestRepo ?? repoOf)(remote.url) };
}

/**
 * The base the run was cut from. `local` is the branch a merge lands on;
 * `remote` is set when the base is a remote-tracking ref (`origin/main`,
 * `refs/remotes/origin/main`): the pinned remote and its branch there, which a
 * pull request targets.
 */
interface Base {
  /** The local branch: `baseRef`'s own, or the one that tracks a remote base, as pinned. `undefined` when none does. */
  readonly local: string | undefined;
  /** For a remote-tracking base: the remote it is on and the branch's name there. */
  readonly remote?: { readonly remoteName: string; readonly branch: string };
  /** How the run named its base, for messages. */
  readonly named: string;
}

/**
 * Read `baseRef` as a {@link Base}: none or `HEAD` is the repository's
 * checked-out branch; a local branch of that name wins over a remote-tracking
 * ref spelled the same (a local `origin/main` is a branch); a remote-tracking
 * ref is split by the remotes the host pinned, never by the live config.
 */
async function resolveBase(git: Git, repo: string, pins: KeptFetchPins | undefined, baseRef: string | null | undefined): Promise<Base> {
  if (baseRef == null || baseRef === "HEAD") {
    try {
      const local = await git(repo, ["symbolic-ref", "--quiet", "--short", "HEAD"]);
      return { local, named: local };
    } catch {
      throw new WorkspaceRefusedError(
        "base-unknown",
        `${repo} has no branch checked out, so there is no base branch to land on. Check one out there, then try again.`,
      );
    }
  }
  if (baseRef.startsWith("refs/heads/")) return { local: baseRef.slice("refs/heads/".length), named: baseRef };
  const exists = (ref: string) => isCommit(git, repo, ref);
  let tracking: string;
  if (baseRef.startsWith("refs/remotes/")) tracking = baseRef;
  else if (await exists(`refs/heads/${baseRef}`)) return { local: baseRef, named: baseRef };
  else if (await exists(`refs/remotes/${baseRef}`)) tracking = `refs/remotes/${baseRef}`;
  else return { local: baseRef, named: baseRef };
  const name = tracking.slice("refs/remotes/".length);
  // The longest pinned remote name it starts with: a remote may itself have a slash.
  const remoteName = [...(pins?.remotes.keys() ?? [])]
    .filter((remote) => name.startsWith(`${remote}/`))
    .sort((a, b) => b.length - a.length)[0];
  if (remoteName === undefined) {
    throw new WorkspaceRefusedError(
      "base-unknown",
      `The run's base "${baseRef}" is on a remote ${repo} didn't have when the host started, so there is no base to land on.`,
    );
  }
  const local = [...(pins?.upstreams ?? [])].find(([, upstream]) => upstream.ref === tracking)?.[0].slice("refs/heads/".length);
  return { local, remote: { remoteName, branch: name.slice(remoteName.length + 1) }, named: baseRef };
}

/**
 * Merge `from` into the base where it is checked out, as a real merge commit
 * whatever the repository's merge config says (`--commit --no-squash`), never
 * overwriting an ignored file. A conflict aborts and says which files.
 */
async function merge(
  git: Git,
  hostRestoreGit: Git,
  repo: string,
  resolved: Base,
  from: string,
  inherited: Record<string, string | undefined>,
  checked?: string,
): Promise<Landed> {
  const base = resolved.local;
  if (base === undefined) {
    throw new WorkspaceRefusedError(
      "base-not-checked-out",
      `No local branch in ${repo} tracks the run's base "${resolved.named}", so there is no checkout to merge into. ` +
        `Check out a branch that tracks it, then try again. The run's commits are still on "${from}".`,
    );
  }
  const listed = await git(repo, ["worktree", "list", "--porcelain"]);
  let checkout: string | undefined;
  let current: string | undefined;
  for (const line of listed.split("\n")) {
    if (line.startsWith("worktree ")) current = line.slice("worktree ".length);
    else if (line === `branch refs/heads/${base}`) checkout = current;
  }
  if (checkout === undefined) {
    throw new WorkspaceRefusedError(
      "base-not-checked-out",
      `"${base}" isn't checked out anywhere in ${repo}, so there is no checkout to merge into. ` +
        `Check it out there, then try again. The run's commits are still on "${from}".`,
    );
  }
  // From here every command runs in the person's checkout, whose config the run shares and can write:
  // nothing in it that names a program is obeyed (`programsOff`).
  const { checkoutGit, restoreGit } = await checkoutGits(git, hostRestoreGit, checkout, inherited, from);
  if ((await checkoutGit(checkout, ["status", "--porcelain", "--untracked-files=no"])) !== "") {
    throw new WorkspaceRefusedError(
      "checkout-dirty",
      `${checkout} has uncommitted changes on "${base}", so nothing was merged. ` +
        `Commit or stash them, then try again. The run's commits are still on "${from}".`,
    );
  }
  // The person's own unfinished merge, rebase, cherry-pick or revert is theirs: refuse before
  // starting, so every merge state this function aborts or resets below is one it began.
  const busy = await operationsInProgress(checkoutGit, checkout);
  if (busy.length > 0) {
    throw new WorkspaceRefusedError(
      "checkout-busy",
      `${checkout} is in the middle of a merge, rebase, cherry-pick or revert (${busy.join(", ")}), so nothing was merged and it was left as it was. ` +
        `Finish or abort it, then try again. The run's commits are still on "${from}".`,
    );
  }
  const merged = await mergeInCheckout(checkoutGit, restoreGit, checkout, from, {
    ...(checked === undefined ? {} : { commit: checked }),
    notRestored: (before, error) => notRestored(checkout, base, from, before, error),
  });
  if (merged.kind === "conflict") {
    throw new WorkspaceRefusedError(
      "merge-conflict",
      `Merging "${from}" into "${base}" conflicts in ${merged.files.join(", ")}, so it was stopped and nothing changed in ${checkout}. ` +
        `Nothing was resolved for you: merge it by hand, or open a pull request instead.`,
    );
  }
  if (merged.kind === "failed") {
    throw new WorkspaceRefusedError(
      "merge-failed",
      merged.error === null
        ? `Merging "${from}" into "${base}" in ${checkout} didn't commit it, so it didn't land. ` +
            `Nothing changed in that checkout. The run's commits are still on "${from}".`
        : `Merging "${from}" into "${base}" in ${checkout} failed: ` +
            ((merged.error as { killed?: unknown }).killed === true ? "it ran out of the landing's time" : (firstLine(merged.error) ?? "git gave no reason")) +
            `. Nothing changed in that checkout. The run's commits are still on "${from}".`,
    );
  }
  if (merged.kind === "unconfirmed") {
    throw new WorkspaceRefusedError(
      "merge-failed",
      `Git finished merging "${from}" into "${base}" in ${checkout}, but couldn't be asked whether it took: ${firstLine(merged.error) ?? "git gave no reason"}. ` +
        `Nothing was undone in that checkout. Land again: a merge that took is found, not made twice.`,
    );
  }
  return { kind: "merge", branch: base, commit: merged.commit, checkout, from };
}

/**
 * The git calls for work in a person's checkout: `git` and `restoreGit` with
 * {@link programsOff}'s overrides, after {@link requireGit}. The overrides go
 * through `GIT_CONFIG_COUNT`/`KEY`/`VALUE`, which keep a key and its value
 * apart (a `-c key=value` splits a subsection holding `=`), and git reads
 * those from 2.31 on: older, this refuses.
 *
 * @param from The branch being merged, which a refusal names.
 */
export async function checkoutGits(
  git: Git,
  hostRestoreGit: Git,
  checkout: string,
  inherited: Record<string, string | undefined>,
  from: string,
): Promise<{ checkoutGit: Git; restoreGit: Git }> {
  await requireGit(git, checkout, (needed, have) =>
    new WorkspaceRefusedError(
      "git-too-old",
      `Merging locally needs git ${needed} or later, to keep the checkout's own config from running a program, ` +
        `and this host has ${have}. Nothing was merged; open a pull request instead, ` +
        `or update git. The run's commits are still on "${from}".`,
    ),
  );
  const off = await programsOff(git, checkout, inherited);
  return { checkoutGit: (cwd, args) => git(cwd, args, off), restoreGit: (cwd, args) => hostRestoreGit(cwd, args, off) };
}

/** The merge, rebase, cherry-pick or revert `checkout` is in the middle of, by the state files git keeps; none is `[]`. */
export async function operationsInProgress(git: Git, checkout: string): Promise<string[]> {
  const busy: string[] = [];
  for (const name of ["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "REBASE_HEAD", "rebase-merge", "rebase-apply"]) {
    if (existsSync(await git(checkout, ["rev-parse", "--path-format=absolute", "--git-path", name]))) busy.push(name);
  }
  return busy;
}

/** What {@link mergeInCheckout} did. Every kind but `merged` left the checkout as it was. */
export type CheckoutMerge =
  | { kind: "merged"; commit: string }
  | { kind: "conflict"; files: string[] }
  /** `error` is what git raised, or `null` when it exited 0 and the branch is still not in HEAD. */
  | { kind: "failed"; error: unknown }
  /** Git finished the merge, then `error` stopped the check that it took. Nothing is undone: a reset could take what the person staged since. */
  | { kind: "unconfirmed"; error: unknown };

/** The files merging `fromCommit` into HEAD conflicts in, from `merge-tree` (which writes nothing to the checkout); none when it can't say. */
async function conflictedPaths(git: Git, checkout: string, fromCommit: string): Promise<string[]> {
  try {
    await git(checkout, ["merge-tree", "--write-tree", "--name-only", "--no-messages", "HEAD", fromCommit]);
    return [];
  } catch (error) {
    // Exit 1 is a conflict: the tree's id, then one conflicted file per line.
    return String((error as { stdout?: unknown }).stdout ?? "").split("\n").slice(1).filter(Boolean);
  }
}

/**
 * Merge `from` into the branch `checkout` has checked out, committed and never
 * squashed, with an ignored file in the checkout refused rather than
 * overwritten. A conflict is never resolved here: the merge is aborted and the
 * checkout put back, and the conflicting files are named from the index's
 * unmerged entries, not from git's wording. Uncommitted changes the merge
 * doesn't touch stay; git refuses a merge that would overwrite one.
 *
 * `git` and `restoreGit` are {@link checkoutGits}'s. The caller has refused a
 * checkout in the middle of another operation ({@link operationsInProgress}).
 *
 * @param options.noFastForward Always make a merge commit.
 * @param options.replayResolutions When git's recorded resolutions (`rerere`)
 *   staged every conflicted file, and this answers that what they staged is
 *   the caller's own (the recorded resolutions are shared with every worktree,
 *   which can plant one), commit the merge rather than abort it.
 * @param options.notRestored The error to throw when the checkout can't be put back at `before`.
 */
export async function mergeInCheckout(
  git: Git,
  restoreGit: Git,
  checkout: string,
  from: string,
  options: {
    noFastForward?: boolean;
    replayResolutions?: (fromCommit: string, files: string[]) => Promise<boolean>;
    notRestored: (before: string, error: unknown) => Error;
    /** Merge this commit of `from`, never `from`'s tip as it reads now: a branch moved since a check isn't merged past it. */
    commit?: string;
  },
): Promise<CheckoutMerge> {
  const fromCommit = options.commit ?? (await git(checkout, ["rev-parse", "--verify", `refs/heads/${from}^{commit}`]));
  const before = await git(checkout, ["rev-parse", "--verify", "HEAD"]);
  const changes = await git(checkout, ["status", "--porcelain", "--untracked-files=no"]);
  try {
    // Explicit, so `merge.ff`/`branch.<base>.mergeOptions` can't make it a squash or leave it uncommitted,
    // and an ignored file in the checkout is refused, not overwritten.
    await git(checkout, [
      "merge",
      "--no-edit",
      "--quiet",
      "--commit",
      "--no-squash",
      "--no-overwrite-ignore",
      ...(options.noFastForward === true ? ["--no-ff"] : []),
      ...(options.commit === undefined ? [from] : ["-m", `Merge branch '${from}'`, options.commit]),
    ]);
  } catch (error) {
    // The index's unmerged entries, not git's wording: `<mode> <object> <stage>\t<path>` per stage.
    // Read and undone on their own time: the merge may have failed by running out the caller's.
    const unmerged = await restoreGit(checkout, ["ls-files", "--unmerged"]).catch(() => "");
    // A conflict git's recorded resolutions staged leaves no unmerged entry, and rerere forgets it:
    // its files are the ones the same merge, done again in memory, conflicts in.
    const staged =
      options.replayResolutions !== undefined &&
      unmerged === "" &&
      existsSync(await restoreGit(checkout, ["rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD"]).catch(() => ""))
        ? await conflictedPaths(restoreGit, checkout, fromCommit)
        : [];
    const replayed =
      staged.length > 0 &&
      (await options.replayResolutions!(fromCommit, staged).catch(() => false)) &&
      (await git(checkout, ["commit", "--no-edit", "--quiet"]).then(() => true, () => false));
    if (!replayed) {
      if (!(await restore(restoreGit, checkout, before, changes))) throw options.notRestored(before, error);
      if (unmerged !== "") return { kind: "conflict", files: [...new Set(unmerged.split("\n").map((line) => line.slice(line.indexOf("\t") + 1)))] };
      if (staged.length > 0) return { kind: "conflict", files: staged };
      return { kind: "failed", error };
    }
  }
  // Success means `from`'s commit is in HEAD now, whatever git printed.
  try {
    const commit = await git(checkout, ["rev-parse", "HEAD"]);
    if (await isAncestor(git, checkout, fromCommit, commit)) return { kind: "merged", commit };
  } catch (error) {
    return { kind: "unconfirmed", error };
  }
  if (!(await restore(restoreGit, checkout, before, changes))) throw options.notRestored(before, null);
  return { kind: "failed", error: null };
}

/**
 * Config keys that name a program git would run while it checks, merges or
 * resets a checkout: the fsmonitor hook, content filters, merge drivers and
 * signing programs, and each filter's `required` switch. Lowercase, as
 * `git config --get-regexp` prints keys.
 */
const PROGRAM_KEYS = /^(core\.fsmonitor|core\.sshcommand|core\.askpass|gpg\.(.+\.)?program|gpg\.ssh\.defaultkeycommand|filter\..+\.(clean|smudge|process|required)|merge\..+\.driver)$/;

/** The oldest git that reads `GIT_CONFIG_COUNT`, which {@link programsOff} hands its overrides through. */
const GIT_CONFIG_ENV_SINCE = [2, 31] as const;

/**
 * Refuse, with `refuse`'s error, on a git too old to take
 * {@link programsOff}'s overrides.
 *
 * @param refuse The error for the caller's operation, told the version needed and the one this host has.
 */
export async function requireGit(git: Git, cwd: string, refuse: (needed: string, have: string) => Error): Promise<void> {
  const version = await git(cwd, ["version"]).catch(() => "");
  const [major, minor] = (/(\d+)\.(\d+)/.exec(version) ?? []).slice(1).map(Number);
  const [needMajor, needMinor] = GIT_CONFIG_ENV_SINCE;
  if (major === undefined || minor === undefined || major < needMajor || (major === needMajor && minor < needMinor)) {
    throw refuse(`${needMajor}.${needMinor}`, version || "a git that didn't say its version");
  }
}

/**
 * Overrides, as `GIT_CONFIG_COUNT`/`GIT_CONFIG_KEY_n`/`GIT_CONFIG_VALUE_n`, that
 * keep a checkout's own config from running a program. That config (`local`,
 * `worktree`) is shared with every run's worktree, so a run can write it; the
 * person's `global` and `system` config, and the host's own (`command`), can't
 * be. Each key that names a program and is set in the checkout's own config is
 * put back to its last trusted value, or else switched off: an empty filter
 * leaves content as it is, an empty merge driver can't run and so stops on the
 * conflict, an empty signing program fails the merge, an empty `required` is
 * false. The fsmonitor is off
 * always, as it is for every read the host makes. Appended after any
 * `GIT_CONFIG_COUNT` entries `inherited` already holds, so the host's own stay.
 *
 * @param options.blankTrusted Switch every key off whatever scope set it: for
 *   a commit of a run's content, whose `.gitattributes` picks the filter, so
 *   even the host's own (Git LFS among them) would run on it, as the host. Only
 *   for a git call that signs, merges and fetches nothing.
 */
export async function programsOff(git: Git, cwd: string, inherited: Record<string, string | undefined>, options: { blankTrusted?: boolean } = {}): Promise<Record<string, string>> {
  // `-z --show-scope`: `<scope>\0<key>\n<value>\0` per entry.
  const fields = (await git(cwd, ["config", "-z", "--show-scope", "--includes", "--get-regexp", PROGRAM_KEYS.source]).catch(() => "")).split("\0");
  const trusted = new Map<string, string>();
  const untrusted = new Set<string>();
  for (let i = 0; i + 1 < fields.length; i += 2) {
    const scope = fields[i]!;
    const entry = fields[i + 1]!;
    const newline = entry.indexOf("\n");
    const key = newline < 0 ? entry : entry.slice(0, newline);
    const value = newline < 0 ? "true" : entry.slice(newline + 1);
    if (!options.blankTrusted && (scope === "global" || scope === "system" || scope === "command")) trusted.set(key, value);
    else untrusted.add(key);
  }
  const overrides: Array<[string, string]> = [["core.fsmonitor", "false"]];
  for (const key of untrusted) {
    if (key === "core.fsmonitor") continue;
    overrides.push([key, trusted.get(key) ?? (key === "core.sshcommand" ? "ssh" : "")]);
  }
  // Only the overrides, numbered after the inherited count (a negative or unreadable one counts as none).
  const already = Number.parseInt(inherited.GIT_CONFIG_COUNT ?? "0", 10);
  return appendGitConfigEnv({ GIT_CONFIG_COUNT: String(already > 0 ? already : 0) }, overrides);
}

/**
 * Put `checkout` back at `before` after a merge it started: abort
 * the merge it left, reset what it staged or committed, then check. `true`
 * only when there is no merge in progress, HEAD is `before` and nothing is
 * staged beyond `changes`, the tracked changes `git status --porcelain` showed
 * before the merge (none, for a landing). `reset --merge` refuses rather than
 * lose a change the merge didn't make.
 */
async function restore(git: Git, checkout: string, before: string, changes: string): Promise<boolean> {
  const mergeHead = async () => existsSync(await git(checkout, ["rev-parse", "--path-format=absolute", "--git-path", "MERGE_HEAD"]));
  try {
    if (await mergeHead()) await git(checkout, ["merge", "--abort"]).catch(() => undefined);
    if ((await git(checkout, ["rev-parse", "HEAD"])) !== before || (await git(checkout, ["status", "--porcelain", "--untracked-files=no"])) !== changes) {
      await git(checkout, ["reset", "--quiet", "--merge", before]);
    }
    return (
      !(await mergeHead()) &&
      (await git(checkout, ["rev-parse", "HEAD"])) === before &&
      (await git(checkout, ["status", "--porcelain", "--untracked-files=no"])) === changes
    );
  } catch {
    return false;
  }
}

/** A merge that failed and whose checkout couldn't be put back: says so, and where it was. */
function notRestored(checkout: string, base: string, from: string, before: string, error: unknown): WorkspaceRefusedError {
  return new WorkspaceRefusedError(
    "merge-failed",
    `Merging "${from}" into "${base}" in ${checkout} ` +
      (error === null ? "didn't commit it" : `failed: ${firstLine(error) ?? "git gave no reason"}`) +
      `, and putting that checkout back at ${before.slice(0, 12)} failed too. ` +
      `Check it for a merge in progress or staged changes (git merge --abort, or git reset --merge ${before.slice(0, 12)}) before trying again. ` +
      `The run's commits are still on "${from}".`,
  );
}

/**
 * The remote a push goes to, and the branch a pull request asks to merge
 * into there: the base branch's pinned upstream, else the pinned `origin`
 * (or the one pinned remote) and the base's own name.
 */
function pushRemote(pins: KeptFetchPins | undefined, resolved: Base): PushRemote | undefined {
  if (resolved.remote !== undefined) {
    const url = pins?.remotes.get(resolved.remote.remoteName);
    return url === undefined ? undefined : { remoteName: resolved.remote.remoteName, url, base: resolved.remote.branch };
  }
  const base = resolved.local!;
  const upstream = pins?.upstreams.get(`refs/heads/${base}`);
  if (upstream !== undefined) {
    const url = pins!.remotes.get(upstream.remoteName);
    if (url !== undefined) return { remoteName: upstream.remoteName, url, base: upstream.remoteRef.replace(/^refs\/heads\//, "") };
  }
  const remoteName = singleRemote(pins);
  if (remoteName === undefined) return undefined;
  return { remoteName, url: pins!.remotes.get(remoteName)!, base };
}

/** `gh`'s `--repo` for a GitHub URL (`host/owner/name`), or `undefined` when it isn't one. */
export function repoOf(url: string): string | undefined {
  const scp = /^(?:[^@/]+@)?([^:/]+):([^/]+)\/([^/]+?)(?:\.git)?\/?$/.exec(url);
  if (scp !== null && !/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) return `${scp[1]}/${scp[2]}/${scp[3]}`;
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "file:") return undefined;
    const [owner, name] = parsed.pathname.replace(/^\/+/, "").replace(/\.git\/?$/, "").split("/");
    return owner && name ? `${parsed.hostname}/${owner}/${name}` : undefined;
  } catch {
    return undefined;
  }
}

/** Push the run's branch to the pinned remote, then open its pull request, or find the one already open. */
async function openPullRequest(
  git: Git,
  host: LandHost,
  target: LandTarget,
  movedFrom: string | undefined,
  place: { base: Base; remote: PushRemote | undefined; repo: string | undefined },
  request: Extract<LandRequest, { kind: "pull-request" }>,
  left: () => number,
  catchUp?: CatchUp,
): Promise<Landed> {
  const { base, remote, repo } = place;
  if (remote === undefined) {
    throw new WorkspaceRefusedError(
      "no-push-remote",
      `${host.repo} had no single remote to push to when the host started (an "origin", or "${base.named}"'s upstream), ` +
        `so the run's branch "${target.branch}" was not pushed. Its commits are still there.`,
    );
  }
  // gh is always told the repository, from the pinned URL: it never falls back to the live remotes.
  if (repo === undefined) {
    throw new WorkspaceRefusedError(
      "no-pull-request-repo",
      `${redactRemote(remote.url)} names no GitHub repository, so no pull request can be opened there, ` +
        `and the run's branch "${target.branch}" was not pushed. Its commits are still there.`,
    );
  }
  const live = await git(host.repo, ["remote", "get-url", remote.remoteName]).catch(() => undefined);
  if (live !== undefined && withoutCredential(live) !== remote.url) {
    throw new WorkspaceRefusedError(
      "remote-repointed",
      `Remote "${remote.remoteName}" now points at "${redactRemote(live)}", not "${redactRemote(remote.url)}" as pinned, ` +
        `so the run's branch was not pushed with your credentials.` +
        (host.pins === undefined ? "" : ` To pin the repository's current config, delete ${host.pins.file} and restart the host.`),
    );
  }
  const judged = checkRemoteShape(remote.url);
  if ("reason" in judged) throw new WorkspaceRefusedError("push-failed", `The run's branch was not pushed: ${judged.message}`);

  if (target.pullRequest != null) {
    const pushing = () => pushToStarted(git, host, target, target.pullRequest!, remote, judged, repo, request.gh ?? "gh", left);
    return catchUp === undefined ? await pushing() : await movedUpFor(git, target, catchUp, pushing);
  }

  // Before anything is pushed, so a base gone with no default to fall back on pushes nothing.
  const objects = join(await git(host.repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), "objects");
  const cutAt = target.baseCommit == null ? undefined : { commit: target.baseCommit, objects };
  const into = await baseOnRemote(host, remote, judged, left, cutAt);

  // FIX-3578. Work already on that base has nothing to open a pull request with: a follow-up that adds no commits
  // after its branch merged still holds the merged ones past its cut, which `refuseEmpty` counts. A branch the
  // checkout moved to may be someone else's, so its being merged says nothing of this run.
  const landing = target.checkedCommit ?? catchUp?.tip ?? (await commitAt(git, target.cwd, `refs/heads/${target.branch}`));
  if (movedFrom === undefined && landing !== undefined && (await remoteBranchHolds(host, judged, into.base, { commit: landing, objects }, left)) === true) {
    return { kind: "in-base", base: into.base, commit: landing };
  }

  const gh = request.gh ?? "gh";
  // gh runs in an empty directory of its own, never in a checkout whose config the run can write
  // (`url.*.insteadOf`, `pushurl`, a credential helper), and git above it is never looked for.
  // It is always told the head branch, so it never pushes: the push below is the only one.
  const ghDir = scratchDir();
  const ghEnv = { GH_PROMPT_DISABLED: "1", GIT_CEILING_DIRECTORIES: dirname(ghDir), ...ghTokenOf(host, repo) };
  const where = ["--repo", repo];
  try {
    const ghCall = { gh, ghDir, ghEnv, where, pass: host.remotePass ?? HOST_REMOTE_PASS, repo };
    if (catchUp !== undefined) {
      const opened = await runOpenedPullRequest(git, ghCall, target, catchUp, into.base, left());
      if (opened !== undefined) {
        const ref = pullRequestRefFromUrl(opened)!;
        return {
          kind: "pull-request", url: opened, number: ref.number, branch: catchUp.head!, base: into.base,
          remote: redactRemote(remote.url), ...(into.gone !== undefined ? { baseGone: into.gone } : {}), existing: true,
        };
      }
    }
    // A moved branch with none of the run's pull requests open from it may be someone else's: its push may only create it.
    const ownPullRequestOpen = movedFrom !== undefined && (await refuseForeign(ghCall, target, movedFrom, left()));
    const onlyNew = movedFrom !== undefined && !ownPullRequestOpen ? movedFrom : undefined;
    // An `onlyExisting` landing pushes nothing unless an open pull request is found: it ends `pull-request-gone`.
    if (onlyNew !== undefined && request.onlyExisting !== true) await refuseExistingBranch(host, target, onlyNew, judged, remote.url, left);
    const pushing = () => pushAndOpen(git, host, target, { ...remote, base: into.base }, into.gone, judged, request, left, ghCall, onlyNew);
    return catchUp === undefined ? await pushing() : await movedUpFor(git, target, catchUp, pushing);
  } finally {
    try {
      rmSync(ghDir, { recursive: true, force: true });
    } catch {}
  }
}

/** Pull request `number`, when it is still open from `branch`; throws when GitHub can't be asked. */
async function startedOn(gh: GhCall, branch: string, number: number, timeoutMs: number): Promise<{ url: string; base?: string; head?: string } | undefined> {
  const found = (await openPullRequestsFrom(gh, branch, timeoutMs)).open.find((pr) => pullRequestRefFromUrl(pr.url)?.number === number);
  if (found === undefined) return undefined;
  const head = typeof found.headRefOid === "string" && /^[0-9a-f]{40}$/.test(found.headRefOid) ? found.headRefOid : undefined;
  return { url: found.url, ...(typeof found.baseRefName === "string" ? { base: found.baseRefName } : {}), ...(head === undefined ? {} : { head }) };
}

/** Push the run's commits to the pull request it was started on (`LandTarget.pullRequest`), only while it is open. */
async function pushToStarted(
  git: Git,
  host: LandHost,
  target: LandTarget,
  number: number,
  remote: PushRemote,
  judged: AllowedRemote,
  repo: string,
  gh: string,
  left: () => number,
): Promise<Landed> {
  const ghDir = scratchDir();
  try {
    const ghEnv = { GH_PROMPT_DISABLED: "1", GIT_CEILING_DIRECTORIES: dirname(ghDir), ...ghTokenOf(host, repo) };
    let on: { url: string; base?: string } | undefined;
    try {
      on = await startedOn({ gh, ghDir, ghEnv, where: ["--repo", repo], pass: host.remotePass ?? HOST_REMOTE_PASS }, remote.base, number, left());
    } catch (error) {
      throw new WorkspaceRefusedError(
        "pull-request-failed",
        `GitHub couldn't be asked whether pull request #${number} is still open, so nothing was pushed: ${firstLine(error) ?? "gh gave no reason"}.`,
      );
    }
    if (on === undefined) {
      throw new WorkspaceRefusedError(
        "pull-request-gone",
        `Pull request #${number} is no longer open from "${remote.base}", so nothing was pushed and none was opened. The run's commits are still on "${target.branch}".`,
      );
    }
    await push(git, host, target, remote, judged, repo, left, undefined, remote.base);
    return { kind: "pull-request", url: on.url, number, branch: remote.base, base: on.base ?? remote.base, remote: redactRemote(remote.url), existing: true };
  } finally {
    try {
      rmSync(ghDir, { recursive: true, force: true });
    } catch {}
  }
}

/** How many open pull requests from one branch name are read: forks and other bases are passed over. */
const OPEN_PULL_REQUESTS_READ = 20;

/**
 * The open pull request from `branch` in the repository itself into `base`,
 * or `undefined`; throws when GitHub can't be asked. `--head` matches the
 * branch's name in any fork, and a branch can be open into several bases, so
 * a pull request from a fork (`isCrossRepository`) is never this run's, and
 * one into another base is only when it is among `own` (`LandTarget.ownPullRequests`):
 * the run's pull request stacked on another's branch (see {@link stackedOn}),
 * which wins over one into `base` ({@link pickOpen}). A field gh doesn't
 * give is not held against it.
 */
async function openPullRequestOf(
  gh: GhCall,
  branch: string,
  base: string,
  timeoutMs: number,
  own?: readonly string[] | null,
): Promise<OpenPullRequest | undefined> {
  return pickOpen((await openPullRequestsFrom(gh, branch, timeoutMs)).open, base, own);
}

/** An open pull request as {@link openPullRequestOf} answers it: its link, its base and its head commit, as far as gh gave them. */
type OpenPullRequest = { url: string; base?: string; head?: string };

/**
 * Of the pull requests open from one branch, the run's: one of `own` first
 * (a stacked one is into another branch, and wins over any into `base`), else
 * one into `base`, else, with `anyBase`, any: just before opening one, a pull
 * request already open from the run's branch is never doubled. `undefined`
 * when none is.
 */
function pickOpen(
  open: ReadonlyArray<{ url: string; baseRefName?: unknown; headRefOid?: unknown }>,
  base: string,
  own?: readonly string[] | null,
  options: { readonly anyBase?: boolean } = {},
): OpenPullRequest | undefined {
  const ours =
    open.find((pr) => {
      const ref = pullRequestRefFromUrl(pr.url);
      return ref !== null && (own ?? []).includes(pullRequestKey(ref));
    }) ??
    open.find((pr) => typeof pr.baseRefName !== "string" || pr.baseRefName === base) ??
    (options.anyBase === true ? open[0] : undefined);
  if (ours === undefined) return undefined;
  // Only a full commit id is compared: anything else is no head at all.
  const head = typeof ours.headRefOid === "string" && /^[0-9a-f]{40}$/.test(ours.headRefOid) ? ours.headRefOid : undefined;
  return { url: ours.url, ...(typeof ours.baseRefName === "string" ? { base: ours.baseRefName } : {}), ...(head === undefined ? {} : { head }) };
}

/** How many open pull requests are read to find the one a run's branch builds on. */
const STACK_CANDIDATES_READ = 200;

/** What {@link stackedOn} found: the pull request a run's work builds on, none, or why it couldn't tell. */
type Stack = { readonly on: { number: number; url: string; branch: string } } | { readonly none: true } | { readonly unknown: string };

/**
 * The open pull request a run's branch builds on, when it builds on one: of
 * those open from the repository itself, into any base, the one whose head
 * the branch's tip holds and `baseCommit` (where the run was cut) lacks, the
 * nearest when several are. A head that moved on since the run took it
 * counts too, when the branch's remote-tracking ref (`refs/remotes/<remote>/<branch>`,
 * what the run fetched) is still such a commit: the run built on an earlier
 * tip of that branch. Commits merely shared with a pull request's branch
 * don't: a sibling cut from the same branch shares them too.
 *
 * The run's pull request then goes into that one's branch, so its diff holds
 * only the run's own work and it merges after it. `none` when none is, or two
 * are unrelated: the pull request goes into its base. `unknown` when GitHub
 * or git couldn't be asked: it goes into its base, and the caller says so.
 */
async function stackedOn(
  git: Git,
  cwd: string,
  gh: GhCall,
  place: { readonly branch: string; readonly tip: string; readonly baseCommit: string; readonly remoteName: string },
  timeoutMs: number,
): Promise<Stack> {
  let listed: unknown;
  let ahead: Set<string>;
  try {
    const { stdout } = await run(
      gh.gh,
      [
        "pr", "list", ...gh.where, "--state", "open",
        "--json", "number,url,headRefName,headRefOid,isCrossRepository", "--limit", String(STACK_CANDIDATES_READ),
      ],
      { cwd: gh.ghDir, timeoutMs, env: gh.ghEnv, pass: gh.pass, gitCredentials: true },
    );
    listed = JSON.parse(stdout || "[]");
    // Every commit the tip holds that the cut doesn't, read once: each candidate is a lookup in it.
    ahead = new Set((await git(cwd, ["rev-list", place.tip, `^${place.baseCommit}`])).split("\n").filter(Boolean));
  } catch (error) {
    return { unknown: firstLine(error) ?? "gh gave no reason" };
  }
  const built: Array<{ number: number; url: string; branch: string; at: string }> = [];
  for (const pr of (Array.isArray(listed) ? listed : []) as Array<Record<string, unknown>>) {
    const { number, url, headRefName: branch, headRefOid: head } = pr;
    if (typeof number !== "number" || typeof url !== "string" || typeof branch !== "string" || typeof head !== "string") continue;
    if (pr.isCrossRepository === true || branch === place.branch) continue;
    if (ahead.has(head)) {
      built.push({ number, url, branch, at: head });
      continue;
    }
    // The head moved on since the run fetched the branch: the tip it fetched is what it built on.
    const fetched = await commitAt(git, cwd, `refs/remotes/${place.remoteName}/${branch}`);
    if (fetched !== undefined && ahead.has(fetched)) built.push({ number, url, branch, at: fetched });
  }
  // The nearest: the one every other is under. Two side by side name no one base.
  const nearest = [];
  for (const pr of built) {
    let under = true;
    for (const other of built) {
      if (other !== pr && !(await isAncestor(git, cwd, other.at, pr.at).catch(() => false))) {
        under = false;
        break;
      }
    }
    if (under) nearest.push(pr);
  }
  const top = nearest[0];
  return top === undefined ? { none: true } : { on: { number: top.number, url: top.url, branch: top.branch } };
}

/** How `gh` is run: its binary, its own empty directory and environment, its `--repo`, and the names it may see. */
type GhCall = { gh: string; ghDir: string; ghEnv: Record<string, string>; where: string[]; pass: readonly string[] };

/**
 * The pull requests open from `branch` in the repository itself, into any
 * base; throws when GitHub can't be asked. One from a fork's branch of the
 * same name (`isCrossRepository`) is left out: a push here doesn't reach it.
 * `full` when gh listed as many as it was asked for, forks included, so one
 * past them may be missing.
 */
async function openPullRequestsFrom(
  gh: GhCall,
  branch: string,
  timeoutMs: number,
): Promise<{ open: Array<{ url: string; baseRefName?: unknown; headRefOid?: unknown }>; full: boolean }> {
  const { stdout } = await run(
    gh.gh,
    [
      "pr", "list", ...gh.where, "--head", branch, "--state", "open",
      "--json", "number,url,baseRefName,isCrossRepository,headRefOid", "--limit", String(OPEN_PULL_REQUESTS_READ),
    ],
    { cwd: gh.ghDir, timeoutMs, env: gh.ghEnv, pass: gh.pass, gitCredentials: true },
  );
  const parsed = JSON.parse(stdout || "[]") as unknown;
  const listed = (Array.isArray(parsed) ? parsed : []) as Array<{ url?: unknown; baseRefName?: unknown; isCrossRepository?: unknown; headRefOid?: unknown }>;
  return {
    open: listed.filter(
      (pr): pr is { url: string; baseRefName?: unknown; headRefOid?: unknown } => typeof pr?.url === "string" && pr.isCrossRepository !== true,
    ),
    full: listed.length >= OPEN_PULL_REQUESTS_READ,
  };
}

/**
 * The branch's tip (`rev`: the branch, or the commit a landing would move it
 * up to) against a pull request's `head` commit, read from git's own
 * objects; `undefined` when the branch can't be read, or git can't tell. A
 * head this repository doesn't have is commits the tip lacks, so it is `diverged`.
 */
async function tipAgainst(git: Git, cwd: string, rev: string, head: string): Promise<PullRequestTip | undefined> {
  const tip = await commitAt(git, cwd, rev);
  if (tip === undefined) return undefined;
  if (tip === head) return "pushed";
  const known = await git(cwd, ["cat-file", "-e", `${head}^{commit}`]).then(() => true, () => false);
  if (!known) return "diverged";
  try {
    if (await isAncestor(git, cwd, tip, head)) return "pushed";
    return (await isAncestor(git, cwd, head, tip)) ? "ahead" : "diverged";
  } catch {
    return undefined;
  }
}

// FIX-2973.
/**
 * Refuse a landing from the branch the checkout is on, the run's own being
 * gone, when a pull request open from it isn't one of the run's
 * (`LandTarget.ownPullRequests`): a push there would add the run's work to
 * it, whatever base it asks for. Not knowing is refused too, before anything
 * is pushed.
 *
 * Returns whether one of the run's own pull requests is open from it (every
 * one listed is in `ownPullRequests`, and there is at least one): the run
 * pushed the branch, so it is the run's.
 */
async function refuseForeign(gh: GhCall, target: LandTarget, movedFrom: string, timeoutMs: number): Promise<boolean> {
  let listed: { open: Array<{ url: string }>; full: boolean };
  try {
    listed = await openPullRequestsFrom(gh, target.branch, timeoutMs);
  } catch (error) {
    throw new WorkspaceRefusedError(
      "pull-request-failed",
      `The run's branch "${movedFrom}" no longer exists, and GitHub couldn't be asked whose pull requests are open from "${target.branch}", ` +
        `the branch its checkout is on, so nothing was pushed: ${firstLine(error) ?? "gh gave no reason"}.`,
    );
  }
  // A full page can hide one from the repository behind newer ones from forks of the same name: not knowing is refused.
  if (listed.full) {
    throw new WorkspaceRefusedError(
      "pull-request-failed",
      `The run's branch "${movedFrom}" no longer exists, and GitHub lists ${OPEN_PULL_REQUESTS_READ} or more pull requests open from "${target.branch}", ` +
        `the branch its checkout is on, so whose they all are can't be told and nothing was pushed. Put the run's commits on a branch of its own to land them.`,
    );
  }
  const own = new Set(target.ownPullRequests ?? []);
  const foreign = listed.open.find((pr) => {
    const ref = pullRequestRefFromUrl(pr.url);
    return ref === null || !own.has(pullRequestKey(ref));
  });
  if (foreign === undefined) return listed.open.length > 0;
  const ref = pullRequestRefFromUrl(foreign.url);
  throw new WorkspaceRefusedError(
    "foreign-pull-request",
    `The run's branch "${movedFrom}" no longer exists, and its checkout is on "${target.branch}", where pull request ` +
      `${ref === null ? foreign.url : `#${ref.number}`} is open and isn't one of this run's, so nothing was pushed to it. ` +
      `Its commits are still on "${target.branch}"; put them on a branch of the run's own to land them.`,
  );
}

// FIX-2992.
/**
 * Refuse a landing from the branch the checkout is on, the run's own being
 * gone and no pull request of the run's open from it, when the pinned remote
 * already has that branch: it may be someone's work in progress, and a push
 * would add the run's commits to it, or open a pull request of someone's
 * work the run never added to. Nothing records a branch the run pushed itself
 * as the run's, so that is refused too. Not knowing is refused, before
 * anything is pushed. The push then checks again (`onlyNew`): a look and a
 * push are separate calls, and need not reach the same repository.
 */
async function refuseExistingBranch(
  host: LandHost,
  target: LandTarget,
  movedFrom: string,
  judged: AllowedRemote,
  url: string,
  left: () => number,
): Promise<void> {
  let listed: string;
  try {
    listed = await refsOnPinned(host, judged, [`refs/heads/${target.branch}`], left);
  } catch (error) {
    throw new WorkspaceRefusedError(
      "foreign-branch",
      `The run's branch "${movedFrom}" no longer exists, and ${redactRemote(url)} couldn't be asked whether "${target.branch}", ` +
        `the branch its checkout is on, is already there, so nothing was pushed: ${firstLine(error) ?? "git gave no reason"}.`,
    );
  }
  if (!listed.split("\n").some((line) => line.endsWith(`\trefs/heads/${target.branch}`))) return;
  throw new WorkspaceRefusedError(
    "foreign-branch",
    `The run's branch "${movedFrom}" no longer exists, and "${target.branch}", the branch its checkout is on, already exists on ` +
      `${redactRemote(url)} with no pull request of this run's open from it. It may be someone else's work, so nothing was pushed to it. ` +
      `Its commits are still on "${target.branch}"; put them on a branch of the run's own to land them.`,
  );
}

async function pushAndOpen(
  git: Git,
  host: LandHost,
  target: LandTarget,
  remote: { remoteName: string; url: string; base: string },
  baseGone: string | undefined,
  judged: AllowedRemote,
  request: Extract<LandRequest, { kind: "pull-request" }>,
  left: () => number,
  gh: GhCall & { repo: string },
  onlyNew?: string,
): Promise<Landed> {
  const landedAt = (url: string, existing = false, base = remote.base): Landed => {
    const ref = pullRequestRefFromUrl(url)!;
    return {
      kind: "pull-request",
      url,
      number: ref.number,
      branch: target.branch,
      base,
      remote: redactRemote(remote.url),
      ...(baseGone !== undefined ? { baseGone } : {}),
      ...(existing ? { existing: true } : {}),
    };
  };
  const failed = (step: string, error: unknown) =>
    new WorkspaceRefusedError(
      "pull-request-failed",
      `"${target.branch}" was pushed to ${redactRemote(remote.url)}, but ${step} failed: ${firstLine(error) ?? "gh gave no reason"}.`,
    );
  // **The work may already be in a pull request**: an earlier try that opened
  // it, or the run itself pushing its branch and opening one. That one is the
  // landing, and no second one is opened. The branch is still pushed, so a
  // commit made since reaches it. A refused push is let go only when the
  // remote's branch already holds the checkout's tip; otherwise the pull
  // request lacks the work, and the refusal stands. A failed ask is no
  // answer: the push and the list after it go on as before.
  // A landing that may only go onto that pull request (`onlyExisting`) stops
  // here when it is gone, or can't be found: it pushes nothing and opens none.
  // Listed once here and read again below, unless this ask fails.
  let listed: Awaited<ReturnType<typeof openPullRequestsFrom>>["open"] | undefined;
  let already: OpenPullRequest | undefined;
  try {
    listed = (await openPullRequestsFrom(gh, target.branch, left())).open;
    already = pickOpen(listed, remote.base, target.ownPullRequests);
  } catch (error) {
    if (request.onlyExisting === true) {
      throw new WorkspaceRefusedError(
        "pull-request-failed",
        `GitHub couldn't be asked for the pull request open from "${target.branch}", so nothing was pushed: ${firstLine(error) ?? "gh gave no reason"}.`,
      );
    }
  }
  if (already !== undefined && pullRequestRefFromUrl(already.url) !== null) {
    try {
      await push(git, host, target, remote, judged, gh.repo, left);
    } catch (error) {
      if (!(await remoteHolds(git, host, target, judged, left))) throw error;
    }
    return landedAt(already.url, true, already.base ?? remote.base);
  }
  if (request.onlyExisting === true) {
    throw new WorkspaceRefusedError(
      "pull-request-gone",
      `No pull request is open from "${target.branch}" into ${remote.base} any more, so nothing was pushed and none was opened. Its commits are still there.`,
    );
  }
  await push(git, host, target, remote, judged, gh.repo, left, onlyNew);

  // `owner:branch` on GitHub's side.
  const head = `${gh.repo.split("/")[1]}:${target.branch}`;
  // Work built on another open pull request's branch is stacked on it: into that branch, not the base.
  const stack: Stack =
    target.baseCommit == null
      ? { none: true }
      : await stackedOn(
          git,
          target.cwd,
          gh,
          { branch: target.branch, tip: target.checkedCommit ?? `refs/heads/${target.branch}`, baseCommit: target.baseCommit, remoteName: remote.remoteName },
          left(),
        );
  const into = "on" in stack ? stack.on.branch : remote.base;
  // A try after one that pushed and opened it, but failed to record it: the open one, not a second,
  // into whatever base it went (the one it stacked on may have closed since).
  let open: typeof listed;
  try {
    open = listed ?? (await openPullRequestsFrom(gh, target.branch, left())).open;
  } catch (error) {
    throw failed("asking GitHub for its open pull request", error);
  }
  let found = pickOpen(open, into, target.ownPullRequests, { anyBase: true });
  let url = found?.url;
  let createFailure: unknown;
  if (url === undefined) {
    const body =
      "on" in stack
        ? `${request.body}\n\nStacked on #${stack.on.number} (${stack.on.branch}): merge it after #${stack.on.number}.`
        : "unknown" in stack
          ? `${request.body}\n\nWhether this builds on another open pull request couldn't be told (${stack.unknown}), so it asks to merge into ${into}. Check its base.`
          : request.body;
    try {
      const { stdout } = await run(
        gh.gh,
        ["pr", "create", ...gh.where, "--head", head, "--base", into, "--title", request.title, "--body", body],
        { cwd: gh.ghDir, timeoutMs: left(), env: gh.ghEnv, pass: gh.pass, gitCredentials: true },
      );
      url = stdout.trim().split("\n").reverse().find((line) => pullRequestRefFromUrl(line.trim()) !== null)?.trim();
    } catch (error) {
      createFailure = error;
    }
    // `gh pr create` can open the pull request and still fail or print no link (a reviewer or label it couldn't
    // add, a dropped connection). The branch was just pushed, so the one open from it is the landing: reported
    // failed, nothing would record or follow it, and its reviews and failing checks would reach no task.
    // Into whatever base it asked for: a stacked one is into another pull request's branch.
    if (url === undefined || pullRequestRefFromUrl(url) === null) {
      found = await openPullRequestsFrom(gh, target.branch, left()).then(
        (listed) => pickOpen(listed.open, into, target.ownPullRequests, { anyBase: true }),
        () => undefined,
      );
      url = found?.url;
    }
  }
  if (url === undefined || pullRequestRefFromUrl(url) === null) {
    throw failed("opening its pull request", createFailure ?? new Error("gh printed no pull request link"));
  }
  return landedAt(url, false, found?.base ?? into);
}

/** Push the branch's tip to the pinned remote, never forced. */
/** The `-c` settings every remote call runs under: no hooks, no askpass, only the judged protocol, the host's pinned credentials. */
function remoteConfig(host: LandHost, judged: AllowedRemote): string[] {
  return remoteCallConfig(judged.scheme, host.pins?.credentialHelpers ?? []);
}

/**
 * Whether the remote's `target.branch` already holds the checkout's tip: its
 * tip is that commit, or one the checkout knows that descends from it. Any
 * failure to tell answers no.
 */
async function remoteHolds(git: Git, host: LandHost, target: LandTarget, judged: AllowedRemote, left: () => number): Promise<boolean> {
  try {
    const local = await git(target.cwd, ["rev-parse", "--verify", `refs/heads/${target.branch}^{commit}`]);
    const remoteTip = (await refsOnPinned(host, judged, [`refs/heads/${target.branch}`], left)).trim().split(/\s+/)[0];
    if (!remoteTip) return false;
    if (remoteTip === local) return true;
    await git(target.cwd, ["merge-base", "--is-ancestor", local, remoteTip]);
    return true;
  } catch {
    return false;
  }
}

/** {@link lsRemote} of `refs` on the pinned remote, with the host's pinned helpers and names, inside the landing's time. */
async function refsOnPinned(host: LandHost, judged: AllowedRemote, refs: string[], left: () => number): Promise<string> {
  return await lsRemote(judged, refs, { credentialHelpers: host.pins?.credentialHelpers ?? [], pass: host.remotePass, left });
}

// FIX-2858.
/**
 * The branch a pull request asks to merge into: the run's base while the
 * remote has it; else, when it is gone (its pull request merged and the
 * branch was deleted), the remote's default branch, with the gone one as
 * `gone`. When the remote can't be asked, the base as named: GitHub says if
 * it is gone.
 *
 * With `cutAt` (the commit the run was cut at, and the person's object
 * store), the default branch is taken only when it holds that commit. A base
 * merged by squash or rebase left its commits off the default branch, so the
 * run's branch would carry them all again into the pull request.
 *
 * @throws WorkspaceRefusedError `base-gone` when the base is gone and the remote names no default branch,
 *   or one that doesn't hold the commit the run was cut at.
 */
async function baseOnRemote(
  host: LandHost,
  remote: PushRemote,
  judged: AllowedRemote,
  left: () => number,
  cutAt?: { readonly commit: string; readonly objects: string },
): Promise<{ base: string; gone?: string }> {
  let listed: string;
  try {
    listed = await refsOnPinned(host, judged, ["HEAD", `refs/heads/${remote.base}`], left);
  } catch {
    return { base: remote.base };
  }
  const lines = listed.split("\n");
  if (lines.some((line) => line.endsWith(`\trefs/heads/${remote.base}`))) return { base: remote.base };
  const fallback = lines.map((line) => /^ref: refs\/heads\/(.+)\tHEAD$/.exec(line)?.[1]).find((name) => name !== undefined);
  if (fallback === undefined) {
    throw new WorkspaceRefusedError(
      "base-gone",
      `The branch this work was started from, "${remote.base}", is no longer on ${redactRemote(remote.url)} ` +
        `(its pull request was probably merged and the branch deleted), and the remote names no default branch to open the pull request into instead. ` +
        `Nothing was pushed, and the run's commits are still on its branch: merge locally instead.`,
    );
  }
  if (cutAt !== undefined && (await remoteBranchHolds(host, judged, fallback, cutAt, left)) === false) {
    throw new WorkspaceRefusedError(
      "base-gone",
      `The branch this work was started from, "${remote.base}", is no longer on ${redactRemote(remote.url)}, ` +
        `and its commits aren't on "${fallback}" as they were (it was probably squashed or rebased when it merged). ` +
        `A pull request into "${fallback}" would carry all of "${remote.base}"'s changes again, so none was opened and nothing was pushed. ` +
        `The run's commits are still on its branch: ask for changes to move them onto "${fallback}", or merge locally.`,
    );
  }
  return { base: fallback, gone: remote.base };
}

/**
 * Whether the remote's `branch` holds `cutAt.commit`: `undefined` when it
 * can't be told. Fetched into an empty repository of its own over the
 * person's objects, as `push` pushes from, with the commit as its one ref, so
 * only what the person lacks is sent. The objects it adds are a fetch's, and
 * no ref of the person's moves.
 */
async function remoteBranchHolds(
  host: LandHost,
  judged: AllowedRemote,
  branch: string,
  cutAt: { readonly commit: string; readonly objects: string },
  left: () => number,
): Promise<boolean | undefined> {
  let scratch: string | undefined;
  try {
    scratch = scratchDir();
    const env = { ...host.env, GIT_DIR: scratch, GIT_OBJECT_DIRECTORY: cutAt.objects, GIT_ALLOW_PROTOCOL: judged.scheme, GIT_SSH_COMMAND: "ssh" };
    await hostGit(["init", "--quiet", "--bare", scratch], { cwd: scratch, timeoutMs: left(), env: host.env });
    await hostGit(["update-ref", "refs/cut", cutAt.commit], { cwd: scratch, timeoutMs: left(), env });
    await run(
      "git",
      [...remoteConfig(host, judged), "fetch", "--quiet", "--no-tags", "--no-write-fetch-head", "--", judged.url, `+refs/heads/${branch}:refs/default`],
      { cwd: scratch, timeoutMs: left(), env, pass: host.remotePass ?? HOST_REMOTE_PASS, gitCredentials: true },
    );
    return await hostGit(["merge-base", "--is-ancestor", cutAt.commit, "refs/default"], { cwd: scratch, timeoutMs: left(), env }).then(
      () => true,
      (error: { code?: unknown }) => (error.code === 1 ? false : undefined),
    );
  } catch {
    return undefined;
  } finally {
    try {
      if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
    } catch {}
  }
}

/**
 * Where a push goes and with what credential. With `host.pullRequestsAs`, to
 * the pull request's repository (`repo`) over https, the account's token
 * github's only credential: an ssh remote would use the person's key.
 * Otherwise to the pinned remote, with the person's own helpers.
 */
function pushedAs(host: LandHost, judged: AllowedRemote, repo: string): { url: string; scheme: string; config: string[]; env: Record<string, string> } {
  if (host.pullRequestsAs === undefined) return { url: judged.url, scheme: judged.scheme, config: remoteConfig(host, judged), env: {} };
  // The host is never read from `repo`: the token only ever goes to github.com.
  const https = checkRemoteShape(`https://github.com/${agentGitHubRepo(repo)}.git`);
  if ("reason" in https) throw new Error(https.message);
  return {
    url: https.url,
    scheme: https.scheme,
    config: remoteCallConfig(https.scheme, [["credential.https://github.com.helper", GH_TOKEN_CREDENTIAL_HELPER]]),
    env: { GH_TOKEN: host.pullRequestsAs.token },
  };
}

/**
 * `owner/name` of a github.com pull-request repository (`github.com/owner/name`).
 * @throws WorkspaceRefusedError `pull-request-host` for any other host: the
 *   agents' token is only ever sent to github.com.
 */
function agentGitHubRepo(repo: string): string {
  const match = /^github\.com\/([A-Za-z0-9._-]+\/[A-Za-z0-9._-]+)$/i.exec(repo);
  if (match === null) {
    throw new WorkspaceRefusedError(
      "pull-request-host",
      `The pull request's repository is "${repo}", not one on github.com, so it isn't opened with the agents' GitHub token, and nothing was pushed.`,
    );
  }
  return match[1]!;
}

/**
 * gh's token for a landing in `repo`: the account's with `host.pullRequestsAs`
 * (refused off github.com, before gh starts), else none set here (the host's own is passed).
 */
export function ghTokenOf(host: Pick<LandHost, "pullRequestsAs">, repo: string): Record<string, string> {
  if (host.pullRequestsAs === undefined) return {};
  agentGitHubRepo(repo);
  return { GH_TOKEN: host.pullRequestsAs.token };
}

// FIX-2992.
/**
 * Push the branch's tip to the pinned remote, never forced. With `onlyNew`
 * (the run's own branch, gone), the push may only create the branch: one
 * already on the remote is refused `foreign-branch`, checked by the push.
 */
async function push(
  git: Git,
  host: LandHost,
  target: LandTarget,
  remote: { remoteName: string; url: string; base: string },
  judged: AllowedRemote,
  repo: string,
  left: () => number,
  onlyNew?: string,
  onto: string = target.branch,
): Promise<void> {
  // The commit a check passed, when one did: the branch is never read again, so a commit made since doesn't go.
  const commit = target.checkedCommit ?? (await git(target.cwd, ["rev-parse", "--verify", `refs/heads/${target.branch}^{commit}`]));
  // Pushed from an empty repository of its own over the person's objects: the
  // repository's config, which the run can rewrite, is never read.
  let scratch: string | undefined;
  try {
    const to = pushedAs(host, judged, repo);
    scratch = scratchDir();
    const objects = join(await git(host.repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"]), "objects");
    const isolated = { ...host.env, GIT_DIR: scratch, GIT_OBJECT_DIRECTORY: objects };
    await hostGit(["init", "--quiet", "--bare", scratch], { cwd: scratch, timeoutMs: left(), env: host.env });
    await run(
      "git",
      [
        ...to.config,
        "push",
        "--receive-pack=git-receive-pack",
        "--quiet",
        "--no-verify",
        // The lease is checked by the push itself, on whatever repository it reaches: an existing branch is left as it is.
        ...(onlyNew === undefined ? [] : [`--force-with-lease=refs/heads/${target.branch}:`]),
        "--",
        to.url,
        `${commit}:refs/heads/${onto}`,
      ],
      { cwd: scratch, timeoutMs: left(), env: { ...isolated, GIT_ALLOW_PROTOCOL: to.scheme, GIT_SSH_COMMAND: "ssh", ...to.env }, pass: host.remotePass ?? HOST_REMOTE_PASS, gitCredentials: true },
    );
  } catch (error) {
    if (onlyNew !== undefined && /stale info/.test(String((error as { stderr?: unknown })?.stderr ?? ""))) {
      throw new WorkspaceRefusedError(
        "foreign-branch",
        `The run's branch "${onlyNew}" no longer exists, and "${target.branch}", the branch its checkout is on, already exists on ` +
          `${redactRemote(remote.url)} with no pull request of this run's open from it. It may be someone else's work, so nothing was pushed to it. ` +
          `Its commits are still on "${target.branch}"; put them on a branch of the run's own to land them.`,
      );
    }
    throw new WorkspaceRefusedError(
      "push-failed",
      `Pushing "${target.branch}" to ${redactRemote(remote.url)} failed: ${firstLine(error) ?? "git gave no reason"}. ` +
        `Its commits are still on the branch in ${target.cwd}.`,
    );
  } finally {
    try {
      if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
    } catch {}
  }
}
