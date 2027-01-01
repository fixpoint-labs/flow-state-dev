/**
 * A workspace host on the machine the flow runs on.
 *
 * A **workspace host** turns a run source's answer into a directory a worker
 * can edit, saves the work back, and lets the directory go. This one keeps
 * everything under one host directory:
 *
 * ```
 * <root>/.clones/<clone-key>.git    one bare clone per remote, shared by every run
 * <root>/.clones/<clone-key>.lock   held while a provision works on that clone
 * <root>/.clones/<clone-key>.fetched.json  when that clone was last fetched, and its default branch
 * <root>/<place…>/
 *     .lock        held while a provision works on this place
 *     .checkout.provisioning   present while `git worktree add` runs
 *     .checkout.setup          present while the operator's setup command is owed
 *     checkout/    a git worktree on the run's own branch (a repository run)
 *     project/     the kept files, beside the checkout and never inside it
 *     workspace/   the kept files as the working directory (a run with no repository)
 *
 * <root>/<place…>/                  a repository the operator named in
 *                                   `localRepositories`, with no kept files: the
 * <root>/<place…>.provisioning      place IS the checkout, with its marker and lock
 * <root>/<place…>.place.lock        beside it (and `<place…>.setup`, its setup
 *                                   marker), and the branch kept in that
 *                                   repository, never cloned
 * <root>/<place…>.holder            the run a new place's name is reserved for
 *                                   (`reserve`), written once, before the place exists
 * <root>/.temp/<place>/             an empty folder (a run with no files at all), its
 *                                   place's segments joined by "--"; the oldest go
 *                                   once there are more than {@link TEMP_FOLDERS_KEPT}
 * <root>/.fetch-pins/<key>.json     each such repository's remote URLs and branch
 *                                   upstreams, as a host start first saw them
 * <root>/.processes/                the processes the host runs in its worktrees,
 *                                   each one's record and log (`./processes`)
 * ```
 *
 * A repository the operator named, answered WITH kept files, is laid out like
 * a remote run's place: its worktree in `checkout/` and the files in
 * `project/` beside it, the branch still kept in that repository.
 *
 * Three rules shape it, and each is enforced here rather than trusted to the
 * caller:
 *
 * - **A remote is judged before git sees it** (`./remotes`). A refused remote
 *   starts no process at all, and every process that does start can reach
 *   only the transports the allowlist names. The one exception is a listed
 *   repository's own upstream, which listing it admits: judged for shape
 *   all the same, and fetched speaking only its own scheme.
 * - **Existing work is never discarded.** A checkout already on disk is handed
 *   back as it is — no fetch, no reset, no rebase — and one this host cannot
 *   explain is refused, not cleared. Only a NEW branch is cut from a freshly
 *   fetched remote, and in a repository the operator named, from the newer of
 *   its base and that base's freshly fetched upstream.
 * - **The kept files are the record, the directory is not.** `project/` and
 *   `workspace/` are hydrated from one key prefix of a collection and flushed
 *   back to it. A directory this process did not hydrate is rebuilt from the
 *   collection; one it did is handed back live, with its unsaved edits.
 *
 * Provisioning one place, or touching one clone, is held by a lock on disk
 * (`./lock`), so two hosts or two processes sharing a root wait for each
 * other rather than racing. The lock and marker names start with `.`, and a
 * place segment may not, so no place is ever named over them.
 *
 * **Held work is off unless the operator gives the host a held-work store**
 * (`heldWork`). With one, and a source that names a `heldPrefix` for a run cut
 * from a remote, `checkpoint` holds the run's commits and files in the store
 * and `provision` rebuilds a lost checkout from them (`./held-work`). Without
 * either, neither does anything, and the host is what it was:
 *
 * ```
 * <root>/.host-id                   this host's identity; hosts sharing a root share it
 * <root>/<place…>/held/             a held snapshot laid out for a person, after a mismatch
 * <root>/<place…>/checkout.stale-…  a checkout another host's record replaced, kept
 * ```
 */
import { randomUUID } from "node:crypto";
import { existsSync, linkSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import type { HarnessAccess } from "@flow-state-dev/core/harness";
import { HOST_REMOTE_PASS } from "./child-env";
import { GIT_TIMEOUT_MS, run } from "./exec";
import {
  asideName,
  assertHeldPrefix,
  type Git,
  HeldWorkMismatchError,
  type HeldWork,
  type HeldWorkStore,
  packFromBase,
  placeKeyPrefix,
  type RecordedHold,
  scratchDir,
  sha256,
  snapshotWorkingTree,
} from "./held-work";
import { createHostPlace } from "./host-place";
import { acquireLock, HOST_LOCK_BOUNDS, releaseLock, tryAcquireLock } from "./lock";
import { assertScope, createProjection, type Projection } from "./projection";
import { existingPullRequest, ghTokenOf, landRun, landWays, pullRequestRepository, repoOf, type ExistingPullRequest, type Landed, type LandRequest, type LandTarget } from "./land";
import { allowedProtocols, checkRemote, checkRemoteShape, redactRemote, withoutCredential, type AllowedRemote } from "./remotes";
import type { RepoRunSource, RunFiles, RunSource, RunSourceAnswer } from "./run-source";
import { effectiveCut, readRunCommits } from "./run-commits";
import {
  checkSourcePath,
  globPaths,
  looksBinary,
  matchCap,
  matchesCut,
  readBody,
  readKeptFiles,
  snippetOf,
  SOURCE_READ_FRESH_MS,
  type GrepDialect,
  type SourceReadAt,
  type SourceReadRequest,
  type SourceReadResult,
} from "./source-read";
import type { FlushReport, Place } from "./types";
import { gitHubLogin, readPullRequest } from "./branch-pull-requests";
import { pinnedDefaultBranch, singleRemote } from "./remote-default";
import { pinFetchSettings, readCredentialHelpers } from "./repository";
import { checkedOutBranch, worktreeLockPath } from "./occupancy";
import {
  attachToWorktree,
  markWorktreeProvisioning,
  markWorktreeReady,
  markWorktreeRemoved,
  recordWorktreeCheckout,
  worktreeKey,
  type CheckoutSnapshot,
  type WorktreeCollection,
  type WorktreeOwner,
  type WorktreeRecording,
} from "./worktrees";
import { WorkspaceRefusedError } from "./refused";
import { setUpCheckout, type PlaceSetup, type WorkspaceSetup } from "./setup";
import { hostProcesses, recordDeclaredProcesses, startHostProcess, stopHostProcesses, type HostProcess, type WorkspaceProcess } from "./processes";
import { hostGit, remoteCallConfig } from "./host-git";
import { firstLine, gitAnsweredNo, ignoredProblem, isAncestor, isStrictlyInside, provisionWorktree, queueBehind, remainingBudget, writeExcludeRule, type IgnoredDirectory, type MovedBack, type OffBranch } from "./worktree";

/** The directory names inside a place. People and agents read them. */
const CHECKOUT_DIR = "checkout";
const PROJECT_DIR = "project";
const WORKSPACE_DIR = "workspace";
/**
 * Where the shared clones live. Dot-prefixed, and a place segment may not
 * start with a dot, so no place can ever be named over it.
 */
const CLONES_DIR = ".clones";
/** Where runs with no files of their own get an empty folder. Dot-prefixed, so no place is named over it. */
const TEMP_DIR = ".temp";
/** How many of those folders are kept: what a run left may help a later one, until they pile up. */
const TEMP_FOLDERS_KEPT = 50;
/** One provisioned this recently is kept whatever their number: its run may be waiting for a person, who can be away for weeks, and holds no lock while it waits. */
const TEMP_FOLDER_IN_USE_MS = 30 * 24 * 60 * 60_000;
/** Beside each clone: when it was last fetched, for every host sharing the root. */
const FETCHED_SUFFIX = ".fetched.json";
/**
 * The most a read loads of one file. Past it, a read answers `too-large`
 * rather than buffering the file whole to return its first lines.
 */
const READ_LOAD_MAX_BYTES = 64 * 1024 * 1024;
/** The most output one read's git listing or search may produce. */
const READ_OUTPUT_MAX_BYTES = 256 * 1024 * 1024;
/** The lock file in a place's directory, and beside each clone. */
const LOCK_SUFFIX = ".lock";
/**
 * Present in a place's directory from just before `git worktree add` until it
 * returns, so a checkout a killed `add` left half-built is identified rather
 * than handed to a run.
 */
const PROVISIONING_MARKER = ".checkout.provisioning";
/**
 * A local repository's place is its checkout, so its marker and lock sit
 * beside the place rather than in it. Different from `.lock`, which a caller
 * may already hold beside its own checkout.
 */
const LOCAL_MARKER_SUFFIX = ".provisioning";
const LOCAL_LOCK_SUFFIX = ".place.lock";
/**
 * Present beside a checkout from just before the operator's setup command
 * starts until it succeeds (`./setup`), so a failed or killed setup runs again
 * on the next provision.
 */
const SETUP_MARKER = ".checkout.setup";
const LOCAL_SETUP_SUFFIX = ".setup";
/** Beside a place: the run its name is reserved for (`reserve`). */
const HOLDER_SUFFIX = ".holder";
/**
 * Written in a local repository's worktree's own directory under git's
 * (`.git/worktrees/<id>/`), which outlives the checkout: this worktree is its
 * place's `checkout/`, beside kept files. `list` reads it to place a worktree
 * whose directory has gone missing.
 */
const NESTED_LAYOUT_MARKER = "fsd-nested-place";
/** How many uncommitted paths a `live-dirty` refusal names. */
const MAX_DIRTY_NAMED = 5;

/** The paths `git status --porcelain` lists, as it prints them (a trimmed first line included). */
const uncommittedPaths = (porcelain: string): string[] => porcelain.split("\n").flatMap((line) => (line.trim() === "" ? [] : [line.trim().replace(/^\S+\s+/, "")]));

/** The branches `./preview` builds (`preview/<user>`): a live checkout on one is refused. */
const PREVIEW_PREFIX = "preview/";
/** This host's identity, in its root. Dot-prefixed, so no place is named over it. */
const HOST_ID_FILE = ".host-id";
/** Where a held snapshot is laid out for a person, beside the checkout. */
const HELD_DIR = "held";
/**
 * The share of a provision's remaining budget a local repository's upstream
 * fetch may take, so one that hangs still leaves time to cut the branch.
 */
const FETCH_BUDGET_SHARE = 0.5;

/** The host's typed refusal, defined in `./refused` and exported from here as it always was. */
export { WorkspaceRefusedError };

export interface LocalWorkspaceHostOptions {
  /** The host directory every clone and place lives under. */
  root: string;
  // FIX-2997.
  /**
   * How far a run reaches in this host's places, unless one place's request
   * says otherwise (`PlaceRequest.access`). Absent: no level, and each harness
   * runs its own options.
   */
  access?: HarnessAccess;
  /**
   * The remotes this host may reach. `allow` lists hosts, reached over
   * `https` or `ssh`, and may include `"file"` to permit `file://` remotes.
   *
   * `pass` names more variables of the host's environment that its remote
   * calls (fetch, push, `ls-remote`, `gh`) may see, beyond the GitHub, ssh,
   * TLS and proxy ones they always get: the ones a credential helper reads,
   * such as `AWS_ACCESS_KEY_ID` for CodeCommit's. Names only; no local git
   * call, setup command or check ever sees them.
   */
  remotes: { allow: readonly string[]; pass?: readonly string[] };
  /** Where each run's files come from. Kept on the host for its callers to ask. */
  source: RunSource;
  /**
   * Repositories on this machine that runs are cut from directly, as their
   * absolute paths. A source answering one of these paths as its `repo` gets a
   * worktree of that repository itself: no clone, and the run's branch kept
   * in it. When the source names no kept files, the place's directory is the
   * checkout; when it names them, the worktree is the place's `checkout/` and
   * the files are in `project/` beside it.
   *
   * A NEW branch whose base tracks an upstream is cut from the newer of the
   * two, after fetching that one upstream branch into its tracking ref; a
   * base and upstream that have each moved are refused as `base-diverged`,
   * and a fetch that fails or is skipped starts the run from the local base,
   * with a warning. Listing a path admits fetching its own upstream:
   * `remotes.allow` isn't asked, though the URL is still judged for shape
   * before git sees it. Each listed path's remote URLs and branch upstreams
   * are pinned in `<root>/.fetch-pins/` the first time a host start sees
   * them, and kept across restarts; a remote whose URL has changed since (a
   * run shares the repository's config) is not fetched, with a warning that
   * names the pin file to delete to accept the change, and the fetch obeys
   * no program-running setting in the repository's own config.
   *
   * A run in a listed repository acts with the operator's own trust: it can
   * move the repository's branches and refs as they can. Keep a run that
   * must not do that in a separate clone, not in this list.
   *
   * Any other bare path is still refused. Listing a path is the operator's
   * allowance, judged before any git process, the same as `remotes.allow`.
   */
  localRepositories?: readonly string[];
  /**
   * The GitHub repository (`host/owner/name`) a listed repository's pinned
   * remote URL names, for `land`'s pull request. Default: read from a
   * GitHub-shaped URL (`https://github.com/owner/name.git`,
   * `git@github.com:owner/name.git`); `undefined` offers no pull request.
   */
  pullRequestRepo?: (url: string) => string | undefined;
  /**
   * The GitHub account `land` pushes a run's branch and opens its pull request
   * as, by a token of it, when the host's coding agents have one of their own.
   * The push goes to that pull request's repository over https, with the
   * token as GitHub's only credential, whatever the pinned remote's scheme;
   * `gh` is handed the token as `GH_TOKEN`. github.com only: a pull request
   * whose repository is on any other host is refused (`pull-request-host`)
   * before anything is pushed or `gh` starts. Absent: the host's own
   * credentials, as its remote calls always get them. A merge is the
   * person's, and never uses it.
   */
  pullRequestsAs?: { readonly token: string };
  /**
   * How long one whole provision may take, every git command in it included,
   * in milliseconds. Defaults to ten minutes. A caller that holds a lock
   * across provisioning reads it as the longest provisioning can hold it.
   */
  provisionTimeoutMs?: number;
  /** The clock the provision budget is measured on. For tests. */
  now?: () => number;
  /**
   * A command run in each repository checkout this host makes, before it is
   * handed over: `{ command: ["pnpm", "install", "--frozen-lockfile",
   * "--prefer-offline"] }`, say. Absent by default, and then nothing runs.
   *
   * It runs once per fresh checkout, and again on the next provision until it
   * exits 0. It is the last step of the provision and draws from its one
   * budget, so raise `provisionTimeoutMs` to cover it. A failure doesn't fail
   * the provision: the checkout is handed over with `place.setup` saying what
   * went wrong. A place with no repository runs nothing. See `./setup`.
   */
  setup?: WorkspaceSetup;
  /**
   * Where a run's held work goes. Absent by default, and then holding is off:
   * `checkpoint` returns `null` and starts no process, and `provision` does
   * what it always did, except that it rejects a recorded hold it cannot use
   * (`HeldWorkMismatchError`, `field: "disabled"`).
   *
   * With a store, a repository run cut from a remote whose source names a
   * `heldPrefix` is held at each `checkpoint`, and rebuilt from it by
   * `provision` on any host sharing the store.
   */
  heldWork?: HeldWorkStore;
  /**
   * The long-running commands this host may run in its worktrees, by name:
   * `{ dev: { command: ["pnpm", "dev"], port: true } }`, say. Absent by
   * default, and then `startProcess` starts nothing. Written under the root
   * when the host is built, so `fsdev worktrees --serve` can start one by
   * name. See `./processes`.
   */
  processes?: Record<string, WorkspaceProcess>;
  /**
   * Called by `remove` with the removed worktree's directory, once git has
   * removed it, in order: each harness's remover takes what it kept for that
   * path (`cursorStateRemover` from `@flow-state-dev/cursor`,
   * `claudeCodeStateRemover` from `@flow-state-dev/claude-code`). Absent by
   * default, and then a removal takes the worktree alone.
   *
   * A hook runs under the place's locks, so no new run starts in the same
   * directory while it deletes. What a hook leaves behind, and a hook that
   * throws, are named on the removal's `leftBehind`; neither fails a removal
   * that already happened.
   */
  onRemoved?: readonly WorktreeRemovalHook[];
}

/**
 * Takes what a harness kept for a removed worktree's directory, and answers
 * what it could not take. Handed the directory after git removed it.
 */
export type WorktreeRemovalHook = (removed: { readonly cwd: string }) => Promise<readonly LeftBehind[]>;

/** Something kept for a removed worktree that its removal did not take. */
export interface LeftBehind {
  /** The file or directory left. */
  readonly path: string;
  /** Why, for a person: what holds it, or what failed. */
  readonly reason: string;
}

/** Which place a run gets, named by its caller. */
export interface PlaceRequest {
  // FIX-3110.
  /**
   * What a run in the repository's own checkout (`RepoRunSource.live`) needs
   * of it, checked before anything runs there. `clean`: no uncommitted change,
   * else refused `live-dirty`, so a run never starts over the user's edits.
   * `branch`: the branch the run began on, else refused `live-moved`. Read for
   * a live run alone; absent, neither is checked.
   */
  live?: { clean?: boolean; branch?: string };
  // FIX-2997.
  /**
   * How far a run in this place reaches. Absent: the host's `access`, else
   * none. Recorded on the place (`WorkspacePlace.access`); never taken from a
   * run's input.
   */
  access?: HarnessAccess;
  /**
   * The place's directory under the root, one segment per level — typically
   * whatever identifies the run, outermost first. Each segment is a plain
   * name: no separators, nothing starting with `.`.
   */
  place: readonly string[];
  /** The run's own branch. Required for a repository run. */
  branch?: string;
  /**
   * `branch` is an existing branch to work on, never one to cut: a pull
   * request's head, say. The run commits to it as it stands, and the source's
   * `baseRef` is not read. A branch the repository lacks is made from the
   * remote's branch of that name, freshly fetched (in a listed repository,
   * from `origin`'s pinned URL, and set to track it); with no copy anywhere
   * the provision is refused, `no-such-branch`. The place's `repo.baseCommit`
   * is the tip it was checked out at.
   */
  existing?: boolean;
  /**
   * The run's record holds no base for `branch`: an earlier provision may have
   * cut it and failed before the caller could record where. A branch or
   * checkout found already made then reports its `repo.baseRef` and
   * `repo.baseCommit` as a new one does. Never read beside `existing`.
   */
  cutUnrecorded?: boolean;
  /**
   * A directory inside the checkout that the repository must keep out of git.
   * A checkout whose repository tracks the caller's files there, or does not
   * ignore the directory, is refused before it is handed over, and one this
   * call made is removed again.
   *
   * For a run with no repository, the same directory inside `workspace/` is
   * left out of the kept files: `save` never writes it to the collection.
   */
  ignored?: IgnoredDirectory;
  /**
   * What the run's record says about the place, from an earlier provision.
   * Omitted on a first provision, and on a record written before held work
   * existed: the place is provisioned as it always was.
   */
  recorded?: RecordedPlace;
  /**
   * Told when the recorded place is not live here (`lost`), and when the
   * host starts rebuilding it from held work (`restoring`), so the caller
   * can record each before it happens. Awaited.
   */
  progress?: (state: "lost" | "restoring") => void | Promise<void>;
  /**
   * Told just before the host's setup command starts in this place's checkout
   * (`LocalWorkspaceHostOptions.setup`), so the caller can say the run is
   * waiting on it. Awaited. Never called when nothing runs.
   */
  onSetup?: () => void | Promise<void>;
  /**
   * Write the worktree's row in the user's list (`./worktrees`): marked
   * `provisioning` before the worktree is made and `ready` with its path,
   * branch and base after. A repository run only. Absent: no row is written.
   */
  worktrees?: WorktreeRecording;
}

/** What a run's record says about its place. Every field may be absent. */
export interface RecordedPlace {
  /** The host the place was last ready on. See `WorkspaceHost.hostId`. */
  host?: string | null;
  /** The run's last hold, as `checkpoint` returned it. */
  held?: RecordedHold | null;
  /** The remote the run was cut from. A rebuild refuses another (`field: "remote"`). */
  remote?: string | null;
  /** The run's branch. A rebuild refuses another (`field: "branch"`). */
  branch?: string | null;
  /** The branch the run was cut from, for a hold on a place provisioned before holding was on. */
  baseRef?: string | null;
}

/**
 * Where a repository place came from. `new`: cut for the first time. `live`:
 * on this host already, handed back as it was. `held`: rebuilt from held
 * work. `base`: recorded elsewhere with nothing held, so cut again from the
 * base.
 */
export type PlaceOrigin = "new" | "live" | "held" | "base";

/** A provisioned place. Hand it back to `save`, `checkpoint`, `restore` and `release`. */
export interface WorkspacePlace {
  /** Which kind of source made it. */
  kind: "repo" | "files" | "folder";
  // FIX-2997.
  /**
   * How far a run in this place reaches, as the provision set it (the
   * request's, else the host's), or `null` for no level: each harness runs
   * its own options. Absent on a place recorded before levels were kept,
   * which reads as `null`.
   */
  access?: HarnessAccess | null;
  /** The place's directory. */
  dir: string;
  /** Where the worker runs: `checkout/` for a repository, `workspace/` otherwise. */
  cwd: string;
  /** The directory synced with the kept files, when the run has any. */
  filesDir?: string;
  /**
   * Which provision of the place this is, when it has kept files. A place
   * provisioned again hands its kept files to the newer provision, so `save`
   * refuses an older one and `release` leaves the newer one's link alone.
   */
  holder?: string;
  /** What the checkout is, for a repository run. Record `remote` and `baseRef` on the run. */
  repo?: {
    /** The remote as the source gave it. */
    remote: string;
    // FIX-2997.
    /**
     * The checkout's git directory, absolute, as it was when the place was
     * provisioned: outside the place on every host. A host's commit is pinned
     * to it (`commitTurn`). Absent on a place recorded before it was kept.
     */
    gitDir?: string;
    /**
     * The repository this checkout is a worktree of: the shared clone, or the
     * local repository itself. Log it so an operator can find it.
     */
    clone: string;
    branch: string;
    /**
     * Whether this call made the checkout: it cut the branch, or checked out a
     * branch that already existed into a new tree (a rebuild from held work
     * included). `false` for a checkout handed back.
     */
    created: boolean;
    /**
     * Whether this call cut the branch itself, not only made a new checkout
     * of a branch that already existed (after a removal that kept the
     * branch). Absent on places made before it existed.
     */
    branchCut?: boolean;
    /**
     * The ref the run's branch was cut from, as asked (`"HEAD"` when none was
     * named). Only when `created`.
     */
    baseRef?: string;
    /** The commit it was cut at, when `created`; the commit a live checkout is on. */
    baseCommit?: string;
    /**
     * The branch `baseRef` named when the run's branch was cut: for `"HEAD"`,
     * the branch the repository had checked out then. Only when `created`, in a
     * repository the operator listed. Hand it to `baseTip` as `baseBranch`,
     * beside `baseRef`: the branch checked out now may not be the one cut from.
     */
    baseBranch?: string;
    /**
     * Present when the checkout was handed back off the run's branch and moved
     * back onto it (see `MovedBack`). Tell the run, which may still think it is
     * on the branch it switched to.
     */
    movedBack?: MovedBack;
    /**
     * Present when the checkout was handed back off the run's branch and left
     * there, because moving it would move uncommitted changes (see
     * `OffBranch`). Tell the run; a caller that must only run on the run's
     * branch refuses with its `message`.
     */
    offBranch?: OffBranch;
  };
  /** Where a repository place came from. */
  origin?: PlaceOrigin;
  /** The key of the worktree's row, when the provision was given `worktrees`. */
  worktree?: string;
  /**
   * What the host's setup command came to, when this provision ran it
   * (`LocalWorkspaceHostOptions.setup`). Absent when nothing ran: no setup
   * configured, or a checkout already set up.
   */
  setup?: PlaceSetup;
  /**
   * Present only when holding applies to this place: the host has a held-work
   * store, the source named a `heldPrefix`, and the branch came from a remote.
   */
  holding?: {
    /** Every key this place's holds use starts with it. */
    keyPrefix: string;
    /** The commit holds pack from. */
    base: string;
    /** The host that provisioned it. */
    host: string;
  };
  /**
   * Where a held snapshot was laid out beside the checkout, after its owner
   * answered a mismatch. Absent when it could not be read.
   */
  heldDir?: string;
}

/** Provision, save and release the places runs work in. */
export interface WorkspaceHost {
  /** The host directory. */
  readonly root: string;
  /** The run source the host was built with. Ask it, then hand its answer to `provision`. */
  readonly source: RunSource;
  /** The budget one provision is held to. See `LocalWorkspaceHostOptions.provisionTimeoutMs`. */
  readonly provisionTimeoutMs: number;
  /**
   * Where `provision` would put a place for this answer, without making
   * anything: its directory, and where the worker runs. For a caller that
   * has to name the working directory (in a prompt, say) before provisioning.
   */
  locate(answer: RunSourceAnswer, request: Pick<PlaceRequest, "place">): { dir: string; cwd: string };
  /**
   * Reserve a place's and branch's names for one run, `holder`: `true` when
   * they are now that run's, `false` when another run holds them, the place's
   * directory exists, or the repository the answer names (a listed one, or the
   * host's clone of its remote) has the branch. Asked before a NEW run takes a
   * name, so it never inherits another run's tree or branch. The reservation
   * is atomic and names its holder, so two runs asking for one name at once
   * get one `true` between them, and the same run asking again gets `true`.
   * Contacts no remote. Optional, as `remove` is: a host without it gives a run
   * its derived name as it is.
   */
  reserve?(answer: RunSourceAnswer, request: { place: readonly string[]; branch: string; holder: string }): Promise<boolean>;
  /**
   * Make (or hand back) the place for one run.
   *
   * Rejects with a `WorkspaceRefusedError` for a refused source or remote,
   * before any git process or directory exists. Rejects with a
   * `HeldWorkMismatchError` when the recorded held work disagrees with the
   * record or this host cannot use it, with nothing held changed.
   */
  provision(answer: RunSourceAnswer, request: PlaceRequest): Promise<WorkspacePlace>;
  /**
   * Flush the place's kept files back to their collection. A conflict is an
   * outcome in the report, never an overwrite. A place with no kept files
   * reports nothing. Refuses a place provisioned again since: its kept files
   * are the newer provision's to save.
   */
  save(place: WorkspacePlace): Promise<FlushReport>;
  /**
   * This host's identity: kept in `<root>/.host-id`, so hosts sharing a root
   * share it. Record it as the place's host.
   */
  hostId(): string;
  /** Whether holding applies to a run with this answer. `false` on a host with no held-work store. */
  holds(answer: RunSourceAnswer): boolean;
  /**
   * Hold the place's work: snapshot its working tree on top of its head, pack
   * every object from its base to that snapshot, and `put` the pack under a
   * new key. Writes no ref, never touches the checkout's own index, and never
   * contacts the remote.
   *
   * `null` unless holding applies to the place. When the snapshot equals
   * `recorded`'s, nothing is written and the result says `unchanged`.
   * Record the result after this resolves, then `dropHeld` the key it replaced.
   */
  checkpoint(
    place: WorkspacePlace,
    recorded?: Pick<HeldWork, "snapshot" | "sha256" | "bytes"> | null,
  ): Promise<HeldWork | null>;
  /**
   * Delete one held pack of this place. Refuses a key outside the place's
   * prefix; resolves when the key is already gone.
   */
  dropHeld(place: WorkspacePlace, key: string): Promise<void>;
  /** Does nothing: `provision` rebuilds a lost place from held work. */
  restore(place: WorkspacePlace): Promise<void>;
  /**
   * Let the place go. The directory is kept; the live link to its kept files
   * is dropped, so a later provision rebuilds them from the collection. Does
   * nothing for a place provisioned again since.
   */
  release(place: WorkspacePlace): Promise<void>;
  /**
   * Read the files `answer` names, without a run: list paths by a glob, read
   * one file's lines, or search the files. Optional: a host without it offers
   * no reads, and a caller that needs them refuses it when it is built.
   *
   * Nothing is made but the shared clone, and nothing is written. A
   * repository is read at one commit of the remote's default branch, never
   * a run's own branch; a checkout listed in `localRepositories` at the base
   * a new run there would be cut from; kept files from their collection.
   * Every result is held to `SOURCE_READ_LIMITS` and says when it was cut.
   *
   * Rejects with a `WorkspaceRefusedError` for a refused answer, a remote the
   * host may not reach, or a path that is not a repository path.
   */
  readSource?(answer: RunSourceAnswer, request: SourceReadRequest): Promise<SourceReadResult>;
  /**
   * Whether a run on `repository` would get a checkout here, asked before any
   * run, with nothing made. Checks the remote allow-list; for a listed
   * repository or `file://` remote, that the folder is a git repository with a
   * commit whose tree ignores `ignored` (the same `ignoredProblem` a provision
   * runs). An allowed network remote answers usable without being reached.
   * Never rejects for an unusable repository; the answer says why. Optional.
   */
  checkRepository?(repository: string, options?: { ignored?: IgnoredDirectory }): Promise<RepositoryCheckResult>;
  /**
   * Every worktree this host holds: each one git knows, in a clone under the
   * root or a listed repository, whose directory is strictly inside the root.
   * A directory git does not know is not listed. Optional, as `remove` is.
   */
  list?(): Promise<readonly ListedWorktree[]>;
  /**
   * Remove one place's worktree, and with `deleteBranch` its branch: **the**
   * removal path, which every cleanup calls. Never loses work:
   *
   * - refused, `uncommitted-work`, while the worktree holds uncommitted or
   *   untracked changes (ignored files go with it: a caller that must keep
   *   some asks through `confirm`, as `removeMergedWorktrees`'s
   *   `keepHandMadeIgnored` does);
   * - refused, `place-busy`, while a provision of the place holds its lock;
   * - refused, `in-use`, while a run holds the worktree in use
   *   (`occupyWorktree`);
   * - refused, `still-needed`, when `confirm` answers no under both locks;
   * - refused, `locked`, while `git worktree lock` holds it, before any
   *   process of it is stopped;
   * - with `deleteBranch`, refused, `unique-commits`, while the branch holds
   *   commits no other branch or remote-tracking ref holds, unless `force`;
   * - refused, `live-checkout`, for a listed repository's own checkout, where
   *   a live run works (`RepoRunSource.live`): it is no worktree of the host's.
   *
   * Once every check passes, the processes the host runs in the worktree
   * (`startProcess`) are stopped first, SIGTERM then SIGKILL, and only then
   * does git remove it. A refusal removes nothing, and stops nothing. Kept files and held work are left alone: the
   * collection and the held-work store are their record. Rejects for a
   * target that names no worktree this host lists.
   */
  remove?(target: RemoveTarget, options?: RemoveOptions): Promise<RemovedWorktree>;
  /**
   * Start the process declared as `name` (`LocalWorkspaceHostOptions.processes`)
   * in a worktree this host lists, or hand back the one already running
   * there under that name. It runs until `stopProcess`, or until `remove`
   * stops it before the worktree goes, whatever the caller does meanwhile.
   * Rejects, `undeclared-process`, for a name the host does not declare.
   * Optional, as `remove` is.
   */
  startProcess?(target: RemoveTarget, name: string): Promise<HostProcess>;
  /**
   * Stop the process running as `name` in a worktree this host lists:
   * SIGTERM, then SIGKILL. `false` when none runs there. Optional, as
   * `remove` is.
   */
  stopProcess?(target: RemoveTarget, name: string): Promise<boolean>;
  /**
   * The processes running for this host's worktrees (one worktree's, with
   * `cwd`), read from the registry under the root: only those whose process
   * is still the one that started. Optional, as `remove` is.
   */
  processes?(target?: { cwd: string }): Promise<readonly HostProcess[]>;
  /**
   * Record that `by` (a session or run) works in the place's worktree beside
   * its owner (`start: { worktreeOf }`): added to the row's `attached`, once.
   * The row's key, or `null` when the place has no row (made before rows were
   * written, or with none asked for). Optional, as `remove` is.
   */
  attach?(target: { place: readonly string[] }, options: { worktrees: WorktreeCollection; by: WorktreeOwner }): Promise<string | null>;
  /**
   * Read the place's worktree at a turn's end and write it to its row: the
   * branch HEAD is on and the commits past the row's `baseCommit` (`null`
   * when there is no base or git can't count), with the time, in one write.
   * The count is the run's own (`readRunCommits`): with `baseRef`, the cut
   * moves to this host's `baseTip` for that branch (`baseBranch`, when the
   * run recorded one) first (`effectiveCut`), so a run that merged the
   * moved-on base counts none of its commits, as its review does. A caller
   * that has no base name but read the tip from this host's `baseTip` (a
   * session's turn end) hands it as `baseTip`, which stands in for that
   * read. Without either, or with no tip, it counts from the cut.
   * A directory that is gone marks the row `lost`. `by`, when attached, has
   * its own last-turn time set. Answers what it read, so a caller that reports
   * the branch or count uses this one read; `null` for a place with no row.
   * Optional, as `remove` is.
   */
  recordCheckout?(
    target: { place: readonly string[]; baseRef?: string | null; baseBranch?: string | null; baseTip?: string },
    options: { worktrees: WorktreeCollection; by?: WorktreeOwner },
  ): Promise<CheckoutSnapshot | null>;
  /**
   * Land a run's accepted branch (`./land`): push it to the repository's
   * pinned remote and open a pull request through the host's `gh`, or merge
   * it into the base branch where the person has it checked out. Only for a
   * run in a repository listed in `localRepositories`; the run's branch and
   * checkout are never changed, whatever fails. Optional, as `remove` is.
   *
   * Rejects with a `WorkspaceRefusedError` saying what happened: a checkout
   * not in a listed repository is `land-unsupported`, and the rest are
   * `landRun`'s. A git read that failed rejects with git's own error.
   */
  land?(target: LandTarget, request: LandRequest): Promise<Landed>;
  /**
   * The ways `land` can land this run here, asked before the review is: none
   * for a checkout `land` would refuse as `land-unsupported`, `merge` for a
   * worktree of a listed repository, and `pull-request` too when its base has
   * a pinned remote that names a GitHub repository. Never rejects.
   */
  landWays?(target: LandTarget): Promise<Array<LandRequest["kind"]>>;
  /**
   * The pull request already open from the branch `land` would land, asked
   * before the review is: a run whose work goes onto it is never offered a
   * second one, or a local merge. `null` where `landWays` offers no
   * `pull-request`, and where there is none. Rejects when it can't be told
   * (git or GitHub can't be read), so the caller can say so.
   */
  existingPullRequest?(target: LandTarget): Promise<ExistingPullRequest | null>;
  /**
   * The GitHub repository (`host/owner/name`) a pull request from this
   * checkout would be in: the one its base's pinned remote names, never read
   * from the checkout, which the run can configure. What the turn-end check
   * (`recordBranchPullRequests`) is told to ask. For a worktree of a listed
   * repository, the remote its base's pin names; for a worktree of the
   * host's clone of a remote, `remote`, the one the run's record names
   * (`WorkspacePlace.repo.remote`), when it is allowed and the checkout is a
   * worktree of that remote's clone. `undefined` otherwise. Never rejects.
   */
  pullRequestRepository?(
    target: Pick<LandTarget, "cwd" | "baseRef"> & { readonly remote?: string | null },
  ): Promise<string | undefined>;
  /**
   * The commit the run's base branch is at now, fetched from the remote the
   * host pinned: what a pull request from the run's branch would be diffed
   * against, so a review can leave out the base's commits a run merged in.
   * Only a commit this fetch brought, by the rules a new branch's fetch
   * follows (`fetchUpstream`), into the checkout's own object store: never a
   * local branch or tracking ref, which the run shares and could point at its
   * own work. `baseBranch`, when given, is the branch `baseRef` named at the
   * cut (`ProvisionedRepo.baseBranch`), asked in its place. A base named only
   * as `HEAD` whose branch has no upstream to fetch (a preview branch, or none
   * recorded) is read as the pinned remote's default branch
   * (`pinnedDefaultBranch`, asked once per repository), never the branch the
   * repository is on when asked, which someone can switch. `undefined` for a
   * checkout not in a listed repository, no base, a `HEAD` whose remote names
   * no default branch, a base with no pinned upstream, and a fetch that fails.
   * Never rejects. Optional, as `remove` is.
   */
  baseTip?(target: Pick<LandTarget, "cwd" | "baseRef"> & { readonly baseBranch?: string | null }): Promise<string | undefined>;
  /**
   * Where a run on open pull request `number` of `repo` starts: the pull
   * request, and the `baseRef` that cuts the run's branch from its head,
   * freshly fetched. Read from GitHub in the repository the pinned remote
   * names. The run keeps a branch of its own, so it never collides with a
   * checkout already on the pull request's; its work lands there with
   * `LandTarget.pullRequest`.
   *
   * Rejects with a `WorkspaceRefusedError`: `pull-request-unsupported` for a
   * repository the operator didn't list or one with no GitHub remote, or a
   * pull request from a fork; `pull-request-gone` for one merged or closed;
   * `pull-request-unreadable` when GitHub can't say.
   */
  pullRequestStart?(repo: string, number: number, options?: { readonly gh?: string }): Promise<PullRequestStart>;
  /**
   * Whether the account this host pushes as opened pull request `number` of
   * `repo`. Rejects when GitHub can't say, and for a repository
   * `pullRequestStart` refuses as `pull-request-unsupported`.
   */
  openedPullRequest?(repo: string, number: number, options?: { readonly gh?: string }): Promise<boolean>;
}

/** An open pull request a run starts on: {@link WorkspaceHost.pullRequestStart}. */
export interface PullRequestStart {
  readonly number: number;
  readonly url: string;
  /** The branch it is open from. */
  readonly branch: string;
  /** That branch on the pinned remote (`origin/<branch>`): the run's `baseRef`. */
  readonly baseRef: string;
}

/**
 * What `WorkspaceHost.checkRepository` answers. `how` says where a run's
 * checkout would be: a worktree of a repository the host lists, or a clone
 * under the host's root. `problem` is a sentence for a person, naming the fix,
 * and never repeats a credential.
 */
export type RepositoryCheckResult =
  | { usable: true; how: "worktree" | "clone" }
  | { usable: false; problem: string };

/** One worktree a host holds, as `WorkspaceHost.list` reports it. */
export interface ListedWorktree {
  /** The place's segments under the root, as a `PlaceRequest` names them. */
  place: readonly string[];
  /** The place's directory. */
  dir: string;
  /** The worktree's directory. */
  cwd: string;
  /** The repository it is a worktree of: a clone under the root, or a listed repository. */
  repository: string;
  /** The branch checked out; `null` for a detached HEAD. */
  branch: string | null;
  /** The commit checked out; `null` when git could not say. */
  head: string | null;
  /** Whether it holds uncommitted or untracked changes; `null` when its directory is gone. */
  dirty: boolean | null;
}

/** Which worktree `WorkspaceHost.remove` removes: by its place, or by its directory. */
export type RemoveTarget = { place: readonly string[] } | { cwd: string };

/** Options for `WorkspaceHost.remove`. */
export interface RemoveOptions {
  /** Delete the branch the worktree is on, too. */
  deleteBranch?: boolean;
  /** Delete the branch even when it holds the only copy of some commits. Ignored without `deleteBranch`. */
  force?: boolean;
  /** The user's worktree rows: a removal marks the worktree's row `removed`. */
  worktrees?: WorktreeCollection;
  /**
   * Asked once this removal holds the place's lock and the in-use lock, and
   * before anything is removed, with what is checked out then: `false`
   * refuses it, `still-needed`. What a caller judged before calling can have changed since, and no provision or
   * run of the place can start between this answer and the removal.
   */
  confirm?: (now: Pick<ListedWorktree, "branch" | "head">) => Promise<boolean>;
  /**
   * Leave what harnesses kept for this path (their conversations): the
   * `onRemoved` hooks don't run. For a worktree that is made again, at the
   * same path from its branch, when its work goes on.
   */
  keepHarnessState?: boolean;
}

/** What `WorkspaceHost.remove` removed. */
export interface RemovedWorktree {
  cwd: string;
  /** The branch the worktree was on; `null` for a detached HEAD. */
  branch: string | null;
  /** Whether the branch was deleted. */
  branchDeleted: boolean;
  /** What the host's `onRemoved` hooks kept for this path and could not take; empty with none registered. */
  leftBehind: readonly LeftBehind[];
}

const EMPTY_REPORT: FlushReport = { outcomes: [], conflicts: [], contested: [] };

/** Build a workspace host over a directory on this machine. */
export function localWorkspaceHost(options: LocalWorkspaceHostOptions): WorkspaceHost {
  const root = resolve(options.root);
  const allow = options.remotes.allow;
  const localRepositories = new Set((options.localRepositories ?? []).map((path) => resolve(path)));
  const fetchPins = new Map([...localRepositories].map((path) => [path, pinFetchSettings(root, path)] as const));
  const provisionTimeoutMs = options.provisionTimeoutMs ?? GIT_TIMEOUT_MS;
  const now = options.now ?? Date.now;
  if (options.processes !== undefined) recordDeclaredProcesses(root, options.processes);
  const env = {
    GIT_ALLOW_PROTOCOL: allowedProtocols(allow),
    // A remote that wants a password fails instead of waiting on a prompt
    // nobody will answer.
    GIT_TERMINAL_PROMPT: "0",
  };
  /** What the host's remote calls may see of its environment: the fixed list and the host's own names. */
  const remotePass: readonly string[] = [...HOST_REMOTE_PASS, ...(options.remotes.pass ?? [])];

  /** Live kept-files projections, by the directory they fill. */
  const live = new Map<string, Promise<Projection>>();
  /** The latest provision of each live directory: the one `save` and `release` answer to. */
  const holders = new Map<string, string>();
  /** The tail of each place's and each clone's queue, in this process. */
  const queues = new Map<string, Promise<unknown>>();
  const heldWork = options.heldWork;
  let id: string | undefined;

  /**
   * Git as the host runs it (`hostGit`), in this host's environment, with no
   * credential.
   */
  async function git(cwd: string, args: string[], timeoutMs: number): Promise<string> {
    const { stdout } = await hostGit(args, { cwd, timeoutMs, env });
    return stdout.trim();
  }

  /** Git for held work: one budget, extra environment and input per call, and no hooks, as `git`. */
  function heldGit(left: () => number): Git {
    return async (cwd, args, extra) => {
      const { stdout } = await hostGit(args, {
        cwd,
        timeoutMs: left(),
        env: { ...env, ...extra?.env },
        ...(extra?.input !== undefined ? { input: extra.input } : {}),
      });
      return extra?.raw === true ? stdout : stdout.trim();
    };
  }

  /**
   * This host's identity, made once and kept in the root. Written to a
   * temporary file and linked into place, so a host reading it never sees a
   * partial id, and two hosts racing to make it agree on the first.
   */
  function hostId(): string {
    if (id !== undefined) return id;
    mkdirSync(root, { recursive: true });
    const path = join(root, HOST_ID_FILE);
    if (!existsSync(path)) {
      const temporary = `${path}.${randomUUID()}`;
      writeFileSync(temporary, randomUUID());
      try {
        linkSync(temporary, path);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      } finally {
        rmSync(temporary, { force: true });
      }
    }
    id = readFileSync(path, "utf8").trim();
    return id;
  }

  /**
   * A checkout is live here when it has a `.git` and no provisioning marker
   * beside it: a `worktree add` killed part-way leaves both, and that tree is
   * not the run's place.
   */
  function isLive(dir: string): boolean {
    return existsSync(join(dir, CHECKOUT_DIR, ".git")) && !existsSync(join(dir, PROVISIONING_MARKER));
  }

  /** Holding applies: a store, a prefix, and a branch cut from a remote. */
  function holds(answer: RunSourceAnswer): boolean {
    return (
      heldWork !== undefined &&
      answer.kind === "repo" &&
      answer.heldPrefix !== undefined &&
      localRepository(answer.repo) === undefined
    );
  }

  /**
   * Run `operation` after every earlier one under the same key has settled.
   * Queues this process's own callers, so they wait without polling the lock
   * on disk.
   */
  function serially<T>(key: string, operation: () => Promise<T>): Promise<T> {
    return queueBehind(queues, key, operation);
  }

  /**
   * Run `operation` holding the lock at `lockPath`: queued behind this
   * process's earlier callers, then behind any other host's on disk.
   *
   * **The wait draws from the provision's one deadline.** A caller holding a
   * lease across provisioning sizes it from `provisionTimeoutMs`, so time
   * spent queued for a place or a clone counts against that budget rather
   * than starting a fresh one once the lock is taken. A wait that outlasts
   * the deadline fails, and an operation whose turn comes after it never
   * starts.
   */
  function locked<T>(lockPath: string, deadline: number, operation: () => Promise<T>): Promise<T> {
    let started = false;
    const turn = serially(lockPath, async () => {
      started = true;
      const waitMs = Math.min(HOST_LOCK_BOUNDS.waitMs, remainingBudget(deadline, now));
      const lease = await acquireLock(lockPath, { ...HOST_LOCK_BOUNDS, waitMs }, { now });
      try {
        return await operation();
      } finally {
        releaseLock(lease);
      }
    });
    // The in-process queue has no clock of its own, so a turn still queued
    // at the deadline is abandoned here; when it does come, `remainingBudget`
    // stops it before it takes the lock. The wait on disk is bounded by
    // `waitMs` above.
    let timer: ReturnType<typeof setTimeout> | undefined;
    const expired = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () => {
          if (started) return;
          try {
            remainingBudget(deadline, now);
          } catch (error) {
            reject(error);
          }
        },
        Math.max(0, deadline - now()),
      );
      timer.unref?.();
    });
    return Promise.race([turn, expired]).finally(() => clearTimeout(timer));
  }

  /** The place's directory, refusing any name that could leave the root or shadow the clones. */
  function placeDir(segments: readonly string[]): string {
    const bad = segments.find(
      (s) => s === "" || s.startsWith(".") || s.includes("/") || s.includes("\\") || s.includes("\0"),
    );
    if (segments.length === 0 || bad !== undefined) {
      throw new Error(
        `a place is named by plain directory segments — none empty, none containing a ` +
          `separator, none starting with "." — got ${JSON.stringify(segments)}.`,
      );
    }
    const dir = resolve(root, ...segments);
    if (!isStrictlyInside(dir, root)) {
      throw new Error(`the place ${JSON.stringify(segments)} is not inside the host's root ${root}.`);
    }
    return dir;
  }

  /**
   * Fill `<dir>/<name>` from one key prefix of `files`, or hand back the live
   * one this process already filled.
   *
   * A directory with no live projection behind it is cleared and hydrated
   * again. Its contents were either saved — and so are in the collection — or
   * were never saved by this process, and a projection that adopted them would
   * read every file as new and could resurrect one another run deleted.
   */
  function provisionFiles(
    dir: string,
    name: string,
    projectId: string,
    files: RunFiles,
    ignored?: IgnoredDirectory,
  ): Promise<Projection> {
    const filesDir = join(dir, name);
    const existing = live.get(filesDir);
    if (existing !== undefined && existsSync(filesDir)) return existing;

    const made = (async () => {
      rmSync(filesDir, { recursive: true, force: true });
      mkdirSync(filesDir, { recursive: true });
      const projection = createProjection({
        place: leavingOut(createHostPlace(dir), ignored && `${name}/${ignored.dir.split(sep).join("/")}/`),
        mounts: [
          {
            prefix: name,
            scope: projectId,
            collection: files.collection,
            collectionId: files.collectionId,
            writable: true,
          },
        ],
      });
      await projection.hydrate();
      return projection;
    })();
    live.set(filesDir, made);
    made.catch(() => {
      if (live.get(filesDir) === made) live.delete(filesDir);
    });
    return made;
  }

  /**
   * Fetch the remote into `clone` and record its default branch, stamping
   * the fetch beside the clone with that branch and its commit.
   *
   * The default branch is read from the remote every time rather than kept,
   * so a remote that renamed `main` to `trunk` is followed on the next new
   * branch instead of cut from a ref that no longer moves.
   *
   * The remote is asked from an empty repository of its own over the clone's
   * objects, as `fetchPinned` asks: every run's worktree shares the clone's
   * config and can rewrite it, so a `url.insteadOf`, credential helper or ssh
   * command written there is never read by a call that holds the host's
   * credentials. The clone's tracking refs are then set to what was fetched,
   * the ones gone from the remote deleted, by a local call.
   *
   * The credential helpers replayed are the person's own, read in the clone
   * so a global `includeIf "gitdir:…"` that matches it applies, with every
   * helper from the clone's own config (and anything it includes) left out.
   */
  async function refresh(clone: string, remote: AllowedRemote, left: () => number, stamp = true): Promise<string> {
    let defaultBranch: string;
    let scratch: string | undefined;
    try {
      scratch = scratchDir();
      const helpers = readCredentialHelpers(clone);
      const isolated = { ...env, GIT_DIR: scratch, GIT_OBJECT_DIRECTORY: join(clone, "objects") };
      const scratchRemote = async (args: string[]) =>
        (
          await run("git", [...remoteCallConfig(remote.scheme, helpers), ...args], {
            cwd: scratch!,
            timeoutMs: left(),
            env: { ...isolated, GIT_ALLOW_PROTOCOL: remote.scheme, GIT_SSH_COMMAND: "ssh" },
            pass: remotePass,
            gitCredentials: true,
          })
        ).stdout;
      await hostGit(["init", "--quiet", "--bare", scratch], { cwd: scratch, timeoutMs: left(), env });
      const head = await scratchRemote(["ls-remote", "--symref", "--upload-pack=git-upload-pack", "--", remote.url, "HEAD"]);
      const match = /^ref: refs\/heads\/(\S+)\s+HEAD$/m.exec(head);
      if (match === null) throw new Error("the remote reports no default branch");
      defaultBranch = match[1]!;
      // The clone's tracking refs, as the fetch's starting point, so only what is new crosses the wire.
      const listRefs = async (where: (args: string[]) => Promise<string>) =>
        new Map(
          (await where(["for-each-ref", "--format=%(objectname) %(refname)", "refs/remotes/origin/"]))
            .split("\n")
            .filter((line) => line !== "" && !line.endsWith(" refs/remotes/origin/HEAD"))
            .map((line) => [line.slice(line.indexOf(" ") + 1), line.slice(0, line.indexOf(" "))] as const),
        );
      const before = await listRefs((args) => git(clone, args, left()));
      const seed = [...before].map(([ref, commit]) => `update ${ref} ${commit}\n`).join("");
      if (seed !== "") await hostGit(["update-ref", "--stdin"], { cwd: scratch, timeoutMs: left(), env: isolated, input: seed });
      await scratchRemote([
        "fetch", "--upload-pack=git-upload-pack", "--quiet", "--prune", "--no-tags", "--no-write-fetch-head",
        "--no-auto-maintenance", "--no-recurse-submodules", "--", remote.url, "+refs/heads/*:refs/remotes/origin/*",
      ]);
      const after = await listRefs(async (args) => (await hostGit(args, { cwd: scratch!, timeoutMs: left(), env: isolated })).stdout);
      const moves = [
        ...[...after].filter(([ref, commit]) => before.get(ref) !== commit).map(([ref, commit]) => `update ${ref} ${commit}\n`),
        ...[...before.keys()].filter((ref) => !after.has(ref)).map((ref) => `delete ${ref}\n`),
      ].join("");
      if (moves !== "") {
        await hostGit(["update-ref", "--no-deref", "--stdin"], { cwd: clone, timeoutMs: left(), env, input: moves });
      }
      await git(clone, ["symbolic-ref", "refs/remotes/origin/HEAD", `refs/remotes/origin/${defaultBranch}`], left());
    } catch (error) {
      throw unreadable(remote, error);
    } finally {
      try {
        if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
      } catch {}
    }
    if (stamp) stampFetched(clone, defaultBranch, await fetchedTip(clone, remote, defaultBranch, left));
    return defaultBranch;
  }

  /** The commit `clone`'s fetch of `branch` landed on. */
  async function fetchedTip(clone: string, remote: AllowedRemote, branch: string, left: () => number): Promise<string> {
    try {
      return await git(clone, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}^{commit}`], left());
    } catch (error) {
      throw unreadable(remote, error);
    }
  }

  /**
   * Record that `clone` was just fetched, and the default branch and commit
   * it fetched, beside it, where every host sharing the root reads it.
   * Written whole and renamed into place, so a reader never sees half of it,
   * and reads serve that commit rather than resolving refs a later fetch may
   * be pruning. Best effort: a stamp that fails to land only makes the next
   * read fetch again.
   */
  function stampFetched(clone: string, branch: string, commit: string): void {
    const file = fetchedFile(clone);
    const temporary = `${file}.${randomUUID()}`;
    try {
      writeFileSync(temporary, JSON.stringify({ at: now(), branch, commit }));
      renameSync(temporary, file);
    } catch {
      rmSync(temporary, { force: true });
    }
  }

  /**
   * When `clone` was last fetched, and the branch and commit that fetch
   * landed on; `undefined` when no stamp says. A stamp written before it
   * carried the commit has only `at`.
   */
  function fetchedStamp(clone: string): { at: number; tip?: { branch: string; commit: string } } | undefined {
    try {
      const { at, branch, commit } = JSON.parse(readFileSync(fetchedFile(clone), "utf8")) as Record<string, unknown>;
      if (typeof at !== "number") return undefined;
      if (typeof branch !== "string" || typeof commit !== "string" || !/^[0-9a-f]{40}([0-9a-f]{24})?$/.test(commit)) return { at };
      return { at, tip: { branch, commit } };
    } catch {
      return undefined;
    }
  }

  /** The clone for `remote`, made whole and in place, and whether this call made it. */
  async function ensureClone(
    remote: AllowedRemote,
    clone: string,
    left: () => number,
  ): Promise<{ fresh: boolean; defaultBranch?: string }> {
    if (existsSync(clone)) return { fresh: false };
    mkdirSync(join(root, CLONES_DIR), { recursive: true });
    const making = `${clone}.making-${randomUUID()}`;
    try {
      await git(root, ["init", "--quiet", "--bare", making], left());
      const defaultBranch = await refresh(making, remote, left, false);
      try {
        renameSync(making, clone);
      } catch (error) {
        // Another process finished its clone first. Theirs is whole, and
        // ours is redundant.
        if (!existsSync(clone)) throw error;
        rmSync(making, { recursive: true, force: true });
        return { fresh: false };
      }
      stampFetched(clone, defaultBranch, await fetchedTip(clone, remote, defaultBranch, left));
      return { fresh: true, defaultBranch };
    } catch (error) {
      rmSync(making, { recursive: true, force: true });
      throw error;
    }
  }

  /**
   * A worktree of the host's clone of `remote`, in `<dir>/checkout`. Called
   * holding the place's lock; takes the clone's lock for everything that
   * touches the clone.
   */
  async function provisionClonedCheckout(
    remote: AllowedRemote,
    baseRef: string | undefined,
    dir: string,
    branch: string,
    ignored: IgnoredDirectory | undefined,
    deadline: number,
    { existing = false, cutUnrecorded = false }: Pick<PlaceRequest, "existing" | "cutUnrecorded"> = {},
  ): Promise<NonNullable<WorkspacePlace["repo"]>> {
    const clone = join(root, CLONES_DIR, `${remote.cloneKey}.git`);
    const shown = redactRemote(remote.url);
    let made: { fresh: boolean; defaultBranch?: string } = { fresh: false };

    return await locked(join(root, CLONES_DIR, `${remote.cloneKey}${LOCK_SUFFIX}`), deadline, async () => {
      const worktree = await provisionWorktree({
        repo: clone,
        repoLabel: `the clone of "${shown}"`,
        checkout: join(dir, CHECKOUT_DIR),
        marker: join(dir, PROVISIONING_MARKER),
        root,
        branch,
        env,
        deadline,
        now,
        cutUnrecorded: cutUnrecorded && !existing,
        ...(ignored !== undefined ? { ignored } : {}),
        prepare: async (left) => {
          made = await ensureClone(remote, clone, left);
        },
        // Only a NEW branch is cut from a freshly fetched remote. A branch
        // that exists is the run's own, put back where it was without a fetch.
        base: async (left) => {
          const defaultBranch = made.fresh ? made.defaultBranch! : await refresh(clone, remote, left);
          // An existing branch is the remote's branch of that name, as just fetched.
          const base = existing ? branch : (baseRef ?? defaultBranch);
          let commit: string;
          try {
            commit = await git(clone, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${base}^{commit}`], left());
          } catch (error) {
            if (!gitAnsweredNo(error)) throw error;
            throw new WorkspaceRefusedError(
              existing ? "no-such-branch" : "remote-unreadable",
              existing
                ? `the remote "${shown}" has no branch "${base}" to check out, and neither has its clone.`
                : `the remote "${shown}" has no branch "${base}" to cut the run's branch from.`,
            );
          }
          return { ref: base, commitish: commit, commit };
        },
      });
      const started = existing ? await existingStart(clone, branch, worktree, deadline) : worktree;
      return {
        remote: remote.url,
        clone,
        branch,
        created: worktree.created,
        branchCut: worktree.baseRef !== undefined,
        ...(started.baseRef !== undefined ? { baseRef: started.baseRef } : {}),
        ...(started.baseCommit !== undefined ? { baseCommit: started.baseCommit } : {}),
        ...(worktree.movedBack !== undefined ? { movedBack: worktree.movedBack } : {}),
        ...(worktree.offBranch !== undefined ? { offBranch: worktree.offBranch } : {}),
      };
    });
  }

  /**
   * A worktree of a repository the operator named, at `checkout`: the place
   * itself when the run keeps no files, `<place>/checkout` when it does. No
   * clone: the run's branch stays in the repository. A new branch is cut
   * from the base, or from its upstream when that is ahead (`fetchUpstream`);
   * the repository's own branches, index and files never move. No lock over
   * the repository: each run has its own place and branch, only the
   * `worktree add` itself waits its turn (`provisionWorktree`), and a fetch
   * that loses a ref lock to another falls back like any failed fetch. Called
   * holding the place's lock.
   */
  async function provisionLocalCheckout(
    repo: string,
    baseRef: string | undefined,
    checkout: string,
    marker: string,
    branch: string,
    ignored: IgnoredDirectory | undefined,
    deadline: number,
    { existing = false, cutUnrecorded = false }: Pick<PlaceRequest, "existing" | "cutUnrecorded"> = {},
  ): Promise<NonNullable<WorkspacePlace["repo"]>> {
    const worktree = await provisionWorktree({
      repo,
      repoLabel: repo,
      checkout,
      marker,
      root,
      branch,
      deadline,
      now,
      cutUnrecorded: cutUnrecorded && !existing,
      ...(ignored !== undefined ? { ignored } : {}),
      // Read before anything is made, so a ref the repository doesn't have,
      // or a base that has split from its upstream, fails naming it and
      // leaves no marker, tree or branch behind. Only a NEW branch gets here.
      // An existing branch absent here is made from its remote's, tracking it.
      base: (left) => (existing ? remoteBranchStart(repo, branch, left) : localBase(repo, baseRef, left)),
    });
    const started = existing ? await existingStart(repo, branch, worktree, deadline) : worktree;
    return {
      remote: repo,
      clone: repo,
      branch,
      created: worktree.created,
      branchCut: worktree.baseRef !== undefined,
      ...(started.baseRef !== undefined ? { baseRef: started.baseRef } : {}),
      ...(started.baseCommit !== undefined ? { baseCommit: started.baseCommit } : {}),
      ...(worktree.baseBranch !== undefined ? { baseBranch: worktree.baseBranch } : {}),
      ...(worktree.movedBack !== undefined ? { movedBack: worktree.movedBack } : {}),
      ...(worktree.offBranch !== undefined ? { offBranch: worktree.offBranch } : {}),
    };
  }

  /**
   * The base a NEW branch in a repository the operator listed is cut from:
   * `baseRef` (or `HEAD`), or its upstream when that is ahead, fetched first
   * (`fetchUpstream`). Refuses a ref the repository doesn't have, and a base
   * that has split from its upstream (`base-diverged`). A read of a mapped
   * checkout resolves its commit here too, so it sees what a new run would.
   */
  async function localBase(
    repo: string,
    baseRef: string | undefined,
    left: () => number,
  ): Promise<{ ref: string; commitish: string; commit: string; branch?: string }> {
    const base = baseRef ?? "HEAD";
    // A pinned remote's branch (`origin/main`) is that branch as the remote
    // has it now: fetched first, then cut from. Only a commit this fetch
    // brought is used. The tracking ref on disk is shared with every run, which
    // can move it, so a fetch that fails refuses rather than cut from it.
    const remoteBranch = await pinnedRemoteBranch(repo, base, left);
    if (remoteBranch !== undefined) {
      const fetched = await fetchPinned(repo, base, remoteBranch, left);
      if (fetched === undefined) {
        throw new WorkspaceRefusedError(
          "remote-unreadable",
          `${repo}: "${base}" could not be fetched, so there is no fresh copy of it to cut the run's branch from. ` +
            `The tracking ref on disk is not used: any run can move it.`,
        );
      }
      return { ref: base, commitish: fetched.commit, commit: fetched.commit };
    }
    try {
      await git(repo, ["rev-parse", "--verify", "--quiet", `${base}^{commit}`], left());
    } catch (error) {
      if (!gitAnsweredNo(error)) throw error;
      throw new WorkspaceRefusedError("remote-unreadable", `${repo} has no "${base}" to cut the run's branch from.`);
    }
    // Named once, and everything after read off that one name: `HEAD` can
    // move to another branch while this runs, and the ref recorded, the
    // commit compared and the upstream fetched must all be one branch's.
    const full = await git(repo, ["rev-parse", "--symbolic-full-name", base], left());
    const branchRef = full.startsWith("refs/heads/") ? full : undefined;
    const local = await git(repo, ["rev-parse", "--verify", "--quiet", `${branchRef ?? base}^{commit}`], left());
    // Recorded as asked (`HEAD` when no base is named); the commit cut at
    // is recorded beside it, and the branch the name was on then.
    const ref = base;
    const named = branchRef === undefined ? {} : { branch: branchRef.slice("refs/heads/".length) };
    // Always fetched, on purpose: the cached tracking ref can say "ahead" while upstream has moved.
    const upstream = branchRef === undefined ? undefined : await fetchUpstream(repo, base, branchRef, left);
    const gitLeft = (cwd: string, args: string[]) => git(cwd, args, left());
    // Equal, or local ahead: the person's branch, as it always was.
    if (upstream === undefined || (await isAncestor(gitLeft, repo, upstream.commit, local))) {
      // The commit compared, not the name: the name can move while the fetch runs.
      return { ref, commitish: local, commit: local, ...named };
    }
    // Behind: cut at the commit, never the ref's name, so the run's branch
    // doesn't come out tracking the person's upstream.
    if (await isAncestor(gitLeft, repo, local, upstream.commit)) {
      return { ref, commitish: upstream.commit, commit: upstream.commit, ...named };
    }
    throw new WorkspaceRefusedError(
      "base-diverged",
      `${repo}: "${base}" (${local}) and its upstream ${upstream.ref} (${upstream.commit}) each have ` +
        `commits the other lacks, so neither is the base to cut a run's branch from. To start a run ` +
        `from it, pull or rebase, or push, in ${repo}.`,
    );
  }

  /**
   * Bring the upstream of `full`, the branch `base` named, up to date in a
   * repository the operator listed, and say where it is: its tracking ref and
   * commit, or `undefined` when the branch has none (it tracks nothing or
   * another local branch) or this fetch didn't bring it.
   *
   * Only that one upstream branch is fetched, into its own tracking ref: no
   * tags, no `FETCH_HEAD`, no maintenance, no other ref. Listing the
   * repository admits its upstream, so `remotes.allow` isn't asked, but the
   * URL is judged for shape before git sees it and git may speak only its
   * scheme. The URL fetched is the one pinned in the host's root
   * (`pinFetchSettings`): a remote repointed since, or not pinned, is skipped.
   * The fetch runs in an empty
   * repository of its own, so nothing in the repository's config, a
   * `url.insteadOf` included, is read by it; nothing outside it that runs a
   * program (ssh command, upload-pack, credential helper, hooks, askpass,
   * fsmonitor) is obeyed either; credential helpers from outside the
   * repository, read when the host was built, are. **A fetch that fails, a URL
   * that fails the judge, or one skipped, is a warning,
   * never a refusal**, and the run starts from the local base: the tracking
   * ref is shared with every run, so only a commit this fetch brought is
   * compared. A probe that fails is raised: read as "no upstream", it would
   * cut from a stale base without a word.
   */
  async function fetchUpstream(
    repo: string,
    base: string,
    full: string,
    left: () => number,
  ): Promise<{ ref: string; commit: string } | undefined> {
    const [liveRef = "", liveRemote = "", liveRemoteRef = ""] = (
      await git(repo, ["for-each-ref", "--format=%(upstream)%0a%(upstream:remotename)%0a%(upstream:remoteref)", full], left())
    ).split("\n");
    const pins = fetchPins.get(repo);
    const acceptChange = pins === undefined ? "" : ` To pin the repository's current config, delete ${pins.file} and restart the host.`;
    // Pinned upstream, not the live config. None pinned means no upstream here.
    const pinnedUpstream = pins?.upstreams.get(full);
    if (pinnedUpstream === undefined) {
      if (liveRef.startsWith("refs/remotes/") && liveRemote !== "" && liveRemote !== ".") {
        console.warn(
          `[workspace] ${repo}: "${base}" now tracks ${liveRef}, which it didn't when the host pinned its ` +
            `fetch settings, so its upstream is neither fetched nor compared.${acceptChange}`,
        );
      }
      return undefined;
    }
    const { ref, remoteName, remoteRef } = pinnedUpstream;
    if (liveRef !== ref || liveRemote !== remoteName || liveRemoteRef !== remoteRef) {
      console.warn(
        `[workspace] ${repo}: "${base}" now tracks ${liveRef || "nothing"}, not ${ref} as pinned; ` +
          `${ref} is used.${acceptChange}`,
      );
    }
    return await fetchPinned(repo, base, { ref, remoteName, remoteRef }, left);
  }

  /**
   * Fetch one branch of a pinned remote of a listed repository into its
   * tracking ref, by the rules `fetchUpstream` describes: the pinned URL,
   * judged for shape, in an empty repository of its own, and a fetch that
   * fails or is skipped is a warning naming `base`, never a refusal. Returns
   * the commit this fetch brought, or `undefined`.
   */
  async function fetchPinned(
    repo: string,
    base: string,
    pinnedBranch: { ref: string; remoteName: string; remoteRef: string },
    left: () => number,
  ): Promise<{ ref: string; commit: string } | undefined> {
    const { ref, remoteName, remoteRef } = pinnedBranch;
    const pins = fetchPins.get(repo);
    const acceptChange = pins === undefined ? "" : ` To pin the repository's current config, delete ${pins.file} and restart the host.`;
    const skip = (why: string, after = "") =>
      console.warn(`[workspace] ${repo}: ${why}, so the run starts from the local "${base}", not ${ref}.${after}`);
    const pinned = pins?.remotes.get(remoteName);
    let url: string | undefined;
    try {
      url = await git(repo, ["remote", "get-url", remoteName], left());
    } catch (error) {
      skip(`could not read the URL of remote "${remoteName}" (${firstLine(error)})`);
    }
    if (url !== undefined && pinned === undefined) {
      skip(
        `its upstream was not fetched: remote "${remoteName}" (${redactRemote(url)}) was not there when the ` +
          `host pinned its fetch settings`,
        acceptChange,
      );
    } else if (url !== undefined && withoutCredential(url) !== pinned) {
      skip(
        `its upstream was not fetched with your credentials: remote "${remoteName}" now points at ` +
          `"${redactRemote(url)}", not "${redactRemote(pinned!)}" as pinned`,
        acceptChange,
      );
    } else if (pinned !== undefined && url !== undefined) {
      // `url` is the pinned URL unless it carries a credential, which the pin
      // drops and the judge refuses: the pinned URL, never the remote's name,
      // is what git is handed.
      const judged = checkRemoteShape(url);
      if ("reason" in judged) skip(`its upstream was not fetched: ${judged.message}`);
      else if (!/^refs\/heads\/[^\s:]+$/.test(remoteRef)) skip(`its upstream was not fetched: "${remoteRef}" is not a branch`);
      // A `url.<base>.insteadOf` added since would still rewrite the URL git is handed.
      else {
        // Fetched in an empty repository of its own, into the person's object
        // store: the person's config, which every run's worktree shares and can
        // rewrite at any moment, is never read, so no `url.insteadOf` added in
        // it can aim the fetch elsewhere. The tracking ref moves only after.
        let scratch: string | undefined;
        try {
          scratch = scratchDir();
          const objects = join(await git(repo, ["rev-parse", "--path-format=absolute", "--git-common-dir"], left()), "objects");
          const isolated = { ...env, GIT_DIR: scratch, GIT_OBJECT_DIRECTORY: objects };
          await hostGit(["init", "--quiet", "--bare", scratch], { cwd: scratch, timeoutMs: left(), env });
          // The copy last fetched, so only what is new crosses the wire.
          const previous = await git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], left()).catch(() => "");
          if (previous !== "") await hostGit(["update-ref", ref, previous], { cwd: scratch, timeoutMs: left(), env: isolated });
          await run(
            "git",
            [
              // Nothing in config that runs a program is obeyed here; the person's own helpers are put back.
              ...remoteCallConfig(judged.scheme, pins?.credentialHelpers ?? []),
              "fetch",
              "--upload-pack=git-upload-pack",
              "--quiet",
              "--no-tags",
              "--no-prune",
              "--no-write-fetch-head",
              "--no-auto-maintenance",
              "--no-recurse-submodules",
              "--",
              judged.url,
              `+${remoteRef}:${ref}`,
            ],
            // A slice of what is left, so a fetch that hangs leaves time to cut.
            {
              cwd: scratch,
              timeoutMs: Math.max(1, Math.floor(left() * FETCH_BUDGET_SHARE)),
              env: { ...isolated, GIT_ALLOW_PROTOCOL: judged.scheme, GIT_SSH_COMMAND: "ssh" },
              pass: remotePass,
              gitCredentials: true,
            },
          );
          const fetched = (await hostGit(["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], { cwd: scratch, timeoutMs: left(), env: isolated })).stdout.trim();
          // Only over the copy this fetch started from: a provision running
          // beside this one may have fetched something newer since. A ref
          // that failed to move for any other reason (a lock) is a failed
          // fetch, and falls back like one.
          try {
            // `--no-deref`: a tracking ref a run replaced with a symbolic ref
            // moves itself, never the branch it points at.
            await git(repo, ["update-ref", "--no-deref", ref, fetched, previous], left());
          } catch (error) {
            const now = await git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], left()).catch(() => "");
            if (now === previous) throw error;
          }
          // What was fetched, not what the shared ref says now.
          return { ref, commit: fetched };
        } catch (error) {
          skip(`could not fetch "${redactRemote(judged.url)}" (${firstLine(error)})`);
        } finally {
          // Best effort: a leftover temp dir never decides the provision.
          try {
            if (scratch !== undefined) rmSync(scratch, { recursive: true, force: true });
          } catch {}
        }
      }
    }
    return undefined;
  }


  /**
   * The pinned remote branch `base` names in a listed repository
   * (`origin/main`, or `refs/remotes/origin/main`), or `undefined` when it
   * names none. A local branch spelled like one (`refs/heads/origin/main`)
   * is the local branch.
   */
  async function pinnedRemoteBranch(
    repo: string,
    base: string,
    left: () => number,
  ): Promise<{ ref: string; remoteName: string; remoteRef: string } | undefined> {
    const remotes = [...(fetchPins.get(repo)?.remotes.keys() ?? [])].sort((a, b) => b.length - a.length);
    const spelled = base.startsWith("refs/remotes/") ? base.slice("refs/remotes/".length) : base;
    const remoteName = remotes.find((name) => spelled.startsWith(`${name}/`));
    if (remoteName === undefined) return undefined;
    const name = spelled.slice(remoteName.length + 1);
    if (name === "HEAD" || !/^[^\s:]+$/.test(name)) return undefined;
    if (!base.startsWith("refs/") && (await trackedCommit(repo, `refs/heads/${base}`, left)) !== undefined) return undefined;
    return { ref: `refs/remotes/${remoteName}/${name}`, remoteName, remoteRef: `refs/heads/${name}` };
  }

  /** The commit `ref` names in `repo`, or `undefined` when it names none. A failed probe is raised. */
  async function trackedCommit(repo: string, ref: string, left: () => number): Promise<string | undefined> {
    try {
      return await git(repo, ["rev-parse", "--verify", "--quiet", `${ref}^{commit}`], left());
    } catch (error) {
      if (gitAnsweredNo(error)) return undefined;
      throw error;
    }
  }

  /**
   * Where an existing branch a listed repository lacks starts: its remote's
   * branch of the same name, fetched first. The remote is `origin` when it is
   * pinned, else the one pinned remote. Refused, `no-such-branch`, when no
   * copy of the branch is to be had.
   */
  async function remoteBranchStart(
    repo: string,
    branch: string,
    left: () => number,
  ): Promise<{ ref: string; commitish: string; commit: string }> {
    const remoteName = singleRemote(fetchPins.get(repo));
    if (remoteName !== undefined) {
      const pinned = { ref: `refs/remotes/${remoteName}/${branch}`, remoteName, remoteRef: `refs/heads/${branch}` };
      // Only what this fetch brought: the tracking ref on disk is any run's to move.
      const fetched = await fetchPinned(repo, branch, pinned, left);
      if (fetched !== undefined) return { ref: `${remoteName}/${branch}`, commitish: fetched.commit, commit: fetched.commit };
    }
    throw new WorkspaceRefusedError(
      "no-such-branch",
      `${repo} has no branch "${branch}" to check out, and ${remoteName === undefined ? "no single remote to fetch it from" : `it could not be fetched from "${remoteName}"`}.`,
    );
  }

  /**
   * An existing branch's start, for the run's record: the tip it was checked
   * out at, so `git log base..branch` is the run's own work. A branch made
   * from its remote's tracks that branch. A checkout handed back reports
   * nothing, as a cut one does.
   */
  async function existingStart(
    repo: string,
    branch: string,
    worktree: { created: boolean; baseRef?: string; baseCommit?: string },
    deadline: number,
  ): Promise<{ baseRef?: string; baseCommit?: string }> {
    if (!worktree.created) return {};
    const left = () => remainingBudget(deadline, now);
    if (worktree.baseRef !== undefined && localRepositories.has(repo)) {
      // Made from the remote's branch here: track it, as `git switch <branch>` would.
      await git(repo, ["branch", `--set-upstream-to=${worktree.baseRef}`, branch], left()).catch((error) =>
        console.warn(`[workspace] ${repo}: "${branch}" was made from ${worktree.baseRef} but does not track it (${firstLine(error)}).`),
      );
    }
    if (worktree.baseCommit !== undefined) return { baseRef: worktree.baseRef ?? branch, baseCommit: worktree.baseCommit };
    return { baseRef: branch, baseCommit: await git(repo, ["rev-parse", "--verify", `refs/heads/${branch}^{commit}`], left()) };
  }

  /** The repository a source's `repo` names, when the operator listed it as local. */
  function localRepository(repo: string): string | undefined {
    if (!isAbsolute(repo)) return undefined;
    const path = resolve(repo);
    return localRepositories.has(path) ? path : undefined;
  }

  function locate(answer: RunSourceAnswer, request: Pick<PlaceRequest, "place">): { dir: string; cwd: string } {
    const dir = placeDir(request.place);
    if (answer.kind === "folder") {
      const folder = join(root, TEMP_DIR, request.place.join("--"));
      return { dir: folder, cwd: folder };
    }
    if (answer.kind === "files") return { dir, cwd: join(dir, WORKSPACE_DIR) };
    if (answer.kind === "repo" && answer.live === true) return { dir, cwd: localRepository(answer.repo) ?? resolve(answer.repo) };
    // A local repository is its own place only when no kept files sit beside it.
    if (answer.kind === "repo" && localRepository(answer.repo) !== undefined && answer.files === undefined) {
      return { dir, cwd: dir };
    }
    return { dir, cwd: join(dir, CHECKOUT_DIR) };
  }

  /** Remove the temp folders used longest ago, past the number kept: never `made`, one in use, or one used in the last 30 days. */
  function dropOldTempFolders(made: string): void {
    const parent = join(root, TEMP_DIR);
    const used = readdirSync(parent, { withFileTypes: true }).flatMap((entry) => {
      const path = join(parent, entry.name);
      if (!entry.isDirectory() || path === made) return [];
      const at = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
      return at === undefined ? [] : [{ path, at }];
    });
    for (const { path, at } of used.sort((a, b) => b.at - a.at).slice(TEMP_FOLDERS_KEPT - 1)) {
      if (Date.now() - at < TEMP_FOLDER_IN_USE_MS || existsSync(worktreeLockPath(path))) continue;
      try {
        rmSync(path, { recursive: true, force: true });
      } catch (error) {
        // A file somebody has open: the next new folder tries again. The run goes on.
        console.warn(`[workspace] the old temp folder ${path} was not removed (${firstLine(error)}).`);
      }
    }
  }

  async function reserve(answer: RunSourceAnswer, request: { place: readonly string[]; branch: string; holder: string }): Promise<boolean> {
    const dir = placeDir(request.place);
    const holderFile = `${dir}${HOLDER_SUFFIX}`;
    const heldBy = (): string | undefined => {
      try {
        return readFileSync(holderFile, "utf8");
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
        throw error;
      }
    };
    // Reserved already: this run's, from an attempt that crashed before it
    // recorded its branch, or another's.
    const held = heldBy();
    if (held !== undefined) return held === request.holder;
    if (existsSync(dir) || (await branchExists(answer, request.branch))) return false;
    mkdirSync(dirname(holderFile), { recursive: true });
    try {
      // `wx` fails when the file exists, so of two runs here at once one writes it.
      writeFileSync(holderFile, request.holder, { flag: "wx" });
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      return heldBy() === request.holder;
    }
  }

  /** Whether the repository the answer names (a listed one, or the host's clone of its remote) has the branch. */
  async function branchExists(answer: RunSourceAnswer, branch: string): Promise<boolean> {
    if (answer.kind !== "repo" || !isPlainBranch(branch)) return false;
    let repo = localRepository(answer.repo);
    if (repo === undefined) {
      const remote = checkRemote(answer.repo, allow);
      if ("reason" in remote) return false;
      repo = join(root, CLONES_DIR, `${remote.cloneKey}.git`);
      if (!existsSync(repo)) return false;
    }
    try {
      await git(repo, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}^{commit}`], GIT_TIMEOUT_MS);
      return true;
    } catch (error) {
      if (gitAnsweredNo(error)) return false;
      throw error;
    }
  }

  async function provision(answer: RunSourceAnswer, request: PlaceRequest): Promise<WorkspacePlace> {
    return await recordAccess(await provisionRecorded(answer, request), request);
  }

  // FIX-2997.
  /**
   * The place with its level (the request's, else this host's default, else
   * none) and, for a checkout, the git directory it was made with: what a
   * host's commit is pinned to later.
   */
  async function recordAccess(place: WorkspacePlace, request: PlaceRequest): Promise<WorkspacePlace> {
    const access = request.access ?? options.access ?? null;
    if (place.repo === undefined) return { ...place, access };
    const gitDir = await git(place.cwd, ["rev-parse", "--absolute-git-dir"], GIT_TIMEOUT_MS);
    return { ...place, access, repo: { ...place.repo, gitDir } };
  }

  async function provisionRecorded(answer: RunSourceAnswer, request: PlaceRequest): Promise<WorkspacePlace> {
    // A live checkout is no worktree of the host's: it has no worktree record to write.
    const recording = answer.kind === "repo" && answer.live !== true ? request.worktrees : undefined;
    if (recording === undefined) return await provisionPlace(answer, request);
    const key = worktreeKey(hostId(), request.place);
    // Both writes run under the place's lock, the one `remove` takes, so a
    // removal lands wholly before the provision or wholly after it.
    const place = await provisionPlace(answer, request, {
      before: () => markWorktreeProvisioning(recording, key, request.place),
      after: (made) =>
        markWorktreeReady(recording, key, request.place, {
          path: made.cwd,
          branch: made.repo?.branch ?? null,
          repo: made.repo !== undefined ? redactRemote(made.repo.remote) : null,
          baseCommit: made.repo?.baseCommit ?? null,
          fresh: made.repo?.branchCut === true,
        }),
    });
    return { ...place, worktree: key };
  }

  /**
   * Make the place. `rows` are the worktree row's writes, run inside the
   * place's lock: `before` ahead of the checkout, `after` once it is made.
   */
  async function provisionPlace(
    answer: RunSourceAnswer,
    request: PlaceRequest,
    rows?: { before: () => Promise<void>; after: (place: WorkspacePlace) => Promise<void> },
  ): Promise<WorkspacePlace> {
    if (answer.kind === "refused") throw new WorkspaceRefusedError(answer.reason, answer.message);
    const dir = placeDir(request.place);
    // One budget for the whole provision, lock waits included.
    const deadline = now() + provisionTimeoutMs;

    if (answer.kind === "files") {
      assertScope(answer.projectId);
      const filesDir = join(dir, WORKSPACE_DIR);
      await locked(join(dir, LOCK_SUFFIX), deadline, () =>
        provisionFiles(dir, WORKSPACE_DIR, answer.projectId, answer.files, request.ignored),
      );
      return { kind: "files", dir, cwd: filesDir, filesDir, holder: hold(filesDir) };
    }

    if (answer.kind === "folder") {
      const { cwd } = locate(answer, request);
      const fresh = !existsSync(cwd);
      mkdirSync(cwd, { recursive: true });
      utimesSync(cwd, new Date(), new Date());
      if (fresh) dropOldTempFolders(cwd);
      return { kind: "folder", dir: cwd, cwd };
    }

    // The key prefix is checked before anything is made, so a bad one never
    // leaves a checkout behind with no kept files beside it.
    if (answer.projectId !== undefined) assertScope(answer.projectId);
    if ((answer.projectId === undefined) !== (answer.files === undefined)) {
      throw new Error(
        "a repository source names its kept files with both projectId and files, or neither — " +
          "one without the other has no key prefix to keep them under.",
      );
    }
    if (answer.live === true) return await provisionLive(answer, dir, deadline, request);
    const branch = request.branch;
    if (branch === undefined || !isPlainBranch(branch)) {
      throw new Error(`a repository run needs a plain branch name to cut; got ${JSON.stringify(branch)}.`);
    }

    // A repository the operator named on this machine, used as it stands.
    const local = localRepository(answer.repo);
    if (local !== undefined) {
      if (answer.projectId === undefined || answer.files === undefined) {
        // No kept files: the place is the checkout, with its marker and lock
        // beside it, exactly as places already on disk were made.
        mkdirSync(root, { recursive: true });
        return await locked(`${dir}${LOCAL_LOCK_SUFFIX}`, deadline, async () => {
          await rows?.before();
          const repo = await provisionLocalCheckout(
            local,
            answer.baseRef,
            dir,
            `${dir}${LOCAL_MARKER_SUFFIX}`,
            branch,
            request.ignored,
            deadline,
            request,
          );
          const place: WorkspacePlace = { kind: "repo", dir, cwd: dir, repo, origin: repo.created ? "new" : "live" };
          const placed = await withSetup(place, `${dir}${LOCAL_SETUP_SUFFIX}`, request, deadline);
          await rows?.after(placed);
          return placed;
        });
      }
      // Kept files: laid out like a remote run's place, the worktree in
      // checkout/ and the files in project/ beside it, never inside it.
      const { projectId, files } = answer;
      return await locked(join(dir, LOCK_SUFFIX), deadline, async () => {
        await rows?.before();
        const repo = await provisionLocalCheckout(
          local,
          answer.baseRef,
          join(dir, CHECKOUT_DIR),
          join(dir, PROVISIONING_MARKER),
          branch,
          request.ignored,
          deadline,
          request,
        );
        oweSetup(repo, join(dir, SETUP_MARKER));
        writeFileSync(join(await git(join(dir, CHECKOUT_DIR), ["rev-parse", "--absolute-git-dir"], remainingBudget(deadline, now)), NESTED_LAYOUT_MARKER), "");
        const filesDir = join(dir, PROJECT_DIR);
        await provisionFiles(dir, PROJECT_DIR, projectId, files);
        const place: WorkspacePlace = {
          kind: "repo",
          dir,
          cwd: join(dir, CHECKOUT_DIR),
          filesDir,
          holder: hold(filesDir),
          repo,
          origin: repo.created ? "new" : "live",
        };
        const placed = await withSetup(place, join(dir, SETUP_MARKER), request, deadline);
        await rows?.after(placed);
        return placed;
      });
    }

    // Judged before anything is created or spawned.
    const remote = checkRemote(answer.repo, allow);
    if ("reason" in remote) throw new WorkspaceRefusedError(remote.reason, remote.message);

    const holding = holds(answer);
    if (holding) assertHeldPrefix(answer.heldPrefix!);
    // **A hold this host cannot use waits for a person**, rather than the run
    // starting over from its base and losing the turns that were held. Only
    // where the run has no live checkout here, so the attempt the owner's
    // answer starts is not stopped again; and not once the owner has answered.
    const held = request.recorded?.held;
    if (heldWork === undefined && held != null && held.parked !== true && !isLive(dir)) {
      throw new HeldWorkMismatchError(
        "disabled",
        `the run's work is held (${held.key}), but this host has no held-work store to rebuild it ` +
          `from. Not starting it over from its base: that would drop the held work.`,
      );
    }

    return await locked(join(dir, LOCK_SUFFIX), deadline, async () => {
      let repo: NonNullable<WorkspacePlace["repo"]>;
      let origin: PlaceOrigin;
      let extra: Pick<WorkspacePlace, "holding" | "heldDir"> = {};
      await rows?.before();
      if (holding) {
        const made = await provisionHolding(answer as RepoRunSource & { heldPrefix: string }, remote, request, dir, branch, deadline);
        ({ repo, origin } = made);
        extra = {
          holding: { keyPrefix: placeKeyPrefix(answer.heldPrefix!, request.place), base: made.base, host: hostId() },
          ...(made.heldDir !== undefined ? { heldDir: made.heldDir } : {}),
        };
      } else {
        repo = await provisionClonedCheckout(remote, answer.baseRef, dir, branch, request.ignored, deadline, request);
        origin = repo.created ? "new" : "live";
      }
      oweSetup(repo, join(dir, SETUP_MARKER));
      const place: WorkspacePlace = { kind: "repo", dir, cwd: join(dir, CHECKOUT_DIR), repo, origin, ...extra };
      if (answer.projectId !== undefined && answer.files !== undefined) {
        await provisionFiles(dir, PROJECT_DIR, answer.projectId, answer.files);
        place.filesDir = join(dir, PROJECT_DIR);
        place.holder = hold(place.filesDir);
      }
      const placed = await withSetup(place, join(dir, SETUP_MARKER), request, deadline);
      await rows?.after(placed);
      return placed;
    });
  }

  /**
   * A live checkout (`RepoRunSource.live`): the listed repository's own
   * checkout, as it stands, with any kept files in the place's `project/`.
   * Refused for a repository the host does not list, and while the checkout
   * is on a preview branch (`./preview`) or on no branch, and as the request's
   * `live` asks. Its `repo.baseCommit` is the commit it is on now.
   */
  async function provisionLive(answer: RepoRunSource, dir: string, deadline: number, request: PlaceRequest): Promise<WorkspacePlace> {
    const local = localRepository(answer.repo);
    if (local === undefined) {
      throw new WorkspaceRefusedError("live-unlisted", `a live checkout must be a repository this host lists in localRepositories; ${answer.repo} is not.`);
    }
    const branch = await checkedOutBranch(local);
    if (branch === null || branch.startsWith(PREVIEW_PREFIX)) {
      throw new WorkspaceRefusedError(
        branch === null ? "live-detached" : "preview-on",
        branch === null
          ? `${local} is on no branch, so a run there would commit to nothing. Check out a branch in it first.`
          : `${local} is on the preview (${branch}), which a build rewrites. Switch it back to a branch of your own, then start again.`,
      );
    }
    const wanted = request.live?.branch;
    if (wanted !== undefined && branch !== wanted) {
      throw new WorkspaceRefusedError("live-moved", `${local} is on ${branch}, and this work began on ${wanted}. Switch it back to ${wanted}, then try again.`);
    }
    const left = () => remainingBudget(deadline, now);
    if (request.ignored !== undefined) {
      const { ignored } = request;
      await writeExcludeRule((args) => git(local, args, left()), local, ignored.rule);
      const problem = await ignoredProblem(local, ignored, (args) => git(local, args, left()));
      if (problem !== undefined) throw new WorkspaceRefusedError("live-not-ignored", problem);
    }
    if (request.live?.clean === true) {
      const dirty = uncommittedPaths(await git(local, ["status", "--porcelain", "--untracked-files=normal"], left()));
      if (dirty.length > 0) {
        const more = dirty.length > MAX_DIRTY_NAMED ? ` and ${dirty.length - MAX_DIRTY_NAMED} more` : "";
        throw new WorkspaceRefusedError(
          "live-dirty",
          `${local} has uncommitted changes (${dirty.slice(0, MAX_DIRTY_NAMED).join(", ")}${more}), and a run there would mix with them. Commit or stash them, then try again.`,
        );
      }
    }
    const baseCommit = await git(local, ["rev-parse", "HEAD"], left());
    const place: WorkspacePlace = { kind: "repo", dir, cwd: local, repo: { remote: answer.repo, clone: local, branch, created: false, baseCommit }, origin: "live" };
    if (answer.projectId !== undefined && answer.files !== undefined) {
      const { projectId, files } = answer;
      await locked(join(dir, LOCK_SUFFIX), deadline, () => provisionFiles(dir, PROJECT_DIR, projectId, files));
      place.filesDir = join(dir, PROJECT_DIR);
      place.holder = hold(place.filesDir);
    }
    return place;
  }

  /**
   * Mark setup as owed the moment a provision makes the tree, before any step
   * after it that can fail (filling kept files), so a retry that hands this
   * checkout back still runs the setup.
   */
  function oweSetup(repo: NonNullable<WorkspacePlace["repo"]>, marker: string): void {
    if (options.setup !== undefined && repo.created) writeFileSync(marker, "");
  }

  /**
   * `place`, with the operator's setup command run in its checkout when it is
   * owed: this provision made the tree (`repo.created`, which every `worktree
   * add` sets, a rebuild from held work included, and a hand-back never does),
   * or the last setup there never finished. The last step of a provision,
   * holding the place's lock, on what is left of its budget.
   */
  async function withSetup(place: WorkspacePlace, marker: string, request: PlaceRequest, deadline: number): Promise<WorkspacePlace> {
    const fresh = place.repo?.created === true;
    const outcome = await setUpCheckout(options.setup, place.cwd, marker, fresh, () => remainingBudget(deadline, now), request.onSetup);
    return outcome === undefined ? place : { ...place, setup: outcome };
  }

  /**
   * Provision a place holding applies to: hand back the live one, cut a new
   * one, or rebuild a lost one from what the record says was held. Called
   * holding the place's lock.
   */
  async function provisionHolding(
    answer: RepoRunSource & { heldPrefix: string },
    remote: AllowedRemote,
    request: PlaceRequest,
    dir: string,
    branch: string,
    deadline: number,
  ): Promise<{ repo: NonNullable<WorkspacePlace["repo"]>; origin: PlaceOrigin; base: string; heldDir?: string }> {
    const recorded = request.recorded;
    const held = recorded?.held ?? null;
    const checkout = join(dir, CHECKOUT_DIR);
    const keyPrefix = placeKeyPrefix(answer.heldPrefix, request.place);
    const left = () => remainingBudget(deadline, now);

    // Checked before anything moves: a mismatch changes nothing.
    if (recorded?.remote != null && recorded.remote !== answer.repo) {
      throw new HeldWorkMismatchError("remote", `the run's record names another remote than "${redactRemote(answer.repo)}".`);
    }
    if (recorded?.branch != null && recorded.branch !== branch) {
      throw new HeldWorkMismatchError("branch", `the run's record names branch "${recorded.branch}", not "${branch}".`);
    }
    if (held !== null && !(held.key.startsWith(keyPrefix) && !held.key.slice(keyPrefix.length).includes("/"))) {
      throw new HeldWorkMismatchError("scope", `the recorded held work (${held.key}) is not under this run's prefix (${keyPrefix}).`);
    }

    // **Live here: used as it is**, exactly as without holding. So is a place
    // the record has never named: a first provision, or a record from before
    // holding was on.
    const live = isLive(dir);
    if (recorded?.host == null || (recorded.host === hostId() && live)) {
      const repo = await provisionClonedCheckout(remote, answer.baseRef, dir, branch, request.ignored, deadline, request);
      const base =
        repo.baseCommit ?? held?.base ?? (await mergeBase(checkout, recorded?.baseRef ?? answer.baseRef, left));
      return { repo, origin: repo.created ? "new" : "live", base };
    }

    // **Lost**: recorded on another host, or gone from this one. A checkout
    // here is moved aside and kept, never deleted.
    await request.progress?.("lost");
    if (existsSync(checkout)) renameSync(checkout, asideName(checkout, now()));
    const clone = join(root, CLONES_DIR, `${remote.cloneKey}.git`);
    const cloneLock = join(root, CLONES_DIR, `${remote.cloneKey}${LOCK_SUFFIX}`);

    if (held === null || held.parked === true) {
      // Nothing held, or held work its owner has answered for: start again
      // from the base, and lay the snapshot out beside the checkout.
      if (existsSync(clone)) await locked(cloneLock, deadline, () => branchAside(clone, branch, [], left));
      const repo = await provisionClonedCheckout(remote, answer.baseRef, dir, branch, request.ignored, deadline, request);
      let heldDir: string | undefined;
      if (held !== null) {
        // A pack that cannot be read, or is not the one recorded, leaves no
        // `held/` (BR-20). Anything else, the store itself failing above all,
        // fails the provision, so a retry can still lay the work out.
        heldDir = await locked(cloneLock, deadline, () => layOutHeld(clone, held, dir, left)).catch((error: unknown) => {
          if (error instanceof HeldWorkMismatchError) return undefined;
          throw error;
        });
      }
      return { repo, origin: "base", base: repo.baseCommit!, ...(heldDir !== undefined ? { heldDir } : {}) };
    }

    await request.progress?.("restoring");
    await locked(cloneLock, deadline, async () => {
      const made = await ensureClone(remote, clone, left);
      if (!made.fresh) await refresh(clone, remote, left);
      await unpackHeld(clone, held, left);
      await rebuild(clone, checkout, branch, held, request.ignored, left);
    });
    return {
      repo: {
        remote: remote.url,
        clone,
        branch,
        created: true,
        ...(answer.baseRef !== undefined ? { baseRef: answer.baseRef } : {}),
        baseCommit: held.base,
      },
      origin: "held",
      base: held.base,
    };
  }

  /**
   * Add the recorded pack's objects to the clone, checking it is the pack the
   * record names and that it holds the commits the record names.
   */
  async function unpackHeld(clone: string, held: RecordedHold, left: () => number): Promise<void> {
    const g = heldGit(left);
    // On the remote as just fetched: reachable from one of its branches, not
    // merely an object this clone kept from before a force-push.
    if (!(await hasCommit(g, clone, held.base)) || (await g(clone, ["for-each-ref", "--contains", held.base, "--format=%(refname)", "refs/remotes/origin/"])) === "") {
      throw new HeldWorkMismatchError("base", `the run's base commit ${held.base} is not on the remote.`);
    }
    const bytes = await heldWork!.get(held.key);
    if (bytes === undefined) throw new HeldWorkMismatchError("pack", `the held pack ${held.key} is missing from the held-work store.`);
    if (sha256(bytes) !== held.sha256) {
      throw new HeldWorkMismatchError("pack", `the held pack ${held.key} is not the one recorded: its hash differs.`);
    }
    try {
      await g(clone, ["index-pack", "--stdin"], { input: bytes });
    } catch {
      throw new HeldWorkMismatchError("pack", `the held pack ${held.key} could not be read as a git pack.`);
    }
    if (!(await hasCommit(g, clone, held.head))) {
      throw new HeldWorkMismatchError("head", `the run's head commit ${held.head} is in neither the held pack nor the remote.`);
    }
    if (!(await hasCommit(g, clone, held.snapshot)) || (await g(clone, ["rev-parse", `${held.snapshot}^`])) !== held.head) {
      throw new HeldWorkMismatchError("snapshot", `the held snapshot ${held.snapshot} is not in the held pack on top of the run's head.`);
    }
  }

  /**
   * Cut the branch at the base, check the snapshot's tree out over it, and
   * move the branch to the head with the changes left unstaged. Undone when
   * the rebuilt tree is not the snapshot's.
   */
  async function rebuild(
    clone: string,
    checkout: string,
    branch: string,
    held: RecordedHold,
    ignored: IgnoredDirectory | undefined,
    left: () => number,
  ): Promise<void> {
    const g = heldGit(left);
    await branchAside(clone, branch, [held.base, held.head], left);
    mkdirSync(dirname(checkout), { recursive: true });
    await g(clone, ["worktree", "add", "--quiet", "-B", branch, checkout, held.base]);
    const scratch = scratchDir();
    try {
      await g(checkout, ["read-tree", "-u", "--reset", held.snapshot]);
      // `read-tree` moved the files, not the branch. This moves the branch
      // from the base to the head, and the index with it, and leaves the
      // files alone: the run's changes read as unstaged, new files as
      // untracked.
      await g(checkout, ["reset", "--quiet", "--mixed", held.head]);
      const rebuilt = await snapshotWorkingTree(g, checkout, scratch);
      const expected = await g(clone, ["rev-parse", `${held.snapshot}^{tree}`]);
      if (rebuilt.tree !== expected || rebuilt.head !== held.head) {
        throw new HeldWorkMismatchError("tree", `the rebuilt checkout does not match the held snapshot ${held.snapshot}.`);
      }
      // The same check a new or handed-back checkout gets: a run that dropped
      // the ignore rule, or began tracking the caller's files, is refused
      // here rather than handed to the harness.
      if (ignored !== undefined) {
        await writeExcludeRule((args) => g(clone, args), clone, ignored.rule);
        const problem = await ignoredProblem(checkout, ignored, (args) => g(checkout, args));
        if (problem !== undefined) throw new Error(problem);
      }
    } catch (error) {
      rmSync(checkout, { recursive: true, force: true });
      await g(clone, ["worktree", "prune"]).catch(() => undefined);
      await g(clone, ["branch", "-D", branch]).catch(() => undefined);
      throw error;
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  /**
   * Lay the held snapshot out in `<dir>/held/` for a person to pick from.
   * Rejects when the pack cannot be read.
   */
  async function layOutHeld(clone: string, held: RecordedHold, dir: string, left: () => number): Promise<string> {
    await unpackHeld(clone, held, left);
    const g = heldGit(left);
    const heldDir = join(dir, HELD_DIR);
    if (existsSync(heldDir)) renameSync(heldDir, asideName(heldDir, now()));
    mkdirSync(heldDir, { recursive: true });
    const scratch = scratchDir();
    try {
      const index = { GIT_INDEX_FILE: join(scratch, "index") };
      await g(clone, ["read-tree", held.snapshot], { env: index });
      await g(clone, [`--work-tree=${heldDir}`, "checkout-index", "--all", "--force"], { env: index });
    } catch (error) {
      rmSync(heldDir, { recursive: true, force: true });
      throw error;
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
    return heldDir;
  }

  /**
   * Rename the clone's `branch` aside, unless it is absent or points at one
   * of `keep`. What this host held on it from an earlier stay is kept, never
   * deleted.
   */
  async function branchAside(clone: string, branch: string, keep: string[], left: () => number): Promise<void> {
    const g = heldGit(left);
    await g(clone, ["worktree", "prune"]);
    let tip: string;
    try {
      tip = await g(clone, ["rev-parse", "--verify", "--quiet", `refs/heads/${branch}`]);
    } catch (error) {
      if (gitAnsweredNo(error)) return;
      throw error;
    }
    if (keep.includes(tip)) return;
    await g(clone, ["branch", "-m", branch, asideName(branch, now())]);
  }

  /** The base of a place provisioned before holding was on: where its branch left the remote's. */
  async function mergeBase(checkout: string, baseRef: string | null | undefined, left: () => number): Promise<string> {
    return await heldGit(left)(checkout, ["merge-base", "HEAD", `refs/remotes/origin/${baseRef ?? "HEAD"}`]);
  }

  /** Make this provision the one a directory's kept files answer to. */
  function hold(filesDir: string): string {
    const holder = randomUUID();
    holders.set(filesDir, holder);
    return holder;
  }

  /** Git for a read: raw output, a large buffer, and every path handed to it read literally. */
  async function readGit(cwd: string, args: string[], left: () => number): Promise<string> {
    const { stdout } = await hostGit(args, {
      cwd,
      timeoutMs: left(),
      env: { ...env, GIT_LITERAL_PATHSPECS: "1" },
      maxBuffer: READ_OUTPUT_MAX_BYTES,
    });
    return stdout;
  }

  /**
   * The commit a read of `remote` sees, in the host's shared clone of it.
   *
   * **A read never waits on the clone's lock**, which a provision can hold
   * for minutes. With no clone yet, the read makes one without the lock, the
   * way a provision does: in a `.making-` directory renamed into place, so a
   * racing provision's clone wins and this one is dropped. With a clone last
   * fetched over a minute ago, the read tries the lock once: taken, it
   * fetches, within half the read's budget so a remote that hangs leaves
   * time to read; held, it serves the last fetched commit and says how old
   * it is. A fetch that fails is served the same way. The commit served is
   * the one the last fetch stamped beside the clone, the tip of the remote's
   * default branch as fetched, `refs/remotes/origin/<default>`, which a
   * run's own branch (in `refs/heads/`) can never be. Reading it from the
   * stamp, not the refs, means a fetch pruning those refs right now can't
   * leave the read without one; its objects stay in the clone.
   */
  async function cloneReadAt(remote: AllowedRemote, left: () => number): Promise<{ repo: string; at: SourceReadAt }> {
    const clone = join(root, CLONES_DIR, `${remote.cloneKey}.git`);
    const shown = redactRemote(remote.url);
    if (!existsSync(clone)) {
      await ensureClone(remote, clone, left);
    } else {
      const last = fetchedStamp(clone)?.at;
      if (last === undefined || now() - last > SOURCE_READ_FRESH_MS) {
        const lease = tryAcquireLock(join(root, CLONES_DIR, `${remote.cloneKey}${LOCK_SUFFIX}`), HOST_LOCK_BOUNDS, { now });
        if (lease !== undefined) {
          const fetchDeadline = now() + Math.floor(left() / 2);
          try {
            await refresh(clone, remote, () => remainingBudget(fetchDeadline, now));
          } catch (error) {
            console.warn(`[workspace] a read of "${shown}" serves its last fetched commit: ${firstLine(error)}`);
          } finally {
            releaseLock(lease);
          }
        }
      }
    }
    const stamp = fetchedStamp(clone);
    let tip = stamp?.tip;
    if (tip === undefined) {
      // No stamp, or one from before stamps named the commit: resolve the refs.
      try {
        const branch = (await git(clone, ["symbolic-ref", "--short", "refs/remotes/origin/HEAD"], left())).replace(/^origin\//, "");
        tip = { branch, commit: await git(clone, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${branch}^{commit}`], left()) };
      } catch {
        throw new WorkspaceRefusedError("remote-unreadable", `the clone of "${shown}" holds no default branch to read.`);
      }
    }
    const { branch, commit } = tip;
    const at = stamp?.at;
    return {
      repo: clone,
      at: {
        kind: "repo",
        commit,
        branch,
        fetchedAt: at === undefined ? null : new Date(at).toISOString(),
        ageMs: at === undefined ? null : Math.max(0, now() - at),
      },
    };
  }

  /** The last base each listed repository's reads resolved, so a burst of reads resolves it once a minute. */
  const localReads = new Map<string, { at: number; commit: string; ref: string }>();

  /**
   * The commit a read of a repository the operator listed sees: the base a
   * new run there would be cut from (`localBase`), never its working tree.
   */
  async function localReadAt(repo: string, baseRef: string | undefined, left: () => number): Promise<{ repo: string; at: SourceReadAt }> {
    const key = `${repo}\0${baseRef ?? ""}`;
    let kept = localReads.get(key);
    if (kept === undefined || now() - kept.at > SOURCE_READ_FRESH_MS) {
      const resolved = await localBase(repo, baseRef, left);
      kept = { at: now(), commit: resolved.commit, ref: resolved.ref };
      localReads.set(key, kept);
    }
    return { repo, at: { kind: "repo", commit: kept.commit, branch: kept.ref, fetchedAt: null, ageMs: null } };
  }

  /** One read of the repository at `repo`, at the one commit `at` names, and no other. */
  async function readAtCommit(repo: string, at: SourceReadAt & { kind: "repo" }, request: SourceReadRequest, left: () => number): Promise<SourceReadResult> {
    const { commit } = at;
    if (request.kind === "glob") {
      const listed = (await readGit(repo, ["ls-tree", "-r", "-z", "--name-only", commit], left)).split("\0").filter((path) => path !== "");
      return { kind: "glob", at, ...globPaths(listed, request.pattern, request.limit) };
    }
    if (request.kind === "read") {
      const path = request.path;
      // `<mode> <type> <object> <size>\t<path>`, for the entry at exactly this path.
      const entry = (await readGit(repo, ["ls-tree", "-z", "-l", commit, "--", path], left))
        .split("\0")
        .map((line) => /^\S+ (\S+) (\S+) +(\S+)\t(.*)$/s.exec(line))
        .find((match) => match !== null && match[4] === path);
      if (entry == null) return { kind: "read", at, path, status: "missing" };
      const [, type, object, size] = entry;
      if (type === "tree") return { kind: "read", at, path, status: "directory" };
      if (type !== "blob") return { kind: "read", at, path, status: "missing" };
      const bytes = Number(size);
      if (bytes > READ_LOAD_MAX_BYTES) return { kind: "read", at, path, status: "too-large", bytes };
      const text = await readGit(repo, ["cat-file", "blob", object!], left);
      if (looksBinary(text)) return { kind: "read", at, path, status: "binary", bytes };
      return readBody(path, text, request, at);
    }
    const prefix = request.prefix == null || request.prefix === "" ? [] : ["--", request.prefix];
    const keep = matchCap(request.maxResults);
    const matches: { path: string; line: number; snippet: string }[] = [];
    let total = 0;
    // Read as git writes it, keeping the matches the cap allows and counting
    // the rest, so the cut is exact and the output is never held whole.
    const search = async (dialect: GrepDialect): Promise<void> => {
      try {
        await hostGit(["grep", "-I", "-n", "-z", "--no-color", "--no-column", dialect === "literal" ? "-F" : "-E", "-e", request.pattern, commit, ...prefix], {
          cwd: repo,
          timeoutMs: left(),
          env: { ...env, GIT_LITERAL_PATHSPECS: "1" },
          onLine: (record) => {
            // `<commit>:<path>\0<line>\0<text>`
            if (!record.startsWith(`${commit}:`)) return;
            total += 1;
            if (matches.length >= keep) return;
            const [name = "", line = "", ...text] = record.split("\0");
            matches.push({ path: name.slice(commit.length + 1), line: Number(line), snippet: snippetOf(text.join("\0")) });
          },
        });
      } catch (error) {
        // Exit 1 is git's "no match".
        if ((error as { code?: unknown }).code !== 1) throw error;
      }
    };
    let dialect: GrepDialect = "extended-regex";
    try {
      await search(dialect);
    } catch (error) {
      // A pattern git can't compile is searched for as written. Any other
      // failure is the read's, never a reason to search differently.
      if (!notCompiled(error, request.pattern)) throw error;
      dialect = "literal";
      await search(dialect);
    }
    return { kind: "grep", at, dialect, binary: "skipped", matches, cut: matchesCut(total, request.maxResults) };
  }

  async function readSource(answer: RunSourceAnswer, request: SourceReadRequest): Promise<SourceReadResult> {
    if (answer.kind === "refused") throw new WorkspaceRefusedError(answer.reason, answer.message);
    // Checked before anything is made or spawned.
    if (request.kind === "read") checkSourcePath(request.path);
    if (request.kind === "grep" && request.prefix != null && request.prefix !== "") checkSourcePath(request.prefix, "prefix");
    if (answer.kind === "files") {
      assertScope(answer.projectId);
      return await readKeptFiles(answer.projectId, answer.files, request);
    }
    if (answer.kind === "folder") throw new WorkspaceRefusedError("nothing-to-read", "a run in an empty folder of its own has no source to read.");
    const deadline = now() + provisionTimeoutMs;
    const left = () => remainingBudget(deadline, now);
    // A repository's kept files are not read here: a path names one tree, the repository's.
    const local = localRepository(answer.repo);
    if (local !== undefined) {
      const { repo, at } = await localReadAt(local, answer.baseRef, left);
      return await readAtCommit(repo, at as SourceReadAt & { kind: "repo" }, request, left);
    }
    const remote = checkRemote(answer.repo, allow);
    if ("reason" in remote) throw new WorkspaceRefusedError(remote.reason, remote.message);
    const { repo, at } = await cloneReadAt(remote, left);
    return await readAtCommit(repo, at as SourceReadAt & { kind: "repo" }, request, left);
  }

  async function save(place: WorkspacePlace): Promise<FlushReport> {
    if (place.filesDir === undefined) return EMPTY_REPORT;
    const projection = live.get(place.filesDir);
    if (projection === undefined) {
      throw new Error(
        `the place at ${place.dir} has no live kept files in this process — it was released, ` +
          `or provisioned elsewhere. Provision it again before saving.`,
      );
    }
    if (holders.get(place.filesDir) !== place.holder) {
      throw new Error(
        `the place at ${place.dir} was provisioned again since this handle was made, so its ` +
          `kept files are the newer provision's to save. Not saving them from here.`,
      );
    }
    return await (await projection).flush();
  }

  /** The repositories this host cuts worktrees from: each clone under the root, and each listed repository. */
  function repositories(): string[] {
    const clones = join(root, CLONES_DIR);
    const cloned = existsSync(clones)
      ? readdirSync(clones, { withFileTypes: true })
          .filter((entry) => entry.isDirectory() && entry.name.endsWith(".git"))
          .map((entry) => join(clones, entry.name))
      : [];
    return [...cloned, ...localRepositories];
  }

  /** The worktrees of a local repository marked nested (`NESTED_LAYOUT_MARKER`), by the path git recorded. */
  async function nestedWorktrees(repository: string, timeoutMs: number): Promise<Set<string>> {
    const admin = join(await git(repository, ["rev-parse", "--path-format=absolute", "--git-common-dir"], timeoutMs), "worktrees");
    const marked = new Set<string>();
    if (!existsSync(admin)) return marked;
    for (const entry of readdirSync(admin, { withFileTypes: true })) {
      const own = join(admin, entry.name);
      if (!entry.isDirectory() || !existsSync(join(own, NESTED_LAYOUT_MARKER)) || !existsSync(join(own, "gitdir"))) continue;
      // `gitdir` holds the worktree's `.git` file's path.
      marked.add(resolve(dirname(readFileSync(join(own, "gitdir"), "utf8").trim())));
    }
    return marked;
  }

  async function list(): Promise<readonly ListedWorktree[]> {
    const deadline = now() + provisionTimeoutMs;
    const left = () => remainingBudget(deadline, now);
    const realRoot = existsSync(root) ? realpathSync(root) : root;
    const listed: ListedWorktree[] = [];
    for (const repository of repositories()) {
      if (!existsSync(repository)) continue;
      const porcelain = await git(repository, ["worktree", "list", "--porcelain"], left());
      const marked = localRepositories.has(repository) ? await nestedWorktrees(repository, left()) : new Set<string>();
      for (const block of porcelain.split("\n\n")) {
        const lines = block.split("\n");
        const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
        // A clone under `.clones` is bare and lists itself; it is no one's worktree.
        if (path === undefined || lines.includes("bare")) continue;
        const cwd = existsSync(path) ? realpathSync(path) : path;
        if (!isStrictlyInside(cwd, realRoot)) continue;
        const branchLine = lines.find((line) => line.startsWith("branch "));
        const head = lines.find((line) => line.startsWith("HEAD "))?.slice("HEAD ".length) ?? null;
        // A clone's worktree is always its place's `checkout/`. A listed repository's is the place
        // itself, unless kept files sit beside it (`locate`): then it is `checkout/` next to `project/`.
        // Read from the layout, never the name alone, so a place named "checkout" stays itself.
        // The marker git keeps answers even when the place is gone; the kept files beside it
        // answer for a worktree made before the marker was written.
        const nested =
          !localRepositories.has(repository) ||
          marked.has(resolve(path)) ||
          (basename(cwd) === CHECKOUT_DIR && existsSync(join(dirname(cwd), PROJECT_DIR)));
        const dir = nested ? dirname(cwd) : cwd;
        const dirty = existsSync(cwd)
          ? (await git(cwd, ["status", "--porcelain", "--untracked-files=normal"], left())) !== ""
          : null;
        listed.push({
          place: relative(realRoot, dir).split(sep),
          dir,
          cwd,
          repository,
          branch: branchLine === undefined ? null : branchLine.slice("branch ".length).replace(/^refs\/heads\//, ""),
          head,
          dirty,
        });
      }
    }
    return listed;
  }

  /** The worktree `target` names, among those this host lists. Rejects when it names none. */
  async function listedAt(target: RemoveTarget): Promise<ListedWorktree> {
    const wanted =
      "place" in target
        ? (entry: ListedWorktree) => entry.dir === (existsSync(placeDir(target.place)) ? realpathSync(placeDir(target.place)) : placeDir(target.place))
        : (entry: ListedWorktree) => entry.cwd === (existsSync(target.cwd) ? realpathSync(target.cwd) : resolve(target.cwd));
    const entry = (await list()).find(wanted);
    if (entry === undefined) {
      throw new Error(`no worktree this host holds is at ${"place" in target ? JSON.stringify(target.place) : target.cwd}.`);
    }
    return entry;
  }

  async function startProcess(target: RemoveTarget, name: string): Promise<HostProcess> {
    const declaration = options.processes?.[name];
    if (declaration === undefined) {
      const declared = Object.keys(options.processes ?? {});
      throw new WorkspaceRefusedError(
        "undeclared-process",
        `this host declares no process named "${name}"${declared.length === 0 ? ", and none at all" : ` (it declares ${declared.join(", ")})`}; nothing was started.`,
      );
    }
    const entry = await listedAt(target);
    return await startHostProcess(root, entry, name, declaration);
  }

  /** Whether `git worktree lock` holds the worktree at `cwd` of `repository`, which `git worktree remove` then refuses. */
  async function lockedByGit(repository: string, cwd: string, timeoutMs: number): Promise<boolean> {
    const porcelain = await git(repository, ["worktree", "list", "--porcelain"], timeoutMs);
    const real = (path: string) => (existsSync(path) ? realpathSync(path) : path);
    return porcelain.split("\n\n").some((block) => {
      const lines = block.split("\n");
      const path = lines.find((line) => line.startsWith("worktree "))?.slice("worktree ".length);
      return path !== undefined && real(path) === real(cwd) && lines.some((line) => line === "locked" || line.startsWith("locked "));
    });
  }

  async function remove(target: RemoveTarget, removeOptions: RemoveOptions = {}): Promise<RemovedWorktree> {
    // A listed repository's own checkout is where a live run works, and the user's: never a worktree to remove.
    if ("cwd" in target && [resolve(target.cwd), existsSync(target.cwd) ? realpathSync(target.cwd) : ""].some((path) => localRepositories.has(path))) {
      throw new WorkspaceRefusedError("live-checkout", `${target.cwd} is a repository's own checkout, not a worktree this host made; nothing was removed.`);
    }
    const entry = await listedAt(target);
    const deadline = now() + provisionTimeoutMs;
    const left = () => remainingBudget(deadline, now);
    // The lock a provision of this place holds, so a removal never races one.
    const lockPath = entry.cwd === entry.dir ? `${entry.dir}${LOCAL_LOCK_SUFFIX}` : join(entry.dir, LOCK_SUFFIX);
    const lease = tryAcquireLock(lockPath, HOST_LOCK_BOUNDS, { now });
    if (lease === undefined) {
      throw new WorkspaceRefusedError("place-busy", `${entry.cwd} is being provisioned right now; nothing was removed. Try again once it is ready.`);
    }
    // A run working there holds its in-use lock (`occupyWorktree`) for as long
    // as it works. Taken here, a holder never judged stale, so one that is
    // running is never removed from under it; and refreshed while held, so a
    // run can't judge this one stale and start while the tree goes.
    const use = tryAcquireLock(worktreeLockPath(entry.cwd), { ...HOST_LOCK_BOUNDS, staleAfterMs: Number.MAX_SAFE_INTEGER }, { now });
    if (use === undefined) {
      releaseLock(lease);
      throw new WorkspaceRefusedError(
        "in-use",
        `a run is working in ${entry.cwd}; nothing was removed. Try again once it ends. If nothing runs there, ` +
          `delete ${worktreeLockPath(entry.cwd)}, left by a run that stopped without letting go.`,
      );
    }
    try {
      if (existsSync(entry.cwd)) {
        const changes = await git(entry.cwd, ["status", "--porcelain", "--untracked-files=normal"], left());
        if (changes !== "") {
          const paths = changes.split("\n").slice(0, 5).map((line) => line.slice(3));
          throw new WorkspaceRefusedError(
            "uncommitted-work",
            `${entry.cwd} holds uncommitted or untracked changes (${paths.join(", ")}${changes.split("\n").length > 5 ? ", …" : ""}), ` +
              `which exist nowhere else; nothing was removed. Commit or discard them in it first.`,
          );
        }
      }
      // Read again under the lease: a run that ended between `list()` and here may have moved HEAD.
      const present = existsSync(entry.cwd);
      const branch = present
        ? (await git(entry.cwd, ["symbolic-ref", "--short", "-q", "HEAD"], left()).catch(() => "")) || null
        : entry.branch;
      const head = present ? await git(entry.cwd, ["rev-parse", "HEAD"], left()) : entry.head;
      // A detached HEAD's commits live only in this worktree's HEAD and reflog,
      // which removal deletes: refused like a branch's, unless forced.
      // Checked even when the directory is gone: git still keeps that HEAD, and pruning drops it.
      if (branch === null && head !== null && removeOptions.force !== true) {
        const only = Number(await git(entry.repository, ["rev-list", "--count", head, "--not", "--branches", "--remotes", "--tags"], left()));
        if (only > 0) {
          throw new WorkspaceRefusedError(
            "unique-commits",
            `${entry.cwd} is on a detached HEAD holding ${only} commit${only === 1 ? "" : "s"} no branch, tag or remote holds; ` +
              `nothing was removed. Put ${only === 1 ? "it" : "them"} on a branch first, or remove with force.`,
          );
        }
      }
      if (removeOptions.deleteBranch === true && branch !== null && removeOptions.force !== true) {
        const only = Number(
          await git(
            entry.repository,
            ["rev-list", "--count", `refs/heads/${branch}`, "--not", `--exclude=${branch}`, "--branches", "--remotes"],
            left(),
          ),
        );
        if (only > 0) {
          throw new WorkspaceRefusedError(
            "unique-commits",
            `branch "${branch}" holds ${only} commit${only === 1 ? "" : "s"} no other branch or remote holds; ` +
              `nothing was removed. Push or merge ${only === 1 ? "it" : "them"}, or delete the branch with force.`,
          );
        }
      }
      if (removeOptions.confirm !== undefined && !(await removeOptions.confirm({ branch, head }))) {
        throw new WorkspaceRefusedError("still-needed", `${entry.cwd} is needed again; nothing was removed.`);
      }
      // Git refuses a locked worktree, and by then the processes below would already be stopped.
      if (await lockedByGit(entry.repository, entry.cwd, left())) {
        throw new WorkspaceRefusedError(
          "locked",
          `${entry.cwd} is locked (\`git worktree lock\`); nothing was removed and no process in it was stopped. Unlock it with \`git worktree unlock\` to remove it.`,
        );
      }
      // Every check passed: the processes the host runs there stop first (SIGTERM, then
      // SIGKILL), so none is left serving from a directory that is gone.
      await stopHostProcesses(root, entry.cwd);
      // With its directory gone, `remove` drops only this worktree's metadata;
      // `prune` would drop every missing worktree's, and any detached HEAD with it.
      await git(entry.repository, ["worktree", "remove", entry.cwd], left());
      // The name is free again once its worktree is gone (`reserve`).
      rmSync(`${entry.dir}${HOLDER_SUFFIX}`, { force: true });
      let branchDeleted = false;
      if (removeOptions.deleteBranch === true && branch !== null) {
        await git(entry.repository, ["branch", "-D", branch], left());
        branchDeleted = true;
      }
      if (removeOptions.worktrees !== undefined) {
        await markWorktreeRemoved(removeOptions.worktrees, worktreeKey(hostId(), "place" in target ? target.place : entry.place));
      }
      // Still under the locks: a new run in this directory would keep its state at the same paths.
      const leftBehind: LeftBehind[] = [];
      for (const hook of removeOptions.keepHarnessState === true ? [] : (options.onRemoved ?? [])) {
        try {
          leftBehind.push(...(await hook({ cwd: entry.cwd })));
        } catch (error) {
          leftBehind.push({ path: entry.cwd, reason: `a removal hook failed: ${(error as Error).message ?? String(error)}` });
        }
      }
      return { cwd: entry.cwd, branch, branchDeleted, leftBehind };
    } finally {
      releaseLock(use);
      releaseLock(lease);
    }
  }

  async function attach(
    target: { place: readonly string[] },
    attachOptions: { worktrees: WorktreeCollection; by: WorktreeOwner },
  ): Promise<string | null> {
    const key = worktreeKey(hostId(), target.place);
    return (await attachToWorktree(attachOptions.worktrees, key, attachOptions.by)) ? key : null;
  }

  /**
   * The listed repository `cwd` is a worktree of, or a `land-unsupported`
   * refusal saying why there is none. The one check `land` and `landWays` share.
   */
  async function listedRepositoryOf(cwd: string): Promise<string> {
    const common = async (dir: string) =>
      realpathSync(await git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"], GIT_TIMEOUT_MS));
    let runCommon: string;
    try {
      runCommon = await common(cwd);
    } catch (error) {
      throw new WorkspaceRefusedError("land-unsupported", `${cwd} is not a git checkout this host can land: ${firstLine(error)}.`);
    }
    for (const repo of localRepositories) {
      const listed = await common(repo).catch(() => undefined);
      if (listed === runCommon) return repo;
    }
    throw new WorkspaceRefusedError(
      "land-unsupported",
      `${cwd} is not a worktree of a repository listed in localRepositories, so this host can't push or merge it.`,
    );
  }

  const landHost = (repo: string) => ({ repo, pins: fetchPins.get(repo), env, remotePass, pullRequestRepo: options.pullRequestRepo, pullRequestsAs: options.pullRequestsAs });

  /** `WorkspaceHost.land`: the run's checkout must be a worktree of a listed repository. */
  async function land(target: LandTarget, request: LandRequest): Promise<Landed> {
    return await landRun(landHost(await listedRepositoryOf(target.cwd)), target, request);
  }

  /** `WorkspaceHost.landWays`: none where `land` would refuse as `land-unsupported`. */
  async function ways(target: LandTarget): Promise<Array<LandRequest["kind"]>> {
    const repo = await listedRepositoryOf(target.cwd).catch(() => undefined);
    return repo === undefined ? [] : await landWays(landHost(repo), target);
  }

  /** `WorkspaceHost.existingPullRequest`: none where `land` would refuse as `land-unsupported`. */
  async function existing(target: LandTarget): Promise<ExistingPullRequest | null> {
    const repo = await listedRepositoryOf(target.cwd).catch(() => undefined);
    return repo === undefined ? null : await existingPullRequest(landHost(repo), target);
  }

  /** `WorkspaceHost.pullRequestRepository`: none where `land` would refuse as `land-unsupported`. */
  async function repositoryFor(
    target: Pick<LandTarget, "cwd" | "baseRef"> & { readonly remote?: string | null },
  ): Promise<string | undefined> {
    const repo = await listedRepositoryOf(target.cwd).catch(() => undefined);
    if (repo !== undefined) return await pullRequestRepository(landHost(repo), target);
    // A clone of a remote: the record's remote, never the clone's config, which its worktrees share with the run.
    if (target.remote == null) return undefined;
    const remote = checkRemote(target.remote, allow);
    if ("reason" in remote) return undefined;
    try {
      const common = async (dir: string) =>
        realpathSync(await git(dir, ["rev-parse", "--path-format=absolute", "--git-common-dir"], GIT_TIMEOUT_MS));
      const clone = join(root, CLONES_DIR, `${remote.cloneKey}.git`);
      if ((await common(target.cwd)) !== (await common(clone))) return undefined;
    } catch {
      return undefined;
    }
    return (options.pullRequestRepo ?? repoOf)(target.remote);
  }

  /** The listed repository `asked` names, its one GitHub remote, and how `gh` reads it: as the account it is pushed as, which may be the only one here that can see it. */
  function gitHubRepositoryOf(asked: string, number: number, gh: string | undefined) {
    const unsupported = (why: string) => new WorkspaceRefusedError("pull-request-unsupported", `A run can't start on pull request #${number}: ${why}.`);
    const repo = localRepository(asked);
    if (repo === undefined) throw unsupported(`${redactRemote(asked)} isn't a repository listed on this machine`);
    const pins = fetchPins.get(repo);
    const remoteName = singleRemote(pins);
    const named = remoteName === undefined ? undefined : (options.pullRequestRepo ?? repoOf)(pins!.remotes.get(remoteName)!);
    if (remoteName === undefined || named === undefined) throw unsupported(`${repo} had no single GitHub remote when the host started`);
    const [forge, owner, name] = named.split("/") as [string, string, string];
    const { GH_TOKEN: token } = ghTokenOf(options, named);
    return { unsupported, remoteName, forge, repository: `${owner}/${name}`, as: { cwd: repo, host: forge, ...(token === undefined ? {} : { token }), ...(gh === undefined ? {} : { gh }) } };
  }

  /** `WorkspaceHost.openedPullRequest`. */
  async function openedPullRequest(asked: string, number: number, { gh }: { readonly gh?: string } = {}): Promise<boolean> {
    const { repository, as } = gitHubRepositoryOf(asked, number, gh);
    const [{ author }, login] = await Promise.all([readPullRequest({ ...as, number, repository }), gitHubLogin(as)]);
    return author?.toLowerCase() === login.toLowerCase();
  }

  /** `WorkspaceHost.pullRequestStart`. */
  async function pullRequestStart(asked: string, number: number, { gh }: { readonly gh?: string } = {}): Promise<PullRequestStart> {
    const { unsupported, remoteName, forge, repository, as } = gitHubRepositoryOf(asked, number, gh);
    const read = await readPullRequest({ ...as, number, repository });
    if (read.merged || read.state !== "open") {
      throw new WorkspaceRefusedError("pull-request-gone", `Pull request #${number} is ${read.merged ? "merged" : "closed"}, so no run can start on it.`);
    }
    if (read.branch === null || read.headRepository?.toLowerCase() !== repository.toLowerCase()) {
      throw unsupported("it is open from another repository, where this host can't push");
    }
    // A run is told this name in the command that pushes there, and git allows ones a shell would run (`fix$(id)`).
    if (!/^[\w.\/@+=,%#-]+$/.test(read.branch)) throw unsupported("its branch name has characters a shell could run");
    return { number, url: read.url ?? `https://${forge}/${repository}/pull/${number}`, branch: read.branch, baseRef: `${remoteName}/${read.branch}` };
  }

  /** Each listed repository's remote default branch, once read: stable for the host's life, so asked once. */
  const defaultBranches = new Map<string, string>();

  /** `WorkspaceHost.baseTip`: the fetched commit `localBase` would compare, and never the local one. */
  async function baseTip(target: Pick<LandTarget, "cwd" | "baseRef"> & { readonly baseBranch?: string | null }): Promise<string | undefined> {
    const repo = await listedRepositoryOf(target.cwd).catch(() => undefined);
    if (repo === undefined) return undefined;
    const deadline = now() + provisionTimeoutMs;
    const left = () => remainingBudget(deadline, now);
    const named = target.baseBranch ?? target.baseRef;
    if (named == null) return undefined;
    try {
      // The branch the base named at the cut, when it has an upstream to fetch.
      const tip = named === "HEAD" ? undefined : await branchTip(repo, named, left);
      if (tip !== undefined || target.baseRef !== "HEAD") return tip;
      // A base named only as `HEAD` is whichever branch the repository is on now, which someone can switch mid-run, and
      // the branch it was on at the cut may be local-only (a preview branch): read it as the remote's default branch
      // instead, where a pull request from the run's branch is usually opened. A read that would hide a change landing
      // onto the cut's branch still makes keeps the cut (`effectiveCut`).
      const pins = fetchPins.get(repo);
      let base = defaultBranches.get(repo);
      if (base === undefined && pins !== undefined) {
        base = await pinnedDefaultBranch(pins, repo, { timeoutMs: left(), pass: remotePass });
        if (base !== undefined) defaultBranches.set(repo, base);
      }
      return base === undefined ? undefined : await branchTip(repo, base, left);
    } catch {
      return undefined;
    }
  }

  /** The fetched tip of `base`, a branch of `repo` or a remote's: its pinned upstream's, or `undefined` when it has none. */
  async function branchTip(repo: string, base: string, left: () => number): Promise<string | undefined> {
    const remoteBranch = await pinnedRemoteBranch(repo, base, left);
    if (remoteBranch !== undefined) return (await fetchPinned(repo, base, remoteBranch, left))?.commit;
    const full = await git(repo, ["rev-parse", "--symbolic-full-name", base], left());
    // Only the branch named itself: never another spelling (`@`) of whichever one the repository is on.
    if (!full.startsWith("refs/heads/") || (full !== base && full !== `refs/heads/${base}`)) return undefined;
    return (await fetchUpstream(repo, base, full, left))?.commit;
  }

  async function recordCheckout(
    target: { place: readonly string[]; baseRef?: string | null; baseBranch?: string | null; baseTip?: string },
    recordOptions: { worktrees: WorktreeCollection; by?: WorktreeOwner },
  ): Promise<CheckoutSnapshot | null> {
    const key = worktreeKey(hostId(), target.place);
    const row = (await recordOptions.worktrees.getOptional(key))?.state;
    if (row === undefined) return null;
    const at = now();
    const path = row.path;
    if (path === null || !existsSync(path)) {
      const gone: CheckoutSnapshot = { present: false, at };
      await recordWorktreeCheckout(recordOptions.worktrees, key, gone, recordOptions.by);
      return gone;
    }
    const branch = await checkedOutBranch(path);
    let commits: number | null = null;
    if (row.baseCommit !== null) {
      const baseRef = target.baseRef ?? null;
      // A tip can only take the base's commits out of the count (`effectiveCut`), so a handed one is safe.
      const tip =
        target.baseTip ?? (baseRef === null ? undefined : await baseTip({ cwd: path, baseRef, baseBranch: target.baseBranch ?? null }));
      const cut = await effectiveCut(path, row.baseCommit, tip ?? null);
      // With a cut, the reader counts from it (and the recorded cut) alone; the name only says there is a base.
      const read = await readRunCommits(path, baseRef ?? "HEAD", cut, { cut: row.baseCommit });
      // Unknown, never 0.
      commits = read.verified ? read.count : null;
    }
    const read: CheckoutSnapshot = { present: true, branch, commits, at };
    await recordWorktreeCheckout(recordOptions.worktrees, key, read, recordOptions.by);
    return read;
  }

  async function checkRepository(repository: string, options: { ignored?: IgnoredDirectory } = {}): Promise<RepositoryCheckResult> {
    // Listed exactly as a provision matches it (`localRepository`), so the two can't disagree on `how`.
    const listed = localRepository(repository);
    let folder: string;
    if (listed !== undefined) folder = listed;
    else {
      const remote = checkRemote(repository, allow);
      if ("reason" in remote) return { usable: false, problem: remote.message };
      // A network remote is not reached here (see the method's doc).
      if (remote.scheme !== "file") return { usable: true, how: "clone" };
      const path = repository.startsWith("file://") ? fileUrlPath(repository) : repository;
      if (path === undefined) return { usable: false, problem: `${repository} names no folder on this machine.` };
      folder = path;
    }
    const how = listed !== undefined ? "worktree" : "clone";
    if (!existsSync(folder)) return { usable: false, problem: `there is no folder at ${folder} on this machine.` };
    const left = () => provisionTimeoutMs;
    // Nothing the repository's config names is run while it is read (`git`).
    const read = (cwd: string, args: string[]) => git(cwd, args, left());
    const notRepository = { usable: false, problem: `${folder} is not a git repository. Run \`git init\` there, or name a repository's folder.` } as const;
    let workTree: string | undefined;
    try {
      workTree = await read(folder, ["rev-parse", "--show-toplevel"]);
    } catch {
      // A bare repository has no working tree, but a clone of one does: an unlisted one is checked through its commit.
      let bare = false;
      try {
        bare = (await read(folder, ["rev-parse", "--is-bare-repository"])) === "true";
      } catch {
        return notRepository;
      }
      if (!bare || listed !== undefined) return notRepository;
    }
    // A clone reads the folder it is given, never the repository around it.
    if (how === "clone" && workTree !== undefined && realpathSync(workTree) !== realpathSync(folder)) {
      return { usable: false, problem: `${folder} is inside the repository at ${workTree}, and a clone needs the repository's own folder. Name ${workTree}.` };
    }
    const repo = workTree ?? folder;
    try {
      await read(repo, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
    } catch {
      return { usable: false, problem: `${repo} has no commit yet, and a coding run's checkout is cut from one. Commit its files first.` };
    }
    // A clone starts from the default branch its source's HEAD names, as a provision reads it.
    if (how === "clone") {
      const head = await read(repo, ["symbolic-ref", "--quiet", "HEAD"]).catch(() => "");
      if (!head.startsWith("refs/heads/")) {
        return { usable: false, problem: `${repo} has no default branch: its HEAD is detached. Check out a branch there.` };
      }
    }
    if (options.ignored !== undefined) {
      const problem = await committedIgnoredProblem(repo, options.ignored, { left });
      if (problem !== undefined) {
        // Only to choose the sentence: the working tree may be fixed already, and then what is missing is the commit.
        // The host's rule is counted there too, through an excludes file of its own, never written to the repository.
        const uncommitted = workTree !== undefined && (await workingTreeIgnores(workTree, options.ignored, left));
        return {
          usable: false,
          problem: uncommitted
            ? `${repo} ignores "${options.ignored.dir}" only in uncommitted changes. A coding run's checkout is cut from the last commit, which doesn't. Commit the .gitignore change.`
            : problem,
        };
      }
    }
    return { usable: true, how };
  }

  /** Whether `workTree` as it stands ignores `ignored.dir`, counting the host's rule. */
  async function workingTreeIgnores(workTree: string, ignored: IgnoredDirectory, left: () => number): Promise<boolean> {
    const scratch = mkdtempSync(join(tmpdir(), "fsdev-check-"));
    try {
      const excludes = join(scratch, "exclude");
      writeFileSync(excludes, `${ignored.rule}\n`);
      return (await ignoredProblem(workTree, ignored, (args) => git(workTree, ["-c", `core.excludesFile=${excludes}`, ...args], left()))) === undefined;
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  /**
   * `ignoredProblem` on the tree a run's checkout gets: the last commit's,
   * not the working tree's. The commit's .gitignore files are written to a
   * scratch folder under a scratch index, and the same check runs there, so
   * an uncommitted rule (or an uncommitted removal of one) doesn't count.
   * It runs against an empty git directory whose `info/exclude` holds only
   * `ignored.rule`: the line a provision writes into the checkout's common
   * git directory, so the check counts it without writing to the repository.
   */
  async function committedIgnoredProblem(
    repo: string,
    ignored: IgnoredDirectory,
    { left }: { left: () => number },
  ): Promise<string | undefined> {
    const gitDir = await git(repo, ["rev-parse", "--absolute-git-dir"], left());
    const scratch = mkdtempSync(join(tmpdir(), "fsdev-check-"));
    const tree = join(scratch, "tree");
    mkdirSync(tree);
    const inScratch = (dir: string) => async (args: string[]) => {
      const { stdout } = await hostGit([`--git-dir=${dir}`, `--work-tree=${tree}`, ...args], {
        cwd: tree,
        timeoutMs: left(),
        env: { ...env, GIT_INDEX_FILE: join(scratch, "index") },
      });
      return stdout.trim();
    };
    const source = inScratch(gitDir);
    try {
      await source(["read-tree", "HEAD"]);
      // Each committed .gitignore is written from its raw blob: a checkout would run any filter the source configures.
      const entries = (await source(["ls-files", "-s", "-z", "--", ":(glob)**/.gitignore"])).split("\0").filter((line) => line !== "");
      for (const entry of entries) {
        const [meta, path] = entry.split("\t") as [string, string];
        const [mode, blob] = meta.split(" ") as [string, string];
        if (mode !== "100644" && mode !== "100755") continue;
        const { stdout } = await hostGit([`--git-dir=${gitDir}`, "cat-file", "blob", blob], { cwd: tree, timeoutMs: left(), env });
        mkdirSync(dirname(join(tree, path)), { recursive: true });
        writeFileSync(join(tree, path), stdout);
      }
      const empty = join(scratch, "git");
      await git(scratch, ["init", "-q", "--bare", empty], left());
      mkdirSync(join(empty, "info"), { recursive: true });
      writeFileSync(join(empty, "info", "exclude"), `${ignored.rule}\n`);
      const checked = inScratch(empty);
      // `repo` names the repository in the sentence; the git calls read the scratch tree and index.
      return await ignoredProblem(repo, ignored, checked);
    } finally {
      rmSync(scratch, { recursive: true, force: true });
    }
  }

  return {
    root,
    source: options.source,
    provisionTimeoutMs,
    locate,
    reserve,
    provision,
    checkRepository,
    save,
    hostId,
    holds,
    list,
    remove,
    startProcess,
    async stopProcess(target, name) {
      return (await stopHostProcesses(root, (await listedAt(target)).cwd, name)).length > 0;
    },
    async processes(target) {
      return await hostProcesses(root, target === undefined ? undefined : existsSync(target.cwd) ? realpathSync(target.cwd) : resolve(target.cwd));
    },
    attach,
    recordCheckout,
    land,
    landWays: ways,
    existingPullRequest: existing,
    pullRequestRepository: repositoryFor,
    baseTip,
    pullRequestStart,
    openedPullRequest,
    async checkpoint(place, recorded) {
      const holding = place.holding;
      if (heldWork === undefined || holding === undefined || place.kind !== "repo") return null;
      const deadline = now() + provisionTimeoutMs;
      return await locked(join(place.dir, LOCK_SUFFIX), deadline, async () => {
        const g = heldGit(() => remainingBudget(deadline, now));
        const scratch = scratchDir();
        try {
          const snap = await snapshotWorkingTree(g, place.cwd, scratch);
          const common = {
            base: holding.base,
            head: snap.head,
            snapshot: snap.snapshot,
            key: `${holding.keyPrefix}${snap.snapshot}.pack`,
            skipped: snap.skipped,
          };
          // The same snapshot is the same key: putting it again would rewrite
          // the live pack, and the caller's drop of "the previous key" would
          // then delete it.
          if (recorded != null && recorded.snapshot === snap.snapshot) {
            return { ...common, sha256: recorded.sha256, bytes: recorded.bytes, unchanged: true };
          }
          const pack = await packFromBase(g, place.cwd, holding.base, snap.snapshot, scratch);
          await heldWork.put(common.key, pack);
          return { ...common, sha256: sha256(pack), bytes: pack.byteLength, unchanged: false };
        } finally {
          rmSync(scratch, { recursive: true, force: true });
        }
      });
    },
    async dropHeld(place, key) {
      const holding = place.holding;
      if (heldWork === undefined || holding === undefined) {
        throw new Error(`holding does not apply to the place at ${place.dir}, so it has no held work to drop.`);
      }
      const rest = key.slice(holding.keyPrefix.length);
      if (!key.startsWith(holding.keyPrefix) || rest === "" || rest.includes("/")) {
        throw new Error(`refusing to drop ${key}: it is not a held pack of the place at ${place.dir}.`);
      }
      await heldWork.delete(key);
    },
    readSource,
    async restore() {},
    async release(place) {
      if (place.filesDir === undefined || holders.get(place.filesDir) !== place.holder) return;
      live.delete(place.filesDir);
      holders.delete(place.filesDir);
    },
  };
}

/**
 * Whether `git grep` refused `pattern` because it doesn't compile: git exits
 * 128 naming the pattern (`fatal: -e option, '<pattern>': <why>`) before it
 * reads a file, so nothing was searched.
 */
function notCompiled(error: unknown, pattern: string): boolean {
  const { code, stderr } = (error ?? {}) as { code?: unknown; stderr?: unknown };
  return code === 128 && typeof stderr === "string" && stderr.includes(`-e option, '${pattern}': `);
}

/** The file beside a clone that says when it was last fetched. */
export function fetchedFile(clone: string): string {
  return `${clone.replace(/\.git$/, "")}${FETCHED_SUFFIX}`;
}

/** Whether `commit` is a commit in the repository at `cwd`. A probe that failed is raised, never read as no. */
async function hasCommit(g: Git, cwd: string, commit: string): Promise<boolean> {
  try {
    await g(cwd, ["rev-parse", "--verify", "--quiet", `${commit}^{commit}`]);
    return true;
  } catch (error) {
    if (gitAnsweredNo(error)) return false;
    throw error;
  }
}

/** The folder a `file://` URL names, or `undefined` for one that names none. */
function fileUrlPath(url: string): string | undefined {
  try {
    return fileURLToPath(url);
  } catch {
    return undefined;
  }
}

/** The remote could not be read; say which one, and never with a credential. */
function unreadable(remote: AllowedRemote, error: unknown): WorkspaceRefusedError {
  if (error instanceof WorkspaceRefusedError) return error;
  const shown = redactRemote(remote.url);
  const detail = String((error as { stderr?: unknown })?.stderr ?? (error as Error)?.message ?? error)
    .split("\n")
    .find((line) => line.trim() !== "")
    ?.trim();
  return new WorkspaceRefusedError(
    "remote-unreadable",
    `the remote "${shown}" could not be read${detail ? `: ${detail}` : ""}.`,
  );
}

/**
 * A branch name this host will hand to git: nothing git would read as an
 * option, and none of the spellings a ref refuses. Git checks the rest.
 */
function isPlainBranch(branch: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(branch) &&
    !/\.\.|\/\/|\/\.|\.lock$|\.lock\/|\/$|\.$/.test(branch)
  );
}

/**
 * `place`, with every path under `hidden` left out of its listing, so a flush
 * never sees those files and never saves them. Reads and writes pass through.
 */
function leavingOut(place: Place, hidden: string | undefined): Place {
  if (hidden === undefined) return place;
  return {
    read: (path) => place.read(path),
    write: (path, content) => place.write(path, content),
    list: async (prefixes) => (await place.list(prefixes)).filter((path) => !path.startsWith(hidden)),
  };
}
