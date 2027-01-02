/**
 * The run's own checkout: where it is (derived from the durable task), how it is
 * made (by the workspace host, `@flow-state-dev/workspace`), and who holds it.
 *
 * The path is derived, not read back: a stored path can be missing, and a retry
 * would then start from an empty directory instead of the last attempt's work.
 * `issue` and `phase` come from the task's typed `input`, which the model-facing
 * `updateTask` tool cannot reach, and are checked before they reach a path.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { createHash } from "node:crypto";
import { basename, resolve, sep } from "node:path";
import {
  acquireLock,
  encodeSegment,
  refreshLock,
  releaseLock,
  tenantSegment,
  WorkspaceRefusedError,
  WORKTREES,
  worktreeLockPath,
  type IgnoredDirectory,
  type LockHolder,
  type WorktreeCollection,
  type WorkspaceHost,
  type WorkspacePlace,
  type RunSourceAnswer,
} from "@flow-state-dev/workspace";
import { holdsLock } from "@flow-state-dev/workspace/internal";
import { ASK_MARKER_DIR, isAskMarkerPath } from "./ask";
import { REPLY_DIR } from "./replies";
import { RUN_FILES_DIR, RUN_FILES_EXCLUDE_RULE } from "./run-files";
import { oldLayoutProblem } from "@flow-state-dev/core/flow-state-dir";
import { DERIVED_IDENTITY, LOCK_SUFFIX, OWNED_SEGMENT } from "./identity";

export { isStrictlyInside } from "@flow-state-dev/workspace";

/** One provisioned checkout. */
export interface Checkout {
  path: string;
  branch: string;
  /** True when this attempt created it, false when it inherited the last one's. */
  created: boolean;
}

/*
 * Every string this module derives (a task id, a board id, a directory, a
 * branch) must be injective over its components, so `("a-b", "c")` and
 * `("a", "b-c")` never share one, and safe as both a path and a git ref, so a bad
 * value is refused before it costs a retry. Names we issue are validated against
 * `OWNED_SEGMENT`; user and tenant ids are encoded by {@link encodeSegment}.
 */

/**
 * How long one of our own segments may be. A filesystem refuses a name at 256
 * bytes, so an unbounded one fails inside git after the claim, once per retry.
 */
const MAX_OWNED_SEGMENT = 64;

/**
 * The frame between segments. No validated or encoded segment contains `--`,
 * so the join is injective; a single `-` appears in our own issue keys.
 */
const IDENTITY_DELIMITER = "--";

/**
 * Check one of our own segments and return its canonical form, which every
 * derivation must use: on a case-insensitive filesystem `Implement` and
 * `implement` are one directory.
 *
 * @throws When the value is not a usable segment, naming it.
 */
export function assertSafeSegment(label: string, value: string): string {
  if (!OWNED_SEGMENT.test(value) || value.length > MAX_OWNED_SEGMENT) {
    throw new Error(
      `[harness-manager] ${label} "${value}" is not a usable identity segment — ` +
        `at most ${MAX_OWNED_SEGMENT} letters and digits, separated by single \`-\` or ` +
        `\`_\`. No dots (a git ref may not end in "." or ".lock"), no ` +
        `"${IDENTITY_DELIMITER}" (it is the component frame), nothing that could climb out ` +
        `of a directory, and nothing long enough to overflow a filesystem component.`,
    );
  }
  return canonicalSegment(value);
}

/** Hex characters of a {@link hashKeySegment} (64 bits). */
const KEY_HASH_LENGTH = 16;

/** A key segment naming `text` by its hash, so any text fits the key grammar. */
export function hashKeySegment(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, KEY_HASH_LENGTH);
}

/**
 * Join identity components into one string, injectively. Every component,
 * a literal prefix included, must be free of `--`.
 */
export function joinIdentity(...parts: string[]): string {
  return parts.join(IDENTITY_DELIMITER);
}

/**
 * Check a finished identity (a board collection id, say) used whole as one path
 * segment or ref component, and return its canonical form. Unlike
 * {@link assertSafeSegment} it may contain the `--` frame.
 *
 * @throws When a path or a git ref would refuse the value, naming it.
 */
export function assertDerivedIdentity(label: string, value: string): string {
  if (!DERIVED_IDENTITY.test(value) || LOCK_SUFFIX.test(value)) {
    throw new Error(
      `[harness-manager] ${label} "${value}" is not a usable identity segment — ` +
        `letters and digits, separated by \`-\`, \`_\` or a single \`.\`. No leading, ` +
        `trailing or repeated dot and no ".lock" ending (a git ref refuses each), and ` +
        `nothing that could climb out of a directory.`,
    );
  }
  return canonicalSegment(value);
}

/**
 * The canonical form of an owned segment: the fold, without the grammar check,
 * so a caller's filter that could never be valid matches nothing instead of
 * throwing. Anything compared with a derived identity must go through it.
 */
export function canonicalSegment(value: string): string {
  return value.toLowerCase();
}

/**
 * Whether two spellings name the same owned segment: `implement` and `IMPLEMENT` are one
 * task, checkout and branch.
 */
export function sameSegment(a: string, b: string): boolean {
  return canonicalSegment(a) === canonicalSegment(b);
}

/**
 * Who a run belongs to. Every field comes from the request's resolved identity,
 * never from anything a caller supplies in a body.
 */
export interface RunPrincipal {
  /** The authenticated user. */
  userId: string;
  /**
   * The organization the request was admitted under. Without it, one person's
   * runs in two organizations would share a tree.
   */
  orgId: string;
  /** The tenant, on a multi-tenant deployment. */
  tenantId?: string;
}

/**
 * The principal's segments, validated, in path order. An isolation boundary:
 * the filesystem and git are not partitioned by principal, so without them two
 * users seeding one issue-phase would share a tree and a branch. The
 * organization is its own segment because the tenant is optional and comes from
 * a header.
 */
function principalSegments(location: RunLocation): string[] {
  const { principal } = location;
  return [tenantSegment(principal.tenantId), encodeSegment(principal.orgId), encodeSegment(principal.userId)];
}

// Re-exported for `./checkout` and this package's tests.
export { encodeSegment, tenantSegment };

/** Everything that makes one run's state distinct from another's. */
export interface RunLocation {
  principal: RunPrincipal;
  /**
   * The board's collection identity. Without it, two epics driving the same
   * issue-phase share a run topic, checkout and branch.
   */
  epic: string;
  issue: string;
  phase: string;
  /**
   * The tracker issue the run's task names, on a board where {@link issue} is
   * the row's own id. It leads the run's name. {@link locationFor} leaves it off
   * for a run whose record names the branch without it.
   */
  trackerIssue?: string;
  /** The task's title as filed, which the run's name is a slug of ({@link runName}). */
  title?: string;
  /**
   * The slug the run's record names, kept whatever the title says now. Set by
   * {@link locationFor}.
   */
  slug?: string;
  /**
   * Which free spelling of the name the run took ({@link freeRunLocation}):
   * absent for the first, 1 for `-2`, and so on. Read back from the record.
   */
  bump?: number;
  /**
   * What the run's branch starts with, such as `workstation/`. Default
   * {@link DEFAULT_BRANCH_PREFIX}. Not part of the run's identity.
   */
  branchPrefix?: string;
}

/** How long a run name's slug may be. */
const MAX_NAME_SLUG = 32;

/** Hex characters of a run name's suffix. */
const NAME_HASH_LENGTH = 6;

/** What a run's branch starts with when its app names no prefix of its own. */
const DEFAULT_BRANCH_PREFIX = "fsd/";

/** How long a branch prefix may be, so a run's ref stays short. */
const MAX_BRANCH_PREFIX = 32;

/** A branch prefix: lower-case segments of letters and digits with single `-` or `_`, each ending in `/`. */
const BRANCH_PREFIX_PATTERN = /^(?:[a-z0-9]+(?:[-_][a-z0-9]+)*\/)+$/;

/**
 * `prefix` when it can lead a run's branch: lower-case letters and digits,
 * single `-` or `_`, `/` between segments and at the end (`workstation/`), at
 * most 32 characters.
 *
 * @throws When it can't, naming the value.
 */
export function assertBranchPrefix(prefix: string): string {
  if (prefix.length > MAX_BRANCH_PREFIX || !BRANCH_PREFIX_PATTERN.test(prefix)) {
    throw new Error(
      `[harness-manager] branchPrefix ${JSON.stringify(prefix)} can't lead a branch: use lower-case letters and ` +
        `digits with single "-" or "_", end it with "/" (such as "workstation/"), and keep it to ${MAX_BRANCH_PREFIX} characters.`,
    );
  }
  return prefix;
}

/** A run's name as a branch carries it: a slug, 6 hex, and an optional bump. */
const RUN_NAME = /^([a-z0-9]+(?:-[a-z0-9]+)*)-([0-9a-f]{6})(?:-([2-9]|[1-9][0-9]+))?$/;

/**
 * A slug of `text`: lower-case letters and digits, single dashes, at most 32,
 * cut at a word's end when a word ends past the first half.
 */
function slugOf(text: string): string {
  const whole = text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  if (whole.length <= MAX_NAME_SLUG) return whole;
  const cut = whole.slice(0, MAX_NAME_SLUG + 1);
  const end = cut.lastIndexOf("-");
  return (end > MAX_NAME_SLUG / 2 ? cut.slice(0, end) : cut.slice(0, MAX_NAME_SLUG)).replace(/-+$/g, "");
}

/**
 * The hex that keeps two runs' names apart. Six hex can collide;
 * {@link freeRunLocation} turns a collision into a bump.
 */
function nameHash(location: RunLocation): string {
  return runIdentityKey(location).slice(0, NAME_HASH_LENGTH);
}

/**
 * The whole digest a run's name hash is cut from: the same for every attempt of
 * one run. A host's `reserve` records it as a name's holder, so two runs whose
 * 6 hex collide still tell each other apart.
 */
export function runIdentityKey(location: RunLocation): string {
  const identity = [
    ...locationSegments(location),
    issuePhaseSegment(location),
    location.trackerIssue === undefined ? "i0" : `i1${assertSafeSegment("issue", location.trackerIssue)}`,
  ];
  return createHash("sha256").update(joinIdentity(...identity), "utf8").digest("hex");
}

/**
 * A run's name: a slug of the task's title (or of its issue-phase), led by the
 * tracker issue when the task names one, then 6 hex of its identity, then
 * `-<n>` when it was bumped. At most 81 bytes as `refs/heads/<prefix><name>`.
 */
export function runName(location: RunLocation): string {
  // The tracker issue leads, so a pull request from the branch links to it.
  const subject = slugOf(location.title ?? "") || slugOf(issuePhaseSegment(location)) || "run";
  const slug =
    location.slug ?? (location.trackerIssue === undefined ? subject : slugOf(`${location.trackerIssue}-${subject}`));
  const bump = location.bump === undefined || location.bump < 1 ? "" : `-${location.bump + 1}`;
  return `${slug}-${nameHash(location)}${bump}`;
}

/** How many spellings {@link freeRunLocation} tries before it refuses. */
const MAX_NAME_BUMPS = 8;

/**
 * The location a new run takes: its derived name, or the first bumped one
 * (`-2`, `-3`, …) that `reserve` holds for this run. `reserve` must be atomic,
 * and name its holder so a run that crashed before recording its branch takes
 * the same name again. A run whose record names a branch is found with
 * {@link locationFor} instead.
 *
 * @throws When every spelling tried is taken.
 */
export async function freeRunLocation(
  location: RunLocation,
  reserve: (candidate: RunLocation) => Promise<boolean>,
): Promise<RunLocation> {
  for (let bump = 0; bump < MAX_NAME_BUMPS; bump++) {
    const candidate: RunLocation = bump === 0 ? location : { ...location, bump };
    if (await reserve(candidate)) return candidate;
  }
  throw new Error(
    `[harness-manager] every name tried for this run, from "${runName(location)}", is held by ` +
      `another run or is already a worktree or a branch in the repository. Remove the stale ones and try again.`,
  );
}

/** What partitions one run's state from every other run's: principal first, then epic. */
function locationSegments(location: RunLocation): string[] {
  return [
    ...principalSegments(location),
    // Arrives already joined, so it is checked as a finished identity.
    assertDerivedIdentity("epic", location.epic),
  ];
}

/**
 * The location a run works at, given the branch its record names: the record's
 * own slug, bump and prefix, so a retitle or a new app prefix never moves the
 * tree. A recorded branch that is not this run's name is ignored. Pass only a
 * branch from the user-scoped run record, which is kept per user and
 * organization.
 */
export function locationFor(
  location: Omit<RunLocation, "bump" | "slug">,
  recordedBranch: string | null | undefined,
): RunLocation {
  if (recordedBranch == null) return location;
  const cut = recordedBranch.lastIndexOf("/") + 1;
  const named = cut > 0 ? RUN_NAME.exec(recordedBranch.slice(cut)) : null;
  if (named !== null) {
    const kept: RunLocation = {
      ...location,
      branchPrefix: recordedBranch.slice(0, cut),
      slug: named[1]!,
      ...(named[3] !== undefined ? { bump: Number(named[3]) - 1 } : {}),
    };
    // The slug is the record's own, so only the hex has to agree: with the
    // tracker issue, or without it for a run recorded before it named one.
    if (branchFor(kept) === recordedBranch) return kept;
    const { trackerIssue: _tracked, ...untracked } = kept;
    if (location.trackerIssue !== undefined && branchFor(untracked) === recordedBranch) return untracked;
  }
  return location;
}

/** The issue-phase leaf, shared by the path, the branch, and the board task id. */
function issuePhaseSegment(location: RunLocation): string {
  return harnessTaskId(location.issue, location.phase);
}

/**
 * This run's checkout directory. Pass an absolute `root`: nothing here checks it, and the path is
 * used from two working directories, the dispatcher's and the source repository's.
 */
export function checkoutPathFor(root: string, location: RunLocation): string {
  return resolve(root, ...placeFor(location));
}

/** An encoded {@link taskIssueSegment}: `h-` and a {@link hashKeySegment}. */
const ENCODED_TASK_ISSUE = /^h-[0-9a-f]{16}$/i;

/**
 * The issue a task's own id stands in for, on a board that mints its ids: the
 * id itself when it is a usable segment, else `h-` and its hash. A minted id
 * such as `routed:<request>:<round>:<delegate>` fits no path, branch or topic.
 * An id already shaped like an encoding is encoded too, so none lands on another's.
 *
 * To find a task's run, use {@link runIssueSegment}, which applies this to the
 * task's follow-up root.
 */
export function taskIssueSegment(taskId: string): string {
  const fits = OWNED_SEGMENT.test(taskId) && taskId.length <= MAX_OWNED_SEGMENT && !ENCODED_TASK_ISSUE.test(taskId);
  return fits ? taskId : `h-${hashKeySegment(taskId)}`;
}

/**
 * The task whose run `task` continues: the root of its `followUpOf` chain,
 * walked through `lookup`, or `task` itself. A link `lookup` can't find ends the
 * walk on the id it named; a loop ends on the last id before it closes.
 *
 * A follow-up in the same mode shares its root's checkout, branch, run record
 * and coding session; one in another mode has a run of its own.
 */
export function followUpRootId(
  task: { readonly id: string; readonly followUpOf?: string },
  lookup: (id: string) => { readonly followUpOf?: string } | undefined,
): string {
  let root = task.id;
  let next = task.followUpOf;
  const walked = new Set([root]);
  while (next !== undefined && !walked.has(next)) {
    walked.add(next);
    root = next;
    next = lookup(next)?.followUpOf;
  }
  return root;
}

/**
 * The issue a task's run is keyed by, on a board that mints its ids: its
 * {@link followUpRootId}, encoded.
 */
export function runIssueSegment(
  task: { readonly id: string; readonly followUpOf?: string },
  lookup: (id: string) => { readonly followUpOf?: string } | undefined,
): string {
  return taskIssueSegment(followUpRootId(task, lookup));
}

/** This issue-phase's board task id, stable so `seed` is idempotent. */
export function harnessTaskId(issue: string, phase: string): string {
  return joinIdentity(assertSafeSegment("issue", issue), assertSafeSegment("phase", phase));
}

/**
 * The board segment of a run's identity ({@link RunLocation.epic}): the ledger
 * id, plus an encoded session on a board kept per session, so two conversations
 * filing the same task id never share a run.
 */
export function runTaskBoardSegment(ledgerId: string, session: string | undefined): string {
  return session === undefined ? ledgerId : joinIdentity(ledgerId, encodeSegment(session));
}

/** This run's branch: `<prefix><name>` ({@link RunLocation.branchPrefix}, {@link runName}). */
export function branchFor(location: RunLocation): string {
  return `${location.branchPrefix ?? DEFAULT_BRANCH_PREFIX}${runName(location)}`;
}
/** The run's path segments under its host's root: its name alone. */
export function placeFor(location: RunLocation): string[] {
  return [runName(location)];
}

/**
 * Whether a tracked path under {@link RUN_FILES_DIR} is a run's own file: a
 * marker in `ask/`, or any file under `replies/`. The channel is compared
 * ignoring case, for a case-folding filesystem.
 */
function isRunFilePath(gitPath: string): boolean {
  const depth = RUN_FILES_DIR.split(sep).length;
  const segments = gitPath.split("/");
  const channel = segments[depth]?.toLowerCase();
  if (channel === basename(ASK_MARKER_DIR)) return isAskMarkerPath(gitPath);
  return channel === basename(REPLY_DIR) && segments.length > depth + 1;
}

/**
 * The directory a run writes its question and reply drafts into, which no
 * repository may commit. Given to the workspace host on every provision, which
 * excludes it and refuses a checkout whose repository tracks a run file there or
 * un-ignores it, before the agent runs.
 */
export const ASK_MARKER_IGNORED: IgnoredDirectory = {
  dir: RUN_FILES_DIR.split(sep).join("/"),
  rule: RUN_FILES_EXCLUDE_RULE,
  guards: isRunFilePath,
  why:
    "A run writes the question it needs answered, and its replies to review comments, to files " +
    "named for its attempt and run inside that directory, and the coding agent's `git add -A` " +
    "would commit them to the branch and the pull request.",
};

/**
 * Give this issue-phase a checkout from `host`, or hand back the one the last
 * attempt left. Never resets, forces or discards work.
 *
 * A checkout whose branch was deleted, or that was cut from another repository,
 * is refused. One on another branch is moved back onto the run's branch, or
 * refused (`checkout-moved`) when it has uncommitted changes.
 */
export async function provisionCheckout(
  host: WorkspaceHost,
  answer: RunSourceAnswer,
  location: RunLocation,
): Promise<Checkout> {
  const branch = branchFor(location);
  const place = await host.provision(answer, { place: placeFor(location), branch, ignored: ASK_MARKER_IGNORED });
  refuseUnusablePlace(place);
  return { path: place.cwd, branch, created: place.repo?.created ?? false };
}

/**
 * Refuse a provisioned place a run can't work in: a checkout left off the run's
 * branch with uncommitted changes (`checkout-moved`), or one still holding the
 * old layout's folder (`old-layout`).
 */
export function refuseUnusablePlace(place: WorkspacePlace): void {
  if (place.repo?.offBranch !== undefined) throw new WorkspaceRefusedError("checkout-moved", place.repo.offBranch.message);
  const oldLayout = oldLayoutProblem(place.cwd);
  if (oldLayout !== undefined) throw new WorkspaceRefusedError("old-layout", oldLayout);
}

/** A held checkout. Release it on every exit from the attempt that took it. */
export interface CheckoutLease {
  /** The lock file this acquisition created. */
  lockPath: string;
  /** Unique to this acquisition, so a displaced holder can't release its replacement's lock. */
  token: string;
}

/** The user's worktree collection when the host registered it on this flow. */
export function worktreesOf(ctx: Pick<BlockContext, "resources">): WorktreeCollection | undefined {
  const collection = ctx.resources?.[WORKTREES] as WorktreeCollection | undefined;
  return typeof collection?.upsert === "function" ? collection : undefined;
}

/** Read the lock and its ownership token from the state persisted by a manager run or a talk turn. */
export function checkoutLeaseFromState(state: Readonly<Record<string, unknown>> | undefined): CheckoutLease | undefined {
  if (typeof state?.lockPath !== "string" || typeof state.leaseToken !== "string") return undefined;
  return { lockPath: state.lockPath, token: state.leaseToken };
}

/**
 * Release a checkout lease, if the lock is still this acquisition's. Idempotent,
 * and never throws.
 */
export function releaseCheckout(lease: CheckoutLease | undefined): void {
  if (lease === undefined) return;
  try {
    releaseLock({ path: lease.lockPath, token: lease.token });
  } catch {
    // A cleanup failure must never fail a run.
  }
}

/** Whether a lease still holds its checkout: not released, nor taken over since. */
export function holdsCheckout(lease: CheckoutLease): boolean {
  return holdsLock(lease.lockPath, lease.token);
}

/** Mark a held checkout live now. Touches only this acquisition's lock, and never throws. */
export function refreshCheckout(lease: CheckoutLease): void {
  refreshLock({ path: lease.lockPath, token: lease.token });
}

/** How ownership is bounded. Sized against the renewal lag that causes overlap. */
export interface OwnershipBounds {
  /** How long to wait for a live holder to finish before failing the attempt. */
  waitMs: number;
  /** How often to re-check. */
  pollMs: number;
  /**
   * A lock not marked live for this long belongs to a process that is gone.
   * Must exceed a run's silence window plus provisioning, since each event the
   * run sends marks it.
   */
  staleAfterMs: number;
}

/**
 * Take exclusive ownership of a checkout for the whole attempt, provisioning
 * included, so two coding agents never share a tree. Waits for a live holder;
 * a lock whose process is gone on this host is taken at once.
 *
 * @param signal Stops the wait when aborted.
 * @param onHeld Told once who holds the checkout, when this attempt has to wait.
 * @throws When the wait passes `bounds.waitMs`.
 */
export async function acquireCheckout(
  checkoutPath: string,
  owner: string,
  bounds: OwnershipBounds,
  now: () => number = Date.now,
  signal?: AbortSignal,
  onHeld?: (holder: LockHolder) => void,
): Promise<CheckoutLease> {
  // The run's lease is the worktree's in-use lock, so the host's `remove` refuses while the run works.
  const lease = await acquireLock(
    worktreeLockPath(checkoutPath),
    { waitMs: bounds.waitMs, pollMs: bounds.pollMs, staleAfterMs: bounds.staleAfterMs },
    {
      owner,
      now,
      ...(signal !== undefined ? { signal } : {}),
      ...(onHeld !== undefined ? { onHeld } : {}),
      what: `the checkout at ${checkoutPath}`,
    },
  );
  return { lockPath: lease.path, token: lease.token };
}
