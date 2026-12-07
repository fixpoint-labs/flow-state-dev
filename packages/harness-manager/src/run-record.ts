/**
 * `runs/**`: one row per issue-phase, and the fence that keeps it honest.
 *
 * The row is the manager's own bookkeeping: which checkout a run was given,
 * which harness session it was, how the last attempt ended and why. It is
 * **not** the task-owned resume association, which is a typed field on the
 * task and designed separately.
 *
 * ## Two vocabularies, never interchangeable
 *
 * The collection's pattern prefix is prepended for you, so a call that already
 * spells `runs/` writes `runs/runs/…` that no prefix filter then matches.
 *
 * - **Bare topic**: `<epic>/<issue>/<phase>`. Every collection call takes this.
 * - **Storage key**: `runs/<epic>/<issue>/<phase>`. What the collection
 *   produces, what `ref.path` returns, what a route's `topicPrefix=` carries.
 *
 * `**` and not `*`: a single wildcard matches exactly one segment, so a
 * multi-segment topic would resolve nothing.
 *
 * ## `user`-scoped, same principal as the board
 *
 * So a `status` call from any later coordinator session (the CLI mints one per
 * invocation) reads what the run did, not just the board row. A
 * lineage-shared session scope would answer `run: null` from a new session.
 * **Retention is a named limit:** nothing prunes these rows.
 *
 * ## The session id IS read back
 *
 * The next attempt resumes from this row's harness session. Three rules make
 * that safe:
 *
 * - **`sessionId` is the session the harness CONFIRMED.** The harness's own
 *   session hook is its sole writer; nothing writes back the id that was sent.
 * - **Every attempt's opening write clears it** (`ATTEMPT_SCOPED_CLEAR`), so an
 *   attempt whose harness never named a session leaves it `null`.
 * - **There is no fallback** from a run handle, which can still carry a dead
 *   id after a refused resume.
 *
 * Together they make a lost session self-heal: asked for once, then the next
 * attempt starts fresh. The checkout path is still **derived** from the
 * durable task (see `./workspace`); this row records a copy, never a source.
 */
import { defineResourceCollection } from "@flow-state-dev/core";
import { harnessModelSchema } from "@flow-state-dev/core/harness";
import { readCommitted, type UpdateStateRunner } from "@flow-state-dev/core/helpers";
import { z } from "zod";
import { commandCheckResultSchema } from "./command-check";

/** Accessor key and storage prefix for the run record. */
export const RUNS = "runs" as const;

/** How the last attempt on an issue-phase ended. */
const runOutcomeSchema = z.enum(["running", "succeeded", "failed"]);

/**
 * Where a run's place stands, on a host that holds a run's work. The host's
 * `provision` reports none of these words; the manager writes them around it.
 */
export const placeStatusSchema = z.enum(["provisioning", "ready", "refused", "lost", "restoring"]);
export type PlaceStatus = z.infer<typeof placeStatusSchema>;

/** One hold of a run's work, as the run record keeps it. */
export const heldSchema = z.object({
  /** The attempt that wrote it. */
  attempt: z.number(),
  /** When. */
  at: z.number(),
  /** The commits and pack of the last good hold; `null` when none ever succeeded. */
  base: z.string().nullable(),
  head: z.string().nullable(),
  snapshot: z.string().nullable(),
  key: z.string().nullable(),
  sha256: z.string().nullable(),
  bytes: z.number().nullable(),
  /** Paths the last good hold left out, and why. */
  skipped: z.array(z.object({ path: z.string(), why: z.string() })),
  /** Why the last hold failed, or `null` when it did not. */
  error: z.string().nullable(),
  /** This pack parked the run: it is never dropped. */
  parked: z.boolean(),
});
export type HeldRecord = z.infer<typeof heldSchema>;

/**
 * Refuse a record whose two place roots cannot occur together: `held` set
 * with `place` `null`. `place` is written before any hold, so this pair is a
 * corrupt record, not a state.
 */
export function assertPlaceAndHeld(record: { place?: unknown; held?: unknown } | undefined): void {
  if (record != null && record.place == null && record.held != null) {
    throw new Error(
      "[harness-manager] the run record names held work but no place. A place is always " +
        "recorded before its first hold, so this record is corrupt. Not provisioning from it.",
    );
  }
}

/**
 * One issue-phase's run record. Every field is `.nullable().default(null)` so
 * the **attempt-scoped** half can be cleared to `null` rather than omitted:
 * `upsert` patch-merges, so an omitted field survives the previous attempt.
 */
export const runRecordStateSchema = z.object({
  /**
   * The board row's `attempts` when this attempt opened the row: a monotonic
   * backstop under the board-claim fence. See {@link writeRunRecord}.
   */
  attempt: z.number().nullable().default(null),
  /**
   * The row's turn generation when this run opened the record.
   * Two turns can share an attempt (an answered question owes one more), so a
   * write from an earlier turn of the same attempt is refused once a later
   * one has opened. See {@link writeRunRecord}.
   */
  turn: z.number().nullable().default(null),
  /** The incarnation of the task that last wrote the record: what {@link turn} is compared within. */
  incarnationId: z.string().nullable().default(null),
  /**
   * How many runs the manager has opened on this issue-phase, this one
   * included: the second number of the run's ask marker (`./ask`). Kept across
   * attempts and never reset, so no run is pointed at a marker an earlier
   * turn, attempt or task under the same id already wrote.
   */
  runs: z.number().nullable().default(null),
  /** What opened run {@link runs} (its request, turn and task), so a replay of that run counts it once. */
  runKey: z.string().nullable().default(null),
  /** The board task this row describes. */
  taskId: z.string().nullable().default(null),
  /**
   * The requests that ran this task's turns, oldest first, kept across its
   * attempts and turns: a pull request on the session's record
   * stamped with one of them is this task's. Written only by a manager that
   * waits on pull requests (`awaitPullRequests`). `null` on a record written
   * before it was kept, or by a manager that doesn't.
   */
  requestIds: z.array(z.string()).nullable().default(null),
  /**
   * The pull requests a person's accept on this task landed on (their
   * `pullRequestKey`s), kept across its attempts and turns: the only ones a
   * later turn pushes to unasked. A pull request seen on the branch, or one the
   * coding session opened, is not one. Written whether or not the manager waits
   * on pull requests; a record of another task under the same id starts it
   * over. `null` on a record written before it was kept, read as none.
   */
  landedPullRequests: z.array(z.string()).nullable().default(null),
  /**
   * The output the turn that held the task on its pull requests would have
   * settled with, on that attempt: what a wake that finds them
   * merged completes the task with, no harness run between. Never cleared by
   * an attempt's opening write; a wake reads it only on the same attempt.
   * `null` until a turn holds.
   */
  waitOutput: z.object({ attempt: z.number(), output: z.unknown() }).nullable().default(null),
  /**
   * The external wait whose wake a turn last read the pull requests for:
   * a wait is woken once, so a later turn of the task (a retry,
   * a question's answer) never reads it as its wake again. `null` until a
   * wake.
   */
  wokeFor: z.string().nullable().default(null),
  /**
   * What the wake {@link wokeFor} names found, written in the same write: the
   * lead a person's words reach the run under when its pull requests had
   * merged or closed, and the mark that the turn is read-only. `null` when
   * they were open, or couldn't be read. A later attempt of the task (a retry)
   * reads it back, since its own state starts empty. `null` on a record
   * written before it was kept, read as full access.
   */
  wakeNews: z.string().nullable().default(null),

  // ── Authoritative: nothing else holds these ────────────────────────────────
  /** Where the run's checkout is. A record of the derivation, never its source. */
  workspacePath: z.string().nullable().default(null),
  /** The branch that checkout is on. */
  branch: z.string().nullable().default(null),
  /**
   * The repository the run's branch was cut from, as the workspace host's
   * source named it when the run was first provisioned.
   *
   * **Kept across attempts, and read back.** A row that started on one
   * repository stays on it: a retry provisions from this value rather than
   * asking the source again, so changing a project's repository applies to new
   * rows and never moves a run already under way. `null` on a row written
   * before this field existed, or before the run was first provisioned; such a
   * row asks the source.
   */
  remote: z.string().nullable().default(null),
  /**
   * The repository on this machine the checkout is a worktree of (the
   * place's `repo.clone`), written each time the checkout is provisioned. A
   * talk turn reads it to find the checkout's git dirs from the host's side.
   * `null` on a row written before this field existed, or for a files-only run.
   */
  repository: z.string().nullable().default(null),
  /** The branch {@link remote}'s run branch was cut from, recorded with it. */
  baseRef: z.string().nullable().default(null),
  /**
   * The commit {@link baseRef} named when the run's branch was cut, recorded
   * with it. Unlike a ref, nothing a run does can move it, so it is what a
   * run's own commits are counted from. `null` on a row written before this
   * field existed.
   */
  baseCommit: z.string().nullable().default(null),
  /**
   * The branch {@link baseRef} named when the run's branch was cut (for
   * `"HEAD"`, the branch the repository had checked out then): the one whose
   * tip a review reads the run against. `null` on a row written before this
   * field existed, or when the host didn't say.
   */
  baseBranch: z.string().nullable().default(null),
  /**
   * The cut the run's last settle read it against (`effectiveCut`): the base
   * branch's tip then, when the base came into the run's branch after
   * {@link baseCommit}, else the cut. Written on every settle, beside the decision, so a file's patch read
   * later reads as the review's files did. A read re-guards
   * it against {@link baseCommit} (`effectiveCut` again), so a value left from
   * an earlier attempt can only ever be the cut or a commit past it. `null` on
   * a record written before it was kept, and the read keeps the cut.
   */
  effectiveCut: z.string().nullable().default(null),
  /**
   * The run was first provisioned with no repository: its kept files alone.
   * Kept across attempts for the reason {@link remote} is, so a project that
   * gains a repository later never moves a files run onto a checkout and away
   * from the files it saved. `null` on a row written before this field
   * existed, or before the run was first provisioned.
   */
  filesOnly: z.boolean().nullable().default(null),
  /**
   * What the last save of the run's kept files did, when the run has any.
   *
   * A conflict is an outcome, not a failure: the files named here were changed
   * by someone else too and were left as they were. A failed save is
   * recorded here rather than failing the run, and the next save point tries
   * again. Cleared by every attempt's opening write.
   */
  lastSave: z
    .object({
      at: z.number(),
      conflicts: z.array(z.string()),
      error: z.string().nullable(),
    })
    .nullable()
    .default(null),
  /**
   * Which host the run's place is on, and where that place stands. Written
   * only where the workspace host holds a run's work; `null` with holding off,
   * before the first provision, and on a record from before held work.
   * Kept across attempts.
   */
  place: z
    .object({
      host: z.string(),
      state: placeStatusSchema,
    })
    .nullable()
    .default(null),
  /**
   * The run's last hold, written after its pack was stored and before the pack
   * it replaced is dropped. A failed hold keeps the last good one's fields and
   * sets `error`. `parked` is set when this pack parked the run: it is never
   * dropped. `null` with holding off, and until the first hold. Kept across
   * attempts. Never set while {@link place} is `null`.
   */
  held: heldSchema.nullable().default(null),
  /** How the last attempt ended. */
  outcome: runOutcomeSchema.nullable().default(null),
  /** Why, in the harness's own words or the throw's message. */
  reason: z.string().nullable().default(null),
  /**
   * The session THIS attempt's harness confirmed it was in.
   *
   * Written by the harness's session hook and by nothing else, cleared by every
   * attempt's opening write, and never backfilled from a run handle. The next
   * attempt resumes from it, so those three rules are the contract rather than
   * incidental — see the module header.
   */
  sessionId: z.string().nullable().default(null),
  /**
   * The harness handle's `source` an older build wrote beside the session.
   * Never written now, and read by nothing: `source` can't tell two harnesses
   * apart, so the run settings frozen below decide which session a run resumes.
   * Kept so a row stored with it still parses.
   */
  source: z.string().nullable().default(null),
  /**
   * The run settings the task's first claim froze: the harness, the model
   * (`null` for the harness's default), the plan setting (always `true` on a
   * plan harness; `null` on a record frozen before plan was resolved),
   * the review mode and the task's mode. Written once, by the attempt that
   * finds them unset, and kept across attempts: every later attempt, steer,
   * message and door talk reads them, so a change to a worker's file or an
   * app's default never reaches a task already claimed. All `null` on a row
   * stored before this change, whose next claim freezes them and starts a
   * fresh session.
   */
  frozenHarness: z.string().nullable().default(null),
  frozenModel: harnessModelSchema.nullable().default(null),
  frozenPlan: z.boolean().nullable().default(null),
  frozenReview: z.boolean().nullable().default(null),
  frozenMode: z.string().nullable().default(null),
  /**
   * Why the first claim refused the model the task carried (one its harness
   * doesn't list, or a list that failed), naming it: the run froze the
   * harness's default instead. `null` when nothing was refused, and on a row
   * stored before the check.
   */
  frozenModelRefusal: z.string().nullable().default(null),
  /**
   * The root of the follow-up chain the task that last opened the record is
   * of: its `Task.followUpOf`, or its own id for a root. A follow-up takes a
   * record another task of its chain wrote by this, never by which tasks are
   * still on the board. `null` on a record stored before it was written: no
   * other task takes such a record.
   */
  chainRoot: z.string().nullable().default(null),
  /** The run's closing text, when it got far enough to produce one. */
  finalMessage: z.string().nullable().default(null),
  /**
   * What the run spent, when the harness reported it. No decision reads this —
   * the SDK omits usage and cost often enough that anything load-bearing on
   * either would be load-bearing on `null`.
   */
  usage: z
    .object({ inputTokens: z.number(), outputTokens: z.number() })
    .nullable()
    .default(null),
  /** What the run cost, when the harness reported it. No decision reads this. */
  costUsd: z.number().nullable().default(null),
  /**
   * The checks the phase's completion check ran on this attempt
   * (`commandCheck`): each command, how it ended, and the end of its output.
   * Written whatever the verdict, so a failed attempt says which was red.
   * `null` when none ran.
   */
  checks: z.array(commandCheckResultSchema).nullable().default(null),

  // ── Denormalized: read from here for convenience, owned elsewhere ──────────
  /** The child session the run executed in (the runtime's). */
  childSessionId: z.string().nullable().default(null),
  /** The request that ran it (the runtime's). */
  requestId: z.string().nullable().default(null),
  /** When this row was last written. */
  updatedAt: z.number().nullable().default(null),
});

export type RunRecordState = z.infer<typeof runRecordStateSchema>;

/**
 * The collection. Not client-readable: the read surface is the flow's
 * zero-model `status` action, which reads the board row beside these fields.
 */
export const runRecordCollection = defineResourceCollection({
  pattern: `${RUNS}/**`,
  // Same principal as the board, so any coordinator session reads the row.
  scope: "user",
  prefetchMode: "lazy",
  stateSchema: runRecordStateSchema,
});

/**
 * The bare topic for one run (never the `runs/` prefix): `<epic>/<issue>/<phase>`.
 *
 * **Led by the epic**: `runs/**` is one collection every epic writes, so
 * without it two epics driving one issue-phase would overwrite each other's
 * row. A key two boards write, whose reader is a job, needs the board's
 * discriminator.
 */
export function runTopic(epic: string, issue: string, phase: string): string {
  return `${epic}/${issue}/${phase}`;
}

/** The bare prefix listing every phase of one issue, within one epic. */
export function runTopicPrefix(epic: string, issue: string): string {
  return `${epic}/${issue}/`;
}

/**
 * The fields an attempt can only fill in once the run has reported something.
 *
 * Cleared to `null` by the opening upsert, **unconditionally, at the open**,
 * so a thrown attempt (which carries no session id) never leaves the previous
 * attempt's session on the row. **Add to the verdict, add here**: a field
 * missing from this list lies on every attempt that could not report it.
 */
const ATTEMPT_SCOPED_CLEAR = {
  sessionId: null,
  finalMessage: null,
  usage: null,
  costUsd: null,
  reason: null,
  childSessionId: null,
  requestId: null,
  lastSave: null,
  checks: null,
} as const;

/** What {@link writeRunRecord} did. */
export type RunRecordWrite = "applied" | "refused";

/** The identity a write is fenced against. */
export interface AttemptIdentity {
  /** The board task this attempt holds. */
  taskId: string;
  /** `attempts` as the board packed it into this worker's input at claim time. */
  attempt: number;
  /**
   * The turn generation of the claim this run holds. Two turns
   * can share an attempt, so a write is refused once a later turn is claimed.
   * Absent only for a run that holds no claim ticket.
   */
  turn?: number;
  /** The bare topic — `<epic>/<issue>/<phase>`. See {@link runTopic}. */
  topic: string;
  /** The board's ledger collection id, resolved from `ctx.resources`. */
  boardCollectionId: string;
  /**
   * How to read this task on a board read from the claim, in place of
   * resolving {@link boardCollectionId} off `ctx.resources`: such a board is
   * one of many the host's resolver answers for, on the board of the session the claim
   * names, and is never registered under one accessor. Answers `undefined`
   * when the row is not there.
   */
  readBoardRow?: () => Promise<unknown>;
  /**
   * The row's incarnation as the attempt opened it. A row carrying another is
   * a different task under the same id, so its writes are refused. Compared
   * only when both sides carry one, as the substrate compares it.
   */
  incarnationId?: string;
}

/**
 * A task as this module reads it. Structural: only the three fields the
 * fence consults, so nothing here depends on the substrate's `Task` type.
 */
interface ClaimView {
  status?: string;
  attempts?: number;
  turn?: number;
  leaseUntil?: number | null;
  incarnationId?: string;
}

/**
 * The statuses in which an attempt still owns its task. The counter alone is
 * not ownership: `reclaim()` returns a task to `pending` without touching
 * `attempts`. Mirrors the substrate's `ATTEMPT_OWNED_STATUSES`.
 */
const ATTEMPT_OWNED_STATUSES = new Set(["in_progress"]);

/** The board row as the fence reads it. */
function readClaim(state: unknown): ClaimView | undefined {
  if (state === undefined) return undefined;
  return state as ClaimView;
}

/**
 * The substrate's lease rule, mirrored here. The substrate refuses a
 * settlement on a lapsed lease as `"lost-claim"`, so a fence without this
 * conjunct would admit a write that leaves the run record `succeeded` while
 * the board row stays open.
 *
 * **The clock is the wall clock, and that is a limit.** The board's own clock
 * isn't reachable through a plain resource collection. It defaults to
 * `Date.now` and nothing injects another; if one is ever injected, this
 * comparison breaks.
 */
function leaseHasLapsed(claim: ClaimView, now: number): boolean {
  if (claim.status !== "in_progress") return false;
  return claim.leaseUntil != null && claim.leaseUntil <= now;
}

/**
 * Write one attempt's fields onto its issue-phase row, or refuse if this
 * attempt is no longer the live one (obligation A).
 *
 * **The fence reads the BOARD, not this row.** A lapsed lease does not stop
 * the attempt that held it, and a row-local fence must permit same-attempt
 * writes, so a displaced attempt could write while its replacement waits for
 * the checkout. An attempt is live exactly when the board's counter still
 * matches the one it was handed AND the row is in a status an attempt owns AND
 * its lease has not lapsed, the substrate's own three. The row-local check
 * stays underneath as a monotonic backstop.
 *
 * Two limits, both framework surface:
 *
 * - **ABA.** A task deleted and recreated under the same id resets the
 *   counter. Closed on a board read from the claim where the row carries an
 *   incarnation ({@link AttemptIdentity.incarnationId}).
 * - **The read-then-write window.** The reads and the upsert are not atomic;
 *   closing it needs a compare-and-swap the collection API lacks. The damage
 *   is bounded: settlement is fenced by the substrate, and the replacement's
 *   opening upsert overwrites every attempt-scoped field.
 *
 * @param opens Whether this is an attempt's open ({@link openRunRecord}), the
 *   one write that may take over a record another task wrote (a follow-up's).
 */
export async function writeRunRecord(
  ctx: CollectionHoldingContext,
  identity: AttemptIdentity,
  update: Partial<RunRecordState>,
  opens = false,
): Promise<RunRecordWrite> {
  const runs = collectionRef(ctx, RUNS);
  const row =
    identity.readBoardRow !== undefined
      ? await identity.readBoardRow()
      : (await collectionRef(ctx, identity.boardCollectionId).getOptional(identity.taskId))?.state;

  const claim = readClaim(row);
  if (claim === undefined) return "refused";
  if (claim.attempts !== identity.attempt) return "refused";
  if (identity.turn !== undefined && (claim.turn ?? 0) !== identity.turn) return "refused";
  if (!ATTEMPT_OWNED_STATUSES.has(String(claim.status))) return "refused";
  if (leaseHasLapsed(claim, Date.now())) return "refused";
  if (
    identity.incarnationId !== undefined &&
    claim.incarnationId !== undefined &&
    claim.incarnationId !== identity.incarnationId
  ) {
    return "refused";
  }

  const existing = (await runs.getOptional(identity.topic))?.state as
    | RunRecordState
    | undefined;
  // A later attempt, or a later turn of the same attempt, of the same task has opened the
  // record: this one is over. Only within one task: a task filed again under the same id
  // starts its attempts and turns over, and the board row's fence above already refuses the
  // old task's writes. Nor across tasks: a follow-up continues its root's record with
  // attempts of its own, and two tasks' attempts are two counters, so comparing them fences
  // nothing (a stale attempt 1 of the root beside the follow-up's attempt 1 passes it). A
  // stale attempt of another task of the chain is refused by the board fence above, on its
  // own task: its claim moved on, its lease lapsed, or it settled. A record that names no task
  // (written before records named theirs) is compared with no task's either: under
  // a follow-up's root key it is the root's, and the fence above holds for a task's own.
  // **Across tasks, only an open takes a record over.** A follow-up's opening write
  // continues its root's record; every other write is to a record its own open made.
  // So a write that finds the record naming another task is refused: the board read
  // above and this write are two steps, and a stale root attempt that read its task
  // live can land here after a follow-up opened the record, where its attempt fences
  // (one task's counters) say nothing. A stale open in that window is the read-then-
  // write limit described above.
  if (!opens && existing?.taskId != null && existing.taskId !== identity.taskId) return "refused";
  const sameTask =
    existing?.taskId === identity.taskId &&
    (existing?.incarnationId == null || identity.incarnationId === undefined || existing.incarnationId === identity.incarnationId);
  if (sameTask && existing?.attempt != null && existing.attempt > identity.attempt) return "refused";
  if (
    identity.turn !== undefined &&
    sameTask &&
    existing?.attempt === identity.attempt &&
    existing.turn != null &&
    existing.turn > identity.turn
  ) {
    return "refused";
  }

  await runs.upsert(identity.topic, {
    ...update,
    attempt: identity.attempt,
    ...(identity.turn !== undefined ? { turn: identity.turn } : {}),
    ...(identity.incarnationId !== undefined ? { incarnationId: identity.incarnationId } : {}),
    taskId: identity.taskId,
    updatedAt: Date.now(),
  });
  return "applied";
}

/**
 * Open the row for a new attempt: record what it already knows, and clear
 * everything it cannot yet report.
 *
 * **Called before the attempt waits for anything**, so the row never describes
 * a displaced attempt while its replacement waits for the checkout, and an
 * attempt that dies during provisioning has already cleared the last one's
 * session, cost and reason. Safe only because **nothing reads this row for
 * previous-attempt data**: that arrives on `ModeRunContext`.
 *
 * The attempt's own session is written here, not left for the verdict: an
 * attempt a person's turn stopped never reaches the verdict, and the door finds
 * the row by this field.
 */
export async function openRunRecord(
  ctx: CollectionHoldingContext,
  identity: AttemptIdentity,
  opened: {
    workspacePath: string;
    branch: string;
    childSessionId: string;
    run?: number;
    runKey?: string;
    requestIds?: string[];
    landedPullRequests?: string[];
    /** The run settings this attempt froze: only on the attempt that finds them unset. */
    frozen?: FrozenRunSettings;
    /** The root of the chain the attempt's task is of ({@link chainRootOf}). */
    chainRoot: string;
  },
): Promise<RunRecordWrite> {
  return writeRunRecord(
    ctx,
    identity,
    {
      ...ATTEMPT_SCOPED_CLEAR,
      ...(opened.frozen === undefined
        ? {}
        : {
            frozenHarness: opened.frozen.harness,
            frozenModel: opened.frozen.model,
            frozenPlan: opened.frozen.plan,
            frozenReview: opened.frozen.review,
            frozenMode: opened.frozen.mode,
            frozenModelRefusal: opened.frozen.modelRefused ?? null,
          }),
      chainRoot: opened.chainRoot,
      workspacePath: opened.workspacePath,
      branch: opened.branch,
      childSessionId: opened.childSessionId,
      ...(opened.run !== undefined ? { runs: opened.run, runKey: opened.runKey ?? null } : {}),
      ...(opened.requestIds !== undefined ? { requestIds: opened.requestIds } : {}),
      ...(opened.landedPullRequests !== undefined ? { landedPullRequests: opened.landedPullRequests } : {}),
      outcome: "running",
    },
    true,
  );
}

/** The root of the follow-up chain `task` is of, as it was filed: a follow-up's `followUpOf` (its root, by contract), or a root's own id. */
export function chainRootOf(task: { readonly id: string; readonly followUpOf?: string }): string {
  return task.followUpOf ?? task.id;
}

/** The run settings a task's first claim freezes on its run record. */
export const frozenRunSettingsSchema = z.object({
  harness: z.string(),
  model: harnessModelSchema.nullable(),
  plan: z.boolean().nullable(),
  review: z.boolean(),
  mode: z.string(),
  /** Why the claim refused the task's own model, naming it, when it froze the harness's default instead. */
  modelRefused: z.string().nullable().optional(),
});

/** What {@link frozenRunSettingsSchema} holds. */
export type FrozenRunSettings = z.infer<typeof frozenRunSettingsSchema>;

/**
 * The run settings a run record froze, or `undefined` for a row that froze
 * none: one stored before this change, or one no claim opened yet. With
 * `task`, a record another task wrote, or another incarnation of this task's
 * id (a task deleted and filed again under it), froze none for this one. A
 * record naming no incarnation is taken only by a task that names none either.
 *
 * `task.chainRoot` takes a record another task wrote when the record names the
 * same root ({@link chainRootOf}): a follow-up continues its chain's run, so the
 * settings that run froze are the follow-up's. The chain is the one each task
 * was filed with, so a chain task deleted never changes which records a
 * follow-up takes. A record carrying no chain (stored before chains were
 * written) is taken by no other task.
 */
export function frozenRunSettingsOf(
  record: Partial<RunRecordState> | undefined,
  task?: {
    readonly taskId: string;
    readonly incarnationId?: string | null;
    readonly chainRoot?: string;
  },
): FrozenRunSettings | undefined {
  if (record == null || typeof record.frozenHarness !== "string" || typeof record.frozenMode !== "string") return undefined;
  if (task !== undefined) {
    if (record.taskId != null && record.taskId !== task.taskId) {
      if (task.chainRoot === undefined || record.chainRoot !== task.chainRoot) return undefined;
    } else if (task.incarnationId != null && record.incarnationId !== task.incarnationId) {
      return undefined;
    }
  }
  return {
    harness: record.frozenHarness,
    model: record.frozenModel ?? null,
    plan: record.frozenPlan ?? null,
    review: record.frozenReview === true,
    mode: record.frozenMode,
    modelRefused: record.frozenModelRefusal ?? null,
  };
}

/** Read one issue-phase's row, or `undefined` when nothing has opened it. */
export async function readRunRecord(
  ctx: CollectionHoldingContext,
  topic: string,
): Promise<RunRecordState | undefined> {
  const ref = await collectionRef(ctx, RUNS).getOptional(topic);
  return ref?.state as RunRecordState | undefined;
}

/**
 * Find one issue's run of a mode: under `<epic>/<issue>/<name>` first, then,
 * when that key is absent, under `spelled`, the segment as the task itself
 * spelled it, when that differs from `name` (its folded form). Before the key
 * folded, that spelling was the key. The segment it was found under is the
 * run's from then on; nothing is copied to the new key. Found under neither,
 * it is a new run, keyed by `name`.
 *
 * The `spelled` key is this task's only: a record there that names another
 * task (`taskId`) is another task's run, so it counts as absent and the task
 * opens a new run under `name`. A record that names no task is read as the
 * task's. Pass the reading task's id whenever it is known, or, for a task whose
 * run another task's record continues (a follow-up, its chain's), a test of
 * whether a record's task id is this run's.
 */
export async function readModeRunRecord(
  ctx: CollectionHoldingContext,
  epic: string,
  issue: string,
  name: string,
  taskId?: string | ((recordedTaskId: string) => boolean),
  spelled?: string,
): Promise<{ segment: string; topic: string; record: RunRecordState | undefined }> {
  const isThisRun = typeof taskId === "string" ? (id: string) => id === taskId : taskId;
  const topic = runTopic(epic, issue, name);
  const record = await readRunRecord(ctx, topic);
  const fresh = { segment: name, topic, record };
  if (record !== undefined) return fresh;
  if (spelled === undefined || spelled === name) return fresh;
  const olderTopic = runTopic(epic, issue, spelled);
  const found = await readRunRecord(ctx, olderTopic);
  const anotherTasks = isThisRun !== undefined && found?.taskId != null && !isThisRun(found.taskId);
  return found !== undefined && !anotherTasks ? { segment: spelled, topic: olderTopic, record: found } : fresh;
}

/**
 * The session `record` says attempt `attempt` (or a later one) confirmed, or
 * `null`. A session left by an earlier attempt is not this attempt's: it opens
 * by clearing it, so until then the attempt has confirmed nothing. A record
 * written before attempts were recorded counts its session as the current one.
 */
function sessionConfirmedBy(
  record: { sessionId?: string | null; attempt?: number | null } | undefined,
  attempt: number,
): string | null {
  if (typeof record?.sessionId !== "string") return null;
  if (record.attempt != null && record.attempt < attempt) return null;
  return record.sessionId;
}

/**
 * The session attempt `attempt` (or a later one) has confirmed, as STORED now,
 * or `null` while it has confirmed none.
 *
 * {@link readRunRecord} answers from what this request read first, which is
 * wrong for a wait: the harness confirms its session from another request. A
 * no-op conditional update reads the committed row. A row this request never
 * saw stays unseen, so the door keeps its turn before it reads.
 */
export async function readConfirmedSession(
  ctx: CollectionHoldingContext,
  topic: string,
  attempt: number,
): Promise<string | null> {
  const ref = await collectionRef(ctx, RUNS).getOptional(topic);
  if (ref === undefined) return null;
  const sessionId = await readCommitted<Record<string, unknown>, string | null>(ref, (current) =>
    sessionConfirmedBy(current as { sessionId?: string | null; attempt?: number | null } | undefined, attempt),
  );
  return sessionId ?? null;
}

/** One row as {@link ReadableCollection.getOptional} hands it back: its state, and the write a committed read runs through. */
interface ReadResource extends UpdateStateRunner<Record<string, unknown>> {
  state: unknown;
  path: string;
}

/**
 * The slice of a collection ref this module uses. Structural, so the board's
 * ledger (whose rows are the substrate's `Task`) resolves through the same
 * helper.
 */
interface ReadableCollection {
  getOptional(key: string): Promise<ReadResource | undefined>;
  upsert(key: string, update: Record<string, unknown>): Promise<unknown>;
  list(prefix?: string): Promise<Array<{ state: unknown; path: string }>>;
}

/**
 * A block or harness callback that holds the run-record collection. The
 * resolver takes only the registry so a harness feed can write records
 * without casting its callback context to the full BlockContext.
 */
export interface CollectionHoldingContext {
  resources?: unknown;
}

/** Resolve a declared collection, failing loudly rather than writing nowhere. */
export function collectionRef(
  ctx: CollectionHoldingContext,
  accessor: string,
): ReadableCollection {
  const ref = (ctx.resources as Record<string, unknown> | undefined)?.[accessor];
  if (ref === undefined || typeof (ref as ReadableCollection).upsert !== "function") {
    throw new Error(
      `[harness-manager] the "${accessor}" collection is not registered on this flow — ` +
        `the run record cannot be written, and a silent miss here is the lying ` +
        `status row this package exists to remove.`,
    );
  }
  return ref as ReadableCollection;
}
