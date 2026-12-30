/**
 * The run's own checkout: where it is, how it is made, and who holds it.
 *
 * 1. **Derivation.** Where an issue-phase's checkout is, as a pure function of
 *    the durable task. Never read back from anywhere.
 * 2. **Provisioning.** Idempotent per issue-phase, on its own branch. Never
 *    resets, never forces, never discards uncommitted work. The git itself is
 *    the workspace host's (`@flow-state-dev/workspace`).
 * 3. **Ownership.** One live attempt in one tree, resolved by WAITING rather
 *    than by failing (obligation B).
 *
 * **The path is derived, not stored**, because the durable task is the only
 * thing that must exist for a retry to work. A stored path is a second source
 * that can be absent, and then the retry silently starts from an empty
 * directory instead of the last attempt's work. The run record keeps a copy of
 * the path for readers, never one anything resolves from.
 *
 * ## A run's name
 *
 * The branch is `<prefix><name>` and the folder `<root>/<name>`, where the
 * name is a slug of the task's title and 6 hex of everything that keeps one
 * run apart from another (`runName`), so the ref stays under GitHub's
 * 255-byte limit. Six hex can collide, so a new run takes the first spelling
 * the host reserves for it (`freeRunLocation`), and a run whose record names
 * a branch is found from that branch (`locationFor`).
 *
 * The derivation's inputs are not model-writable: `issue` and `phase` ride on
 * the task's typed `input`, which the model-facing `updateTask` tool cannot
 * reach, and both are validated against a strict grammar before they reach a
 * path.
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
 * **The identity rule.** Every string this module derives (a task id, a
 * collection id, a board id, a directory, a branch) is built from components,
 * and must be:
 *
 * 1. **Injective over its components.** No redistribution of characters between
 *    components may produce the same string: with a `-` join, `(tenant "a-b",
 *    epic "c")` and `(tenant "a", epic "b-c")` would share one claim pool.
 * 2. **Safe for every consumer of the string.** These segments become
 *    filesystem paths AND git refs, so a value git rejects must be refused up
 *    front; accepted and then rejected, it spends the whole retry budget on a
 *    configuration error.
 *
 * Identifiers **we** issue (epics, issue keys, phase names) are *validated*
 * against `OWNED_SEGMENT` (in `./identity`). Identifiers **someone else**
 * issues (user ids, tenant ids) are *encoded* by {@link encodeSegment}. Both
 * outputs are free of {@link IDENTITY_DELIMITER}, which is what makes the join
 * injective.
 */

/**
 * How long one of our own segments may be. A filesystem refuses a name at 256
 * bytes, so an unbounded one fails inside git after the claim, once per retry.
 */
const MAX_OWNED_SEGMENT = 64;

/**
 * The frame between segments. Never a single `-`, which our own issue keys
 * contain; no validated or encoded segment contains `--`, so the join is
 * injective.
 */
const IDENTITY_DELIMITER = "--";

export function assertSafeSegment(label: string, value: string): string {
  // **Returns the CANONICAL form, and every derivation uses the return value.**
  // Case is folded because on a case-insensitive filesystem `FIX-1` and `fix-1`
  // are one directory: folding stops the identity disagreeing with the storage
  // that holds it. Only the DERIVED identity folds; the issue key a prompt
  // shows keeps its own case.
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

/**
 * Hex characters of a {@link hashKeySegment}: 64 bits, the width that keeps
 * two different texts off one key.
 */
const KEY_HASH_LENGTH = 16;

/** A key segment naming `text` by its hash, so any text fits the key grammar. */
export function hashKeySegment(text: string): string {
  return createHash("sha256").update(text, "utf8").digest("hex").slice(0, KEY_HASH_LENGTH);
}

/**
 * Join identity components into one string, injectively. Every component is
 * already frame-free, so two distinct tuples never collide. **Use this for
 * every derived identity.** A literal prefix must be frame-free too, which is
 * why `conductor-tasks` is spelled with a single dash.
 */
export function joinIdentity(...parts: string[]): string {
  return parts.join(IDENTITY_DELIMITER);
}

/**
 * A string that is used as ONE path segment or ref component, whole.
 *
 * A **component** is joined with others, so it must be frame-free
 * ({@link assertSafeSegment}). A **derived identity** is the finished string
 * (a board collection id, say) and lands between `/` separators, so it may
 * contain the frame but nothing a path or git ref forbids. The grammar is
 * `DERIVED_IDENTITY` in `./identity`.
 */

export function assertDerivedIdentity(label: string, value: string): string {
  // Folded like `assertSafeSegment`: this value becomes a path component too.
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
 * The canonical form of an owned segment: the fold, without the grammar check.
 * Anything comparing against a derived identity must apply it. Separate from
 * the validators because a caller-supplied filter is not an identity: one that
 * could never be valid matches nothing rather than throwing.
 */
export function canonicalSegment(value: string): string {
  return value.toLowerCase();
}

/**
 * Do two spellings name the same owned segment?
 *
 * Derivation folds, so `implement` and `IMPLEMENT` are one task, checkout and
 * branch. A guard comparing raw strings would call them different after the
 * claim and charge an attempt for it on every wake, so the comparison itself
 * is exported.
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
   * The organization the request was admitted under, never a caller-supplied
   * value. The filesystem and git don't partition by organization, so without
   * it one person's runs in two organizations share a tree.
   */
  orgId: string;
  /** The tenant, on a multi-tenant deployment. */
  tenantId?: string;
}

/**
 * The principal's segments, validated, in the order they appear in a path.
 *
 * **An isolation boundary.** The board and run record are partitioned by
 * principal for us; the filesystem and git are not. Without the principal in
 * the path and branch, two users seeding the same issue-phase share one tree
 * and one branch, and one user's run can report success on another's work.
 * The organization is its own segment because the tenant is optional and comes
 * from a header.
 */
function principalSegments(location: RunLocation): string[] {
  const { principal } = location;
  return [tenantSegment(principal.tenantId), encodeSegment(principal.orgId), encodeSegment(principal.userId)];
}

// The checkout encoder (`encodeSegment`, `tenantSegment`) is workspace's, imported
// above and re-exported here for `./checkout` and this package's tests.
export { encodeSegment, tenantSegment };

/**
 * Everything that makes one run's state distinct from another's. One object
 * rather than positional strings, so a transposed call cannot compile and
 * resolve the wrong tree.
 */
export interface RunLocation {
  principal: RunPrincipal;
  /**
   * The board's own discriminator: one epic's collection identity. `runs/**` is
   * one collection every epic writes, so without it two epics driving the same
   * issue-phase share a run topic, checkout and branch.
   */
  epic: string;
  issue: string;
  phase: string;
  /**
   * The tracker issue the run's task names, on a board read from the claim,
   * where {@link issue} is the row's own id. It leads the branch's leaf so the
   * branch says what it is for; the checkout path and run topic never read
   * it, so a record is found where it always was. {@link locationFor} leaves
   * it off for a run whose record names the branch without it.
   */
  trackerIssue?: string;
  /**
   * The task's title as filed, which the run's name is a slug of
   * ({@link runName}). A run found from its record takes its name from the
   * branch the record names, so a retitle never moves a tree.
   */
  title?: string;
  /**
   * The name's slug exactly as the run's record names it, so a run found
   * again keeps it whatever its title says now. Set by {@link locationFor}.
   */
  slug?: string;
  /**
   * Which free spelling of the name the run took ({@link freeRunLocation}):
   * absent for the first, 1 for `-2`, and so on. Read back from the record.
   */
  bump?: number;
  /**
   * What the run's branch starts with ({@link branchFor}): the app's own, such
   * as `workstation/`, else {@link DEFAULT_BRANCH_PREFIX}. A run found from its
   * record keeps the prefix its branch was cut with. Not part of the run's
   * identity: two runs that differ only here are the same run.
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
 * The hex that keeps two runs' names apart: a digest of every segment that
 * isolates a run (tenant, organization, user, board with its partition, issue,
 * phase, and the tracker issue), so two runs differ here but for a 6-hex
 * collision, which {@link freeRunLocation} turns into a bump rather than a
 * shared tree.
 */
function nameHash(location: RunLocation): string {
  return runIdentityKey(location).slice(0, NAME_HASH_LENGTH);
}

/**
 * The whole digest a run's name hash is cut from: the same for every attempt of
 * one run and different for any other run, however its name comes out. What a
 * host's `reserve` records as a name's holder, so two runs whose 6 hex collide
 * still tell each other apart.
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
 * A run's name: a slug of the task's title (or of its issue-phase, when the
 * title has none), led by the tracker issue when the task names one, then 6 hex of its identity, then `-<n>` when it was bumped.
 * The branch is `<prefix><name>` and the folder is `<root>/<name>`, so
 * `refs/heads/<prefix><name>` is at most 81 bytes however deep the run's
 * identity is.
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
 * The location a NEW run takes: its derived name, or the first bumped one
 * (`-2`, `-3`, …) that `reserve` holds for this run. A host's reservation is
 * atomic, so two runs whose names collide while neither has a checkout yet
 * still get different names, and it names its holder, so a crash before the
 * run records its branch takes the same name again. Ask it only for a run
 * whose record names no branch; a recorded run is found with {@link locationFor}.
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

/**
 * The segments that partition one run's state from every other run's:
 * principal first, then epic. {@link runIdentityKey} adds the issue-phase, and
 * the name, branch, folder and host reservation all read that key, so a
 * discriminator can never reach one and miss another.
 */
function locationSegments(location: RunLocation): string[] {
  return [
    ...principalSegments(location),
    // The board collection id arrives already joined, so it is checked as a
    // finished identity, not a component.
    assertDerivedIdentity("epic", location.epic),
  ];
}

/**
 * The location a run works at, given the branch its run record already names:
 * the record's own spelling, bump and prefix, so a retitle or an app's new
 * prefix never moves the tree. A recorded branch that is not a run's name is
 * not read; the run derives afresh.
 *
 * Reading the record here is safe as an isolation matter because the record
 * is user-scoped, which the framework keeps per user AND organization: another
 * organization's run never reads this one's record.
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
 * This run's checkout directory.
 *
 * A pure function of the durable task, the authenticated identity, and the
 * epic whose board filed it.
 */
export function checkoutPathFor(root: string, location: RunLocation): string {
  // **Absolute, always.** The path is consumed from two working directories
  // (the dispatcher's, and the source repository's for `git worktree add`), so
  // a relative root would split the checkout in two. The root's absoluteness
  // is refused at construction: `resolve` reads `process.cwd()`, and a host that
  // changes directory would derive a second checkout for the same task.
  return resolve(root, ...placeFor(location));
}

/** An encoded {@link taskIssueSegment}: `h-` and a {@link hashKeySegment}. */
const ENCODED_TASK_ISSUE = /^h-[0-9a-f]{16}$/i;

/**
 * The issue a task's own id stands in for, on a board that mints its ids:
 * the id itself when it is a usable segment, else `h-` and its hash.
 *
 * The id is the board's, not the manager's, so the grammar cannot be asked
 * of it: the coordinator mints routed ids as `routed:<request>:<round>:<delegate>`,
 * which no checkout path, branch or run topic can carry. An id that already
 * fits keeps itself. One shaped like an encoding is encoded too, so no id
 * lands on another's.
 *
 * Every reader of a run keyed this way (a session door's `runOf`) derives the
 * issue through {@link runIssueSegment}, which applies this to the task's
 * follow-up root, so it reads the record the manager wrote.
 */
export function taskIssueSegment(taskId: string): string {
  const fits = OWNED_SEGMENT.test(taskId) && taskId.length <= MAX_OWNED_SEGMENT && !ENCODED_TASK_ISSUE.test(taskId);
  return fits ? taskId : `h-${hashKeySegment(taskId)}`;
}

/**
 * The task whose run `task` continues: the root of its follow-up chain
 * (`followUpOf`, walked through `lookup`), or `task` itself when it follows
 * up nothing. A link whose task `lookup` no longer finds ends the walk on the
 * id it named; a loop ends on the last id reached before it closes.
 *
 * A follow-up's run is its root's: the same checkout, branch, run record and
 * coding session. The mode stays part of the key, so a follow-up in another
 * mode has a run of its own (`<board>/<root>/<its mode>`).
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
 * The issue a task's run is keyed by on a board that mints its ids: its
 * follow-up root's id ({@link followUpRootId}) as {@link taskIssueSegment}
 * encodes it. A task that follows up nothing keeps the key of its own id.
 */
export function runIssueSegment(
  task: { readonly id: string; readonly followUpOf?: string },
  lookup: (id: string) => { readonly followUpOf?: string } | undefined,
): string {
  return taskIssueSegment(followUpRootId(task, lookup));
}

/**
 * This issue-phase's board task id, stable so `seed` is idempotent. Built from
 * the same validated segments as the path and branch, since it lands in the
 * ledger's key space.
 */
export function harnessTaskId(issue: string, phase: string): string {
  return joinIdentity(assertSafeSegment("issue", issue), assertSafeSegment("phase", phase));
}

/**
 * The board segment of a run's identity: what {@link RunLocation.epic} and the
 * run topic are led by. A board with no session is its ledger id as is. A board
 * kept per session adds a digest of the session (any shape, so encoded like a
 * user id), so two conversations filing the same task id never share a run.
 */
export function runTaskBoardSegment(ledgerId: string, session: string | undefined): string {
  return session === undefined ? ledgerId : joinIdentity(ledgerId, encodeSegment(session));
}

/**
 * This issue-phase's branch, for this principal: `<prefix><name>`
 * ({@link RunLocation.branchPrefix}, {@link runName}). Carries the principal
 * (in the name's hex) as the path does: separate trees pushing one ref is not
 * isolation.
 */
export function branchFor(location: RunLocation): string {
  return `${location.branchPrefix ?? DEFAULT_BRANCH_PREFIX}${runName(location)}`;
}
/**
 * The place segments of a run, under whatever root its host keeps: the run's
 * name alone ({@link runName}). {@link checkoutPathFor} resolves the same segments.
 */
export function placeFor(location: RunLocation): string[] {
  return [runName(location)];
}

/**
 * Which tracked paths under {@link RUN_FILES_DIR} are a run's own files, as
 * `git ls-files` prints them: a marker in `ask/` (`isAskMarkerPath`'s shape),
 * or any file under `replies/`. The channel segment is compared ignoring case,
 * as `isAskMarkerPath` is, for a case-folding filesystem.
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
 * repository may commit (see `./ask`, `./replies`). Handed to the workspace
 * host on every provision: the host writes its `info/exclude` line first,
 * then a checkout whose repository tracks a run file there, or un-ignores the
 * directory, is refused before the agent runs, on a reused branch as well as
 * a new one. Settlement would refuse such a branch too, but only after the
 * run worked: this refuses it before the run starts.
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
 * attempt left.
 *
 * The workspace host runs every git command: idempotent, never resets, forces
 * or discards work, one budget for the whole operation (`provisionTimeoutMs`).
 * A checkout whose branch was deleted or that was cut from another repository
 * is refused. One a run switched to another branch is moved back onto the
 * run's branch, keeping its work; one left there with uncommitted changes is
 * refused (`checkout-moved`).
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
 * Refuse a provisioned place a run can't work in: a checkout left off the
 * run's branch with uncommitted changes (`checkout-moved`), whose run would
 * commit to the wrong branch, or one still holding the old layout's folder,
 * which nothing reads or moves (`old-layout`).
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
  /**
   * A token written INTO that lock file, unique to this acquisition. A value,
   * so the lease can live in the run's own state and be released from there,
   * and what stops a displaced holder from releasing its replacement's lock.
   */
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
 * Release a checkout lease — the one place a lock this process took is
 * removed, called from every exit. Never unlinks a lock that is not this
 * acquisition's. Synchronous and idempotent.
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

/**
 * Mark a held checkout live now: its run is still sending events. Touches
 * nothing that isn't this acquisition's, and never throws.
 */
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
   * Sized past a run's silence window plus provisioning, since every event the
   * run sends marks it (`refreshCheckout`).
   */
  staleAfterMs: number;
}

/**
 * Take exclusive ownership of a checkout for the whole attempt, **waiting**
 * for it rather than failing on it (obligation B).
 *
 * - **Two live attempts never share a tree.** Two coding agents in one checkout
 *   corrupt the artifact the run exists to produce.
 * - **Contention never consumes a retry.** Only exceeding `waitMs` throws.
 *
 * Held across provisioning AND the run, so it is not the workspace host's own
 * lock. Built on `acquireLock` (`@flow-state-dev/workspace`). The run's events
 * refresh it (`refreshCheckout`). The lock sits BESIDE the checkout, so
 * `git worktree add` never meets a non-empty directory. A cancelled `signal`
 * stops the wait; a lock whose process is gone on this host is taken at once.
 * `onHeld` is told, once, who holds the checkout when a live holder makes this
 * attempt wait.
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
