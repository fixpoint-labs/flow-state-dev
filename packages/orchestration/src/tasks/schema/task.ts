/**
 * Task schema: the work-unit shape every claim order, worker and pattern operates on. `input` /
 * `output` are `unknown` here; `Task<TInput, TOutput>` narrows them for consumers.
 */
import { z } from "zod";
import { attachmentReferenceSchema } from "@flow-state-dev/core/attachments";
import { taskStatusSchema, type TaskStatus } from "./task-status";
import { taskSteerSchema } from "./steer";
import { taskHoldSchema } from "./hold";
import { taskSpendSchema } from "./spend";

/** What keeps a task open with no lease: the values of a row's `keptOpenBy`. */
export const taskKeptOpenBySchema = z.enum(["suspended", "filed", "steer"]);

/** The base Task schema. */
export const taskSchema = z.object({
  id: z.string(),
  goal: z.string(),
  /**
   * The filer's short label. Read names through `taskTitle(task)`, which derives one from `goal`
   * when unset.
   */
  title: z.string().optional(),
  /** Prose support text a worker reads (not a directive), distinct from the typed `input`. */
  context: z.string().optional(),
  /**
   * The brief's files: stored file references owned by the board's scope, handed to every run.
   * Set at filing by the filing path (never model input) and fixed once the task starts.
   */
  attachments: z.array(attachmentReferenceSchema).optional(),

  status: taskStatusSchema,
  attempts: z.number().int().nonnegative().default(0),
  /**
   * Retry budget: while `attempts < maxAttempts`, `fail()` re-pends with the error as `feedback`.
   * Unset: single attempt.
   */
  maxAttempts: z.number().int().positive().optional(),
  /**
   * This task's record against the collection's `maxTotalRetries`, written only by `fail()` inside
   * the routing write: retries `granted` (at authorization, so not derivable from `attempts`), and
   * `deniedByBudget`, which the board's `terminationReason` reads rather than inferring from the
   * count. Absent on a task that never failed (zero, not denied); not backfilled (see
   * `tasks/collection/task-caps.ts`).
   */
  retryLedger: z
    .object({
      /** Failure retries this task was authorized, since the upgrade. */
      granted: z.number().int().nonnegative(),
      /** True once a retry was refused because the collection's budget was spent. */
      deniedByBudget: z.boolean(),
    })
    .optional(),

  /**
   * How many times a dead worker's claim was handed back out. Its own budget, separate from
   * `maxAttempts`: recovery advances `attempts`, so `shouldRetryOnFail` subtracts this, or crashes
   * would spend the retries meant for real failures. Written and read in the recovering claim
   * write. Top level, never in `metadata` (which a model can patch), since it drives a terminal
   * settlement. Absent reads as zero.
   */
  abandonments: z.number().int().nonnegative().optional(),

  /**
   * Words sent into this task while open (`updateTask`'s `message`, or a session line). Written by
   * the collection's `steer`, append-only, at most `MAX_STEERS`. Every later attempt reads every
   * steer.
   */
  steers: z.array(taskSteerSchema).optional(),

  /**
   * The finished root task this one follows up (never another follow-up); runs in its session
   * with its worker. Written once at filing.
   */
  followUpOf: z.string().optional(),

  /**
   * The task whose request filed this one. Server-written at filing from the filer's own claim or
   * session, never input. Absent for a turn, screen or schedule.
   */
  filedByTask: z.string().optional(),

  /**
   * Where the task runs (filing setting): `"new"` session (default) or the delegate's `"ongoing"`
   * one. Never changed. Absent reads as `"new"`.
   */
  session: z.enum(["new", "ongoing"]).optional(),

  /**
   * Who hears the result (filing setting): `"filer"` (default) or `"conversation"`, which has one
   * attempt. Never changed.
   */
  resultTo: z.enum(["filer", "conversation"]).optional(),

  /** The workstream record the task goes to (filing setting). Never changed. */
  target: z.string().optional(),

  /** The session `target` resolved to at filing; server-written, top level so no caller reaches it. */
  targetSessionId: z.string().optional(),

  assignee: z.string().optional(),
  deps: z.array(z.string()).optional(),
  priority: z.number().optional(),
  leaseUntil: z.number().optional(),
  /**
   * The lease duration the current claim committed to. Stored, not derived: `leaseUntil -
   * updatedAt` drifts as soon as a field write moves `updatedAt` on a running task. Read through
   * {@link committedLeaseSpan}. Server-set.
   */
  leaseDurationMs: z.number().optional(),

  /**
   * Where the current attempt is running: the execution coordinate stamped in the claim write and
   * cleared when the claim ends. Not `assignee` (where work should run) nor `claim(workerId)`'s
   * trace label. Server-only, never sent to a client (`SERVER_ONLY_TASK_FIELDS`). Absent on a task
   * never claimed.
   */
  claimedBy: z
    .object({
      /** Session the claiming execution ran under (`ctx.session.identity.id`). */
      sessionId: z.string(),
      /** Request that performed the claim (`ctx.request.identity.id`). */
      requestId: z.string(),
      /** Tenant the claim ran under, when the deployment is multi-tenant. */
      tenantId: z.string().optional(),
    })
    .optional(),

  /**
   * Which run is working (or last worked) this task: session, request and attempt. Written by the
   * claim gate inside the run's own session (`linkRun`): only the run knows where it landed.
   * Cleared by the next claim; settlement keeps it. Client-visible so a UI can open the run (the
   * ids grant nothing). Absent on inline boards and before a run starts.
   */
  run: z
    .object({
      /** The session the run executes in (`ctx.session.identity.id` inside the run). */
      sessionId: z.string(),
      /** This attempt's request in that session (`ctx.request.identity.id`). */
      requestId: z.string(),
      /** The attempt that started the run — equal to `attempts` while it is the latest. */
      attempt: z.number().int().nonnegative(),
      /** When this attempt's first run started; a resume or a lease taken back keeps it. */
      startedAt: z.number().optional(),
    })
    .optional(),

  /**
   * What the task's runs spent, per admitted request (read folded via `taskSpendView`). Written
   * from inside the run through the identity-fenced `recordSpend`, so a failed attempt's tokens
   * land after settling. Never model-writable; client-visible through `listTasks` only. Kept
   * across retries.
   */
  spend: taskSpendSchema.nullable().optional(),

  input: z.unknown().optional(),
  output: z.unknown().optional(),
  /**
   * `output` is a worker-reported checkpoint (`reportProgress`). The latest checkpoint is the
   * output: completion keeps it, and failure or reclaim keep it too.
   */
  checkpointed: z.literal(true).optional(),
  /** The worker's last one-line progress note, for task views. Never the task's status. */
  statusNote: z.string().optional(),
  /**
   * How the ending cancel was made (`"tool"` or `"action"`), from how the caller was built. Absent
   * on a cascade or substrate cancel.
   */
  cancelledVia: z.enum(["tool", "action"]).optional(),
  error: z.string().optional(),
  feedback: z.string().optional(),

  labels: z.array(z.string()).optional(),
  metadata: z.record(z.unknown()).optional(),

  /**
   * Committed-write counter, bumped by every write. Declared here because the durable path's Zod
   * schema strips undeclared keys. Absent from a hand-written ref; read via `didWriteLand`, which
   * treats absence as "cannot tell".
   */
  revision: z.number().int().optional(),
  /**
   * Bounded, newest-last write receipts, appended only for a caller's write token, so a caller
   * whose call threw can learn whether its write committed. No enum fields: a durable `safeParse`
   * failure persists `{}`.
   */
  writeLog: z
    .array(
      z.object({
        /** The caller's write-token id. */
        id: z.string(),
        /** The revision this write committed at. */
        revision: z.number().int(),
      })
    )
    .optional(),
  /**
   * Has `writeLog` ever dropped a receipt? Stored, since "under the cap" is unsafe once the cap
   * changes (and would answer a confident "did not land" for a landed write).
   */
  writeLogTruncated: z.boolean().optional(),
  /**
   * Per-incarnation identity nonce, minted once (`crypto.randomUUID()`) at creation. `createdAt`
   * can't serve: a delete-then-recreate often lands in the same millisecond. Declared here for
   * `revision`'s reason. Read only through `didWriteLand`.
   */
  incarnationId: z.string().optional(),
  /**
   * The user whose request added this task, stamped from the session. Absent means "filer
   * unknown", never a match. Server-only.
   */
  createdBy: z.string().optional(),

  /**
   * The row's wait slot: one request waiting on its ending (`gateId`, `deadline`, `requestId`).
   * Taken by one conditional write (`markWait`). At the deadline it lapses rather than clears: an
   * ending written while that request still runs is held for it (`releaseWait`). Never
   * model-facing.
   */
  wait: z
    .object({
      gateId: z.string(),
      deadline: z.number(),
      /** The waiting request. Absent on a slot a filing wrote before it. */
      requestId: z.string().optional(),
      /** The deadline passed with the row still open: nobody is parked on it now. */
      lapsed: z.literal(true).optional(),
      /**
       * The waiting request is a plan's drain on a row it handed over. Kept while lapsed, so
       * `getTask`'s wait refuses the row (`wait_on_plan_step`) instead of taking the drain's slot.
       */
      drain: z.literal(true).optional(),
    })
    .optional(),

  /**
   * The waiting turn is owed its answer: written in the ending's write, cleared once delivered; a
   * board touch replays it, so a resume lost to a restart is never lost. Top level and
   * server-written, since it drives a resume.
   */
  resumeOwed: z.boolean().optional(),

  /**
   * What keeps this running task open while no worker holds it (no lease, so reclaim leaves it):
   * `"suspended"` (its request is suspended), `"filed"` (work it filed), `"steer"` (an untaken
   * steer's turn is on its way). Every ending and claim clears it. Not `held`, `holds` or `wait`.
   * Written by the claim gate (`setKeptOpenBy`).
   */
  keptOpenBy: taskKeptOpenBySchema.nullable().optional(),

  /**
   * What holds the task for a person: its own questions and confirms (`source.kind: "task"`) and
   * the mirror of a run's `suspendForUser` stop, oldest first. `openHolds` is the one predicate:
   * the claim skips a row with one, it settles only by cancel, and the Inbox lists open
   * `actor: "user"` holds. A cancel closes every hold. Written by `collection/holds` only. Rows
   * stored under `questions` are read here.
   */
  holds: z.array(taskHoldSchema).optional(),

  /**
   * The row's turn generation, advanced by every claim and carried on the ticket, so a turn's late
   * write never lands after its successor's claim. Absent reads as 0.
   */
  turn: z.number().int().nonnegative().optional(),

  /**
   * The last open own hold of a running task closed: it owes one more turn on the same attempt,
   * taken by the claim without using an attempt.
   */
  turnOwed: z.literal(true).optional(),

  /**
   * The turn generation that asked questions midway: that turn never settles or stops for the
   * user, across a resume too.
   */
  askedInTurn: z.number().int().nonnegative().optional(),

  /** Reopened by a user's retry and not claimed since; the next claim clears it. */
  retryPending: z.literal(true).optional(),

  /**
   * The filing request's tenant and org from its verified identity: `updateTask` reaches a row's
   * holds only for a caller in the same user, tenant and org. Server-only.
   */
  filedUnder: z.object({ tenantId: z.string().optional(), orgId: z.string().optional() }).optional(),

  /**
   * The wait on this row is over but the cancel that should have ended it failed; a board touch, or
   * whatever ends the row, pays it. Top level and server-written: it drives a cancel.
   */
  cancelOwed: z.boolean().optional(),

  /**
   * A cascade is owed for this row's ending (dependents of a failed or cancelled row, or the tasks
   * it filed under `cascadeFiled`), written in the ending's write so a crash leaves it owed. Due at
   * write + {@link CASCADE_DUE_MS}: the ending's pass pays at once, a board touch once past due.
   * Top level and server-written.
   */
  cascadeOwed: z
    .object({
      due: z.number(),
      /**
       * When the owing ending was written: a late payment cancels only what was filed by then, as a
       * retry's next attempt files under the same parent. Absent, the debt has no end time.
       */
      endedAt: z.number().optional(),
    })
    .optional(),

  /**
   * Who filed this row: the filing request's session (a follow-up copies its root's), from
   * server-set identity. Where its ending is delivered. `requestId`, when that request runs in the
   * filer's session, makes the notice wait until it ends. Absent on a ledger that delivers nothing.
   */
  filer: z.object({ sessionId: z.string(), requestId: z.string().optional() }).optional(),

  /** The task whose ending cancelled this row (a cascade's cancel). */
  causedBy: z.string().optional(),

  /**
   * A payload the filing code wrote for whatever runs the row (entry, session, what it reads).
   * No task tool or update reaches it, unlike `metadata`. Packed as `TaskWorkerInput.sealed`.
   */
  sealed: z.record(z.unknown()).optional(),

  createdAt: z.number(),
  updatedAt: z.number(),
  startedAt: z.number().optional(),
  completedAt: z.number().optional(),
});

/** Generic Task type; narrow `TInput` / `TOutput` at the worker boundary. */
export type Task<TInput = unknown, TOutput = unknown> = Omit<
  z.infer<typeof taskSchema>,
  "input" | "output"
> & {
  input?: TInput;
  output?: TOutput;
};

/**
 * The execution coordinate stamped into a claim write (`claimedBy`), so the backings take a
 * narrowed value rather than a `BlockContext`.
 */
export type TaskClaimIdentity = NonNullable<
  z.infer<typeof taskSchema>["claimedBy"]
>;

/** The run link a dispatched attempt writes onto its task — see {@link taskSchema}'s `run`. */
export type TaskRunLink = NonNullable<z.infer<typeof taskSchema>["run"]>;

/** One entry in {@link taskSchema}'s `writeLog` — a caller's write id and the revision it committed at. */
export type TaskWriteReceipt = NonNullable<
  z.infer<typeof taskSchema>["writeLog"]
>[number];

export type { TaskStatus };
