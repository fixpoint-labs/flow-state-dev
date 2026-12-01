// FIX-1179 / FIX-1246; LAB-139; LAB-154.
/**
 * `runs/**` — one row per issue-phase, and the fence that keeps it honest.
 *
 * The row is conductor's own bookkeeping: which checkout a run was given, which
 * harness session it was, how the last attempt ended and why. It is **not** the
 * association a resume reads from — that is a typed top-level field on the task
 * and is designed separately. Nothing here stands in for it.
 *
 * ## Two vocabularies, never interchangeable
 *
 * The collection's pattern prefix is prepended for you, so a call that already
 * spells `runs/` writes `runs/runs/…` that no prefix filter then matches.
 *
 * - **Bare topic** — `<epic>/<issue>/<phase>`. Every collection call takes this.
 * - **Storage key** — `runs/<epic>/<issue>/<phase>`. What the collection
 *   produces, what `ref.path` returns, what a route's `topicPrefix=` carries.
 *
 * `**` and not `*`: a single wildcard matches exactly one segment, so a
 * multi-segment topic would resolve nothing on every read and every write.
 *
 * ## `user`-scoped, same principal as the board
 *
 * This was session-scoped with lineage sharing, on the reasoning that the run
 * record has no need to outlive the session that wrote it. That reasoning was
 * wrong, and the way it was wrong is worth keeping written down.
 *
 * `sharedToLineage` gives one identity across *a* session's lineage, and a
 * new coordinator session is a different lineage root. So a `status` call from
 * a new session returned the board row and `run: null` — measured, not
 * theorised — losing the failure reason, the harness session, the cost and the
 * checkout. The board row said the job was done and the record of what it did
 * was simply absent. **A silent partial answer**, which is the same family of
 * defect this whole lab exists to remove.
 *
 * It reached ordinary use, too: the CLI mints a fresh session per invocation
 * unless one is named, so the documented `seed` / `wake` / `status` sequence
 * was three lineages.
 *
 * The board is `user`-scoped so a later coordinator session still sees the job
 * (D-4). This issue's success criterion is that what the run DID is readable
 * afterwards without opening a transcript. A companion ledger at a different
 * scope cannot satisfy that, so it sits at the same scope as the board.
 *
 * **Retention is a named limit.** Nothing prunes these rows, and at
 * `user` scope they outlive every session. Acceptable while a conductor runs
 * one issue at a time; a board driving many issues over a long life needs a
 * retention policy, which is deliberately not built here.
 *
 * ## The session id IS read back, and the rules that make that safe
 *
 * **This ledger is where an attempt's harness session lives, and the next
 * attempt resumes from it**. It was observability-only before that,
 * and the note here said so; the note is gone rather than softened, because a
 * contract that describes the opposite of the code instructs the next
 * maintainer to preserve the wrong thing.
 *
 * Three rules make the read safe, and all three are load-bearing:
 *
 * - **`sessionId` means the session the harness CONFIRMED it was in.** The
 *   harness's own session hook is its sole writer, firing when the vendor names
 *   the session. Nothing writes back the id that was *sent* — not the verdict,
 *   not a failure path.
 * - **Every attempt's opening write clears it** (see `ATTEMPT_SCOPED_CLEAR`).
 *   So an attempt whose harness never named a session leaves it `null`.
 * - **There is no fallback.** An empty field is never backfilled from a run
 *   handle. A resume the vendor refused can return a handle still carrying the
 *   dead id, and recording that is what made a dead session resume forever.
 *
 * Together those make a lost session self-heal: it is asked for once, and the
 * attempt after that starts fresh.
 *
 * **This is still not the task-owned resume association.** That is a typed
 * top-level field on the task and is designed separately; nothing here
 * stands in for it, and nothing drains this in its place. What this row carries is the manager's own record of its own runs.
 *
 * The checkout path is still **derived** from the durable task rather than read
 * back from here (see `./workspace`). This row records a copy. That has not
 * changed and does not change with the scope: a copy, never a source.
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

// BR-27.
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

// BP-023.
/**
 * One issue-phase's run record.
 *
 * Every field is `.nullable().default(null)` so a row written by an
 * older shape still parses, and so the **attempt-scoped** half can be cleared
 * to `null` rather than merely omitted — `upsert` patch-merges, so an omitted
 * field survives from the previous attempt's write.
 */
export const runRecordStateSchema = z.object({
  /**
   * The board row's `attempts` at the moment this attempt opened the row.
   *
   * A monotonic backstop under the board-claim fence below, not the fence
   * itself. See {@link writeRunRecord}.
   */
  attempt: z.number().nullable().default(null),
  // FIX-2133 D3.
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
  // FIX-2578; BP-030.
  /**
   * The requests that ran this task's turns, oldest first, kept across its
   * attempts and turns: a pull request on the session's record
   * stamped with one of them is this task's. Written only by a manager that
   * waits on pull requests (`awaitPullRequests`). `null` on a record written
   * before it was kept, or by a manager that doesn't.
   */
  requestIds: z.array(z.string()).nullable().default(null),
  // FIX-2781; BP-030.
  /**
   * The pull requests a person's accept on this task landed on (their
   * `pullRequestKey`s), kept across its attempts and turns: the only ones a
   * later turn pushes to unasked. A pull request seen on the branch, or one the
   * coding session opened, is not one. Written whether or not the manager waits
   * on pull requests; a record of another task under the same id starts it
   * over. `null` on a record written before it was kept, read as none.
   */
  landedPullRequests: z.array(z.string()).nullable().default(null),
  // FIX-2578; BP-030.
  /**
   * The output the turn that held the task on its pull requests would have
   * settled with, on that attempt: what a wake that finds them
   * merged completes the task with, no harness run between. Never cleared by
   * an attempt's opening write; a wake reads it only on the same attempt.
   * `null` until a turn holds.
   */
  waitOutput: z.object({ attempt: z.number(), output: z.unknown() }).nullable().default(null),
  // FIX-2578; BP-030.
  /**
   * The external wait whose wake a turn last read the pull requests for:
   * a wait is woken once, so a later turn of the task (a retry,
   * a question's answer) never reads it as its wake again. `null` until a
   * wake.
   */
  wokeFor: z.string().nullable().default(null),
  // FIX-2900; BP-030.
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
  // BP-030.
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
  // BP-030.
  /**
   * The repository on this machine the checkout is a worktree of (the
   * place's `repo.clone`), written each time the checkout is provisioned. A
   * talk turn reads it to find the checkout's git dirs from the host's side.
   * `null` on a row written before this field existed, or for a files-only run.
   */
  repository: z.string().nullable().default(null),
  /** The branch {@link remote}'s run branch was cut from, recorded with it. */
  baseRef: z.string().nullable().default(null),
  // BP-030.
  /**
   * The commit {@link baseRef} named when the run's branch was cut, recorded
   * with it. Unlike a ref, nothing a run does can move it, so it is what a
   * run's own commits are counted from. `null` on a row written before this
   * field existed.
   */
  baseCommit: z.string().nullable().default(null),
  // BP-030.
  /**
   * The branch {@link baseRef} named when the run's branch was cut (for
   * `"HEAD"`, the branch the repository had checked out then): the one whose
   * tip a review reads the run against. `null` on a row written before this
   * field existed, or when the host didn't say.
   */
  baseBranch: z.string().nullable().default(null),
  // BP-030.
  /**
   * The cut the run's last settle read it against (`effectiveCut`): the base
   * branch's tip then, when the base came into the run's branch after
   * {@link baseCommit}, else the cut. Written on every settle, beside the decision, so a file's patch read
   * later reads as the review's files and the judge's did. A read re-guards
   * it against {@link baseCommit} (`effectiveCut` again), so a value left from
   * an earlier attempt can only ever be the cut or a commit past it. `null` on
   * a record written before it was kept, and the read keeps the cut.
   */
  effectiveCut: z.string().nullable().default(null),
  // BP-030.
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
  // BP-030.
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
  // BR-27.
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
  // BP-030.
  /**
   * The harness handle's `source` an older build wrote beside the session.
   * Never written now, and read by nothing: `source` can't tell two harnesses
   * apart, so the run settings frozen below decide which session a run resumes.
   * Kept so a row stored with it still parses.
   */
  source: z.string().nullable().default(null),
  // FIX-2878 D1, D2; BP-030.
  /**
   * The run settings the task's first claim froze: the harness, the model
   * (`null` for the harness's default), the plan setting (always `true` on a
   * plan harness; `null` on a record frozen before plan was resolved, read as
   * its harness implies),
   * the review mode and the task's mode. Written once, by the attempt that
   * finds them unset, and kept across attempts: every later attempt, steer,
   * message and door talk reads them, so a change to a worker's file or an
   * app's default never reaches a task already claimed. All `null` on a row
   * stored before this change, whose next claim freezes them and starts a
   * fresh session (D2).
   */
  frozenHarness: z.string().nullable().default(null),
  frozenModel: harnessModelSchema.nullable().default(null),
  frozenPlan: z.boolean().nullable().default(null),
  frozenReview: z.boolean().nullable().default(null),
  frozenMode: z.string().nullable().default(null),
  // FIX-2878.
  /**
   * Why the first claim refused the model the task carried (one its harness
   * doesn't list, or a list that failed), naming it: the run froze the
   * harness's default instead. `null` when nothing was refused, and on a row
   * stored before the check.
   */
  frozenModelRefusal: z.string().nullable().default(null),
  // FIX-2878; BP-030.
  /**
   * A plan harness's run: what its checkout ignored and its repository's git
   * settings when the checkout was made (`ignoredInventory`, `null` past its
   * cap; `gitSettingsDigest`), which the plan-run check compares after each
   * turn. Taken once per checkout and kept across attempts, so a write an
   * earlier attempt left is never taken as the baseline. `null` on any other
   * run, and on a record from before it was kept, whose next provision takes it.
   */
  // FIX-2878; BP-030.
  /**
   * Whether an agent turn has run in the record's checkout: `false` when the
   * record was first opened, `true` once a plan run's turn is about to start.
   * Only a checkout no turn ran in (or one this provision made) may take a
   * {@link planBaseline}. `null` on a record from before it was kept, read as
   * "a turn may have run", so such a record without a baseline fails closed.
   */
  agentTurnRan: z.boolean().nullable().default(null),
  planBaseline: z
    .object({ ignored: z.record(z.string(), z.string()).nullable(), settings: z.record(z.string(), z.string()).nullable() })
    .nullable()
    .default(null),
  // BP-030.
  /**
   * The follow-up chain the task that last opened the record is of: its root's
   * id and the root's incarnation, as that task was filed with them
   * (`Task.followUpOf`, `Task.followUpOfIncarnationId`), or its own for a root.
   * A follow-up takes a record another task of its chain wrote by these, never
   * by which tasks are still on the board. `null` on a record stored before
   * they were written, and on one a task carrying no chain opened: no other
   * task takes such a record.
   */
  chainRoot: z.string().nullable().default(null),
  chainRootIncarnationId: z.string().nullable().default(null),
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
  // BP-030.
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
 * The collection. Not client-readable, deliberately: the read surface is the
 * flow's zero-model `status` action, which reads the board row beside these
 * fields server-side. A second read surface would be a second answer, and this
 * one could not carry the half that decides completion.
 */
export const runRecordCollection = defineResourceCollection({
  pattern: `${RUNS}/**`,
  // Same principal as the board, so a `status` call from any coordinator
  // session answers with the run row rather than `null`. `sharedToLineage`
  // is not passed and would be rejected here — `user` scope already spans every
  // session the principal touches, which is a superset of what lineage sharing
  // gave and is what the child session needs too.
  scope: "user",
  prefetchMode: "lazy",
  stateSchema: runRecordStateSchema,
});

/**
 * The bare topic for one run. Never carries the `runs/` prefix.
 *
 * **Led by the epic**, for the reason D-4 partitions the board: `runs/**` is one
 * collection every epic writes, and a later coordinator session of *this* epic
 * must read *this* epic's row. Without the discriminator, two epics driving one
 * issue-phase resolve the same topic and either manager overwrites the other's
 * checkout, session, cost and outcome — `run:` present and belonging to someone
 * else, which is a silent WRONG answer rather than the missing one the scope
 * fold closed.
 *
 * The rule this applies: a key two boards write, whose reader is a JOB, needs
 * the board's discriminator. A key whose reader is a PERSON does not.
 *
 * Three segments, which `runs/**` matches and `runs/*` would not.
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
 * Cleared to `null` by the opening upsert — **unconditionally, at the open**
 * rather than on each exit. One convergence point instead of an obligation
 * every exit path has to remember, and the exit that most needs it (a throw,
 * which carries no session id at all) is exactly the one with no tidy handler
 * to put it in. Without this, a debugger following the row's session id after a
 * thrown attempt lands in the PREVIOUS attempt's session, with nothing on the
 * row saying so.
 *
 * **The list is derived from what the verdict can carry, not maintained beside
 * it.** Everything the run reports when it gets far enough — session id,
 * terminal text, usage, cost — belongs here, plus the two runtime ids and the
 * reason. A field that is attempt-scoped and missing from this object is a row
 * that lies about that field alone, silently, and only on the attempts that
 * could not report it. Add to the verdict, add here.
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
  // FIX-2133 D3.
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
 * The statuses in which an attempt still owns its task.
 *
 * The counter alone is not ownership: `reclaim()` returns a task to `pending`
 * without touching `attempts`, so in the window between a reclaim and the next
 * claim a displaced worker matches the counter by construction. This mirrors
 * the substrate's own `ATTEMPT_OWNED_STATUSES` rather than guessing at it.
 */
const ATTEMPT_OWNED_STATUSES = new Set(["in_progress"]);

/** The board row as the fence reads it. */
function readClaim(state: unknown): ClaimView | undefined {
  if (state === undefined) return undefined;
  return state as ClaimView;
}

/**
 * The substrate's lease rule, mirrored here for the same reason
 * {@link ATTEMPT_OWNED_STATUSES} is: this file reads the board through a
 * structural interface and does not import the `Task` type.
 *
 * **Why the fence needs it as well as the status.** The substrate refuses a
 * settlement on a lapsed lease exactly as it refuses one on a lost claim —
 * both return `"lost-claim"`. A fence that mirrors only the status half admits
 * the write the substrate would reject, and the two then disagree in the one
 * direction that matters: the board row stays open while the run record reads
 * `succeeded`. That disagreement is the lying status row this lab exists to
 * remove, so the conjunct is taken from the same rule rather than reasoned
 * about separately.
 *
 * Only `in_progress` rows can lapse, which is the behaviour the substrate has
 * too.
 *
 * **The clock is the wall clock, and that is a limit.** A lease is a
 * comparison, and a comparison needs one clock; the board collection's own is
 * the right one. It is not reachable here — the fence reads the board as a
 * plain resource collection, which exposes no `now()`. The board's clock
 * defaults to `Date.now` and this lab injects no other, so today the two agree.
 * If one is ever injected, this comparison is what breaks: a live attempt would
 * read as lapsed and a lapsed one as live.
 */
function leaseHasLapsed(claim: ClaimView, now: number): boolean {
  if (claim.status !== "in_progress") return false;
  return claim.leaseUntil != null && claim.leaseUntil <= now;
}

/**
 * Write one attempt's fields onto its issue-phase row — or refuse, if this
 * attempt is no longer the live one (obligation A).
 *
 * ## The fence reads the BOARD, not this row
 *
 * A lapsed lease does not terminate the attempt that held it, so two attempts
 * can be alive at once and the board's own write fence covers task settlement
 * only — it reaches neither this record nor the working tree.
 *
 * The obvious fence is row-local: stamp the attempt on the row and refuse a
 * write from a lower one. **It does not hold, and the reason is an ordering
 * rather than a bug in the idea.** A row-local fence has to permit
 * same-attempt progress, or the live attempt could never write at all — so a
 * displaced attempt writing while the row still carries *its own* marker is
 * permitted, and there is a real window in which that is the state of the
 * world: the replacement attempt spends it waiting for ownership of the
 * checkout, so it has not reached this row yet.
 *
 * So the authority is the board row, which has carried the replacement's claim
 * since the moment it was made — `attempts` was incremented inside the claim
 * write, before anything was dispatched. An attempt is live exactly when the
 * board's counter still matches the one it was handed AND the row is in a
 * status an attempt owns AND its lease has not lapsed — the same three the
 * substrate settles on. Same-attempt progress is permitted by equality, so the
 * live attempt writes freely.
 *
 * The row-local check is kept underneath as a monotonic backstop for the window
 * where the board read itself could be stale. Neither is sufficient alone.
 *
 * ## What this does not close — two limits, and they are different
 *
 * **ABA.** A task deleted and recreated under the same issue-phase while a
 * displaced worker is still alive resets the counter, so an attempt-aware or
 * monotonic fence can accept a stale write from the old incarnation. Closing
 * that would need the task board to pass claim identity (`incarnationId`)
 * through to the worker, which it does not — `TaskWorkerInput` carries neither
 * that nor `createdAt`. Framework work, outside this lab's boundary. On a
 * board read from the claim it is closed where the row carries an
 * incarnation: the manager keeps the one its run opened on
 * ({@link AttemptIdentity.incarnationId}) and refuses a write to a row of
 * another.
 *
 * **The read-then-write window.** The reads above and the upsert below are not
 * one atomic operation. A replacement claim landing between them lets the
 * displaced attempt's write through: it read `attempts === N`, the board moved
 * to `N + 1`, and the write applies anyway. Closing *that* needs a conditional
 * resource write — a compare-and-swap the collection API does not offer — so it
 * is also framework surface rather than something ordering inside this file can
 * fix.
 *
 * **What bounds it**, and why it is a narrow stale field rather than a lost
 * run: the board row is untouched (the substrate fences settlement itself, so
 * completion is never affected), the monotonic check makes the damage
 * non-repeating once the replacement has written, and the replacement's own
 * opening upsert overwrites every attempt-scoped field on the way in. So the
 * observable worst case is a run-record field that is briefly the displaced
 * attempt's, corrected when the live attempt opens the row.
 *
 * Both are named here so neither is mistaken for a bug or for a task.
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
  // (written before records named theirs) is compared with no task's either (BP-030): under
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

// FIX-1690.
/**
 * Open the row for a new attempt: record what this attempt already knows, and
 * clear everything it cannot yet report.
 *
 * **Called before the attempt waits for anything.** Two defects live in the
 * gap between a claim and this write, and both close by moving it first:
 *
 * - the replacement attempt's marker reaches the row before it blocks on
 *   checkout ownership, so the row never sits describing the attempt that was
 *   displaced; and
 * - an attempt that dies during provisioning or prompt construction has
 *   already cleared the previous attempt's session, cost and reason, so the
 *   board's new failure count and this row cannot disagree about which run
 *   they describe.
 *
 * Ordering it before the prompt is safe **only because nothing reads this row
 * for previous-attempt data.** That was not true when the claim was first
 * written: the implement prompt read `sessionId` off the row to name the last
 * attempt's harness session, and the clear meant it always saw `null`. The
 * carry-forward a mode needs now arrives on `ModeRunContext` — the failure
 * reason from the board's own `feedback`, the previous session captured by the
 * manager before this write. A phase reading this row for anything the clear
 * touches is the same defect returning.
 *
 * **The attempt's own session is known at the open**, so it is written here and
 * not left for the verdict: an attempt a person's turn stopped never reaches
 * the verdict, and the door finds the row of a run whose next attempt has not
 * linked yet by this field.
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
    /** The chain the attempt's task is of ({@link runChainOf}); `undefined` for one that carries none. */
    chain?: RunChain;
    /** `false` on a record this attempt is the first to open: no agent turn has run in its checkout yet. */
    agentTurnRan?: false;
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
      ...(opened.agentTurnRan === undefined ? {} : { agentTurnRan: opened.agentTurnRan }),
      chainRoot: opened.chain?.root ?? null,
      chainRootIncarnationId: opened.chain?.rootIncarnationId ?? null,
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

/** The follow-up chain a task is of: its root's id and that root's incarnation. */
export interface RunChain {
  readonly root: string;
  readonly rootIncarnationId: string;
}

/**
 * The chain `task` is of, as it was filed: a follow-up's root and the root's
 * incarnation it was filed against, or a root's own id and incarnation.
 * `undefined` for a task stored before it carried them.
 */
export function runChainOf(task: {
  readonly id: string;
  readonly incarnationId?: string | null;
  readonly followUpOf?: string;
  readonly followUpOfIncarnationId?: string;
}): RunChain | undefined {
  if (task.followUpOf !== undefined) {
    return task.followUpOfIncarnationId === undefined ? undefined : { root: task.followUpOf, rootIncarnationId: task.followUpOfIncarnationId };
  }
  return task.incarnationId == null ? undefined : { root: task.id, rootIncarnationId: task.incarnationId };
}

// FIX-2878 D1.
/** The run settings a task's first claim freezes on its run record. */
export const frozenRunSettingsSchema = z.object({
  harness: z.string(),
  model: harnessModelSchema.nullable(),
  plan: z.boolean().nullable(),
  review: z.boolean(),
  mode: z.string(),
  // FIX-2878.
  /** Why the claim refused the task's own model, naming it, when it froze the harness's default instead. */
  modelRefused: z.string().nullable().optional(),
});

/** What {@link frozenRunSettingsSchema} holds. */
export type FrozenRunSettings = z.infer<typeof frozenRunSettingsSchema>;

// BP-030. FIX-2878 amendment, 2026-11-29: follow-up chains.
/**
 * The run settings a run record froze, or `undefined` for a row that froze
 * none: one stored before this change, or one no claim opened yet. With
 * `task`, a record another task wrote, or another incarnation of this task's
 * id (a task deleted and filed again under it), froze none for this one. A
 * record naming no incarnation is taken only by a task that names none either.
 *
 * `task.chain` takes a record another task wrote when the record names the
 * same chain ({@link RunChain}): a follow-up continues its chain's run, so the
 * settings that run froze are the follow-up's. The chain is the one each task
 * was filed with, so a chain task deleted, or a root deleted and filed again
 * under its id, never changes which records a follow-up takes. A task or a
 * record carrying no chain (stored before chains were written) takes, and is
 * taken by, no other task's record: it starts fresh.
 */
export function frozenRunSettingsOf(
  record: Partial<RunRecordState> | undefined,
  task?: {
    readonly taskId: string;
    readonly incarnationId?: string | null;
    readonly chain?: RunChain;
  },
): FrozenRunSettings | undefined {
  if (record == null || typeof record.frozenHarness !== "string" || typeof record.frozenMode !== "string") return undefined;
  if (task !== undefined) {
    if (record.taskId != null && record.taskId !== task.taskId) {
      if (task.chain === undefined || record.chainRoot !== task.chain.root || record.chainRootIncarnationId !== task.chain.rootIncarnationId) return undefined;
    } else if (task.incarnationId != null && record.incarnationId !== task.incarnationId) {
      // A task with an incarnation never takes a record naming none: that record is from a task
      // stored before incarnation ids, which this one, filed again under its id, is not.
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

// BP-030.
/**
 * Find one issue's run of a mode: under `<epic>/<issue>/<name>` first, then,
 * when that key is absent and the mode names a `formerName`, under the former
 * key. The segment it was found under is the run's from then on; nothing is
 * copied to the new key. Found under neither, it is a new run, keyed by `name`.
 *
 * `spelled` is the segment as the task itself spelled it, when that differs
 * from `name` (its folded form). Before the key folded, that spelling was the
 * key, so it is read after `name` and before the former key.
 *
 * Every key but `name` is this task's only: a record there that names another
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
  mode: { readonly name: string; readonly formerName?: string },
  taskId?: string | ((recordedTaskId: string) => boolean),
  spelled?: string,
): Promise<{ segment: string; topic: string; record: RunRecordState | undefined }> {
  const isThisRun = typeof taskId === "string" ? (id: string) => id === taskId : taskId;
  const topic = runTopic(epic, issue, mode.name);
  const record = await readRunRecord(ctx, topic);
  const fresh = { segment: mode.name, topic, record };
  if (record !== undefined) return fresh;
  for (const older of [spelled, mode.formerName]) {
    if (older === undefined || older === mode.name) continue;
    const olderTopic = runTopic(epic, issue, older);
    const found = await readRunRecord(ctx, olderTopic);
    const anotherTasks = isThisRun !== undefined && found?.taskId != null && !isThisRun(found.taskId);
    if (found !== undefined && !anotherTasks) return { segment: older, topic: olderTopic, record: found };
  }
  return fresh;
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

// FIX-1735.
/**
 * The session attempt `attempt` (or a later one) has confirmed, as STORED now,
 * or `null` while it has confirmed none.
 *
 * {@link readRunRecord} answers from what this request read first, which is right
 * for a decision made once and wrong for a wait: the harness confirms its
 * session from another request, and this one would never see it. A conditional
 * update that returns what it finds and changes nothing reads the committed
 * row, and writes nothing. A row this request never saw stays unseen, since
 * its absence is remembered too; the door keeps its turn before it reads, so
 * an attempt that opens a row it never saw takes that turn itself.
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

/**
 * The slice of a collection ref this module uses, resolved by accessor key.
 *
 * Structural rather than typed against `ResourceCollectionRef` so the board's
 * ledger — whose row shape is the substrate's `Task`, not ours — resolves
 * through the same helper.
 */
/** One row as {@link ReadableCollection.getOptional} hands it back: its state, and the write a committed read runs through. */
interface ReadResource extends UpdateStateRunner<Record<string, unknown>> {
  state: unknown;
  path: string;
}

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
        `status row this lab exists to remove.`,
    );
  }
  return ref as ReadableCollection;
}
