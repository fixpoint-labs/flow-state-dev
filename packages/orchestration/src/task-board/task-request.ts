// FIX-2077, rule 6; FIX-2086 D2; FIX-2133 D2; FIX-2133 D3.
/**
 * A request admitted for a dispatched task, and the one check that settles
 * the task at that request's end.
 *
 * **Done** means: a request for the task ended with a result, its background
 * work ended too, no steer is untaken by its attempt, and no filed work still
 * holds the task. The claim gate admits the task's own entry (`work`, and its
 * resume); {@link taskRequestAdmission} admits the other requests for it a
 * package runs in the task's session while it waits (a notice of a piece's
 * ending, a steer's turn). A message to the task's session is none of them:
 * it is conversation there, never part of the task; while the task's turn
 * runs, it runs after that turn. Every admitted
 * request ends at the same check, which runs after the
 * engine's last drain through its request-end seam (`onRequestEnded`), on every
 * way the request can end:
 *
 * - **completed** — the check. Done: the row completes with the latest
 *   checkpoint its worker reported, else the last answer a request that
 *   counts gave (the entry's, or a woken turn's). Not done: the row records
 *   what holds it (`keptOpenBy: "filed"`),
 *   keeps that answer as its output, and drops its lease, so no reclaim takes
 *   it back. The next request admitted for it checks again.
 * - **a steer no request of its attempt took**: one more turn
 *   before it settles. The check owes the task session's steer entry a wake,
 *   records `keptOpenBy: "steer"` with no lease (the answer kept as for any
 *   wait), and starts that entry at once; the entry admits a same-attempt
 *   request whose message is the steer, and its end checks again. Each turn
 *   takes at least one steer, so the steer cap bounds the turns.
 * - **suspended** — the row records the stop (`keptOpenBy: "suspended"`) and drops
 *   its lease (D1), in one write; a stop for a person, by the one predicate
 *   `isUserSuspension`, is mirrored in that write as the row's suspension hold
 *   (`Task.holds`), what it asks with it. The resume is admitted
 *   like any request, and its admission closes the mirror. A row a question
 *   holds takes no mirror (one wait per turn): the stop is cancelled instead,
 *   and the run resumes `cancelled`.
 * - **held** — the turn asked questions (`TaskCollectionRef.ask`): it ends
 *   unsettled, and writes nothing more. The last answer owes the next turn.
 * - **failed, interrupted** — the attempt fails, where it does today
 *   (a gate's rescue has usually done it already, and then this writes
 *   nothing).
 * - **aborted** — a person stopped the request: the task is cancelled.
 *
 * The check's writes outlive the request's abort (`writesOutliveAbort`), so a
 * stopped request settles its task at once, never at its lease's lapse.
 *
 * **Admission** re-mints the claim from the row, clears `keptOpenBy`, and gives
 * the row a lease again, renewed until the request ends. Admitting a turn the
 * row owes (its last question answered, or a steer no request took) is that
 * turn's claim: the write advances the turn generation, and the ticket is
 * minted again from the row it left. Only the task's own
 * entry is admitted while no request waits: any other request is admitted
 * only while the task is waiting, so two requests never check it at once.
 *
 * A context with no request-end seam (a hand-built test context) admits
 * nothing outside the gate, and the gate checks at its entry's last step.
 */
import { handler } from "@flow-state-dev/core";
import { isUserSuspension, suspendForUserKindOf } from "@flow-state-dev/core/types";
import { requestHostOf, dispatchThroughSeam, onRequestEnded, readRequestSpend, requestSpendSources, type RequestEndVerdict, type RequestEnding, type RequestSpend, type SuspensionAddress } from "@flow-state-dev/core/internal";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import {
  filedWorkKeepsOpen,
  leaseLapsed,
  ticketForClaim,
  type SuspensionHold,
  type Task,
  type TaskClaimTicket,
  type TaskCollectionRef,
  type TaskKeptOpenBy,
  type TaskWriteOutcome,
} from "../tasks";
import { DEFAULT_LEASE_DURATION_MS } from "../tasks/collection/internal";
import { MAX_QUESTION_PROMPT, type ExternalWait } from "../tasks/schema/hold";
import { readCommittedTask } from "../tasks/collection/read-committed";
import { requestStates } from "../tasks/helpers/request-states";
import { takenByRequest, untakenBy, untakenSteers } from "../tasks/steers";
import { ticketStillRunsTask } from "../tasks/collection/internal";
import { askedOnTicket, suspensionHoldOf } from "../tasks/collection/holds";
import { isTerminalStatus } from "../tasks/schema/task-status";
import { advisoryCancel, advisoryComplete, advisoryFail } from "../tasks/collection/advisory-write-back";
import { settleAtRequestEnd } from "./blocks/record-result";
import { StaleTaskClaimError, adoptLapsedLease } from "./stale-claim";
import { startLeaseRenewal, startTicker, type LeaseRenewalDriver, type Ticker } from "../tasks/lease-renewal";
import { stampLeaseRenewal, withLeaseRenewalScope } from "../tasks/lease-renewal-scope";
import { currentWorkerClaim, openWorkerClaimScope, stampCurrentClaim } from "./flow-policy-wiring";

/** What else holds a task open at a request's end, beside its own request (rule 6). */
export interface TaskEndRules {
  /**
   * Whether work the task filed still holds it. Default: a row on the task's
   * own ledger it filed (`filedByTask`) that is open or still owes its ending
   * (`filedWorkKeepsOpen`).
   */
  filedWorkKeepsOpen?: (ctx: BlockContext, task: Task, ledger: TaskCollectionRef) => Promise<boolean>;
  // FIX-2086 D2.
  /**
   * The internal entry, on the task session's own flow, that runs one more
   * turn for a steer no request of the attempt took. The check
   * starts it in the running session, with a wake owed for it first, and the
   * entry admits its request for the task. Absent: a steer that lands after a
   * request's last model call waits for the attempt's next request, if any,
   * and the task settles without it.
   */
  steerTurn?: { readonly entry: string };
}

// FIX-2086 D2.
/**
 * When a steer's owed turn falls due if its fast-path start was lost: write +
 * 2 s, the wake's due time.
 */
export const STEER_TURN_DUE_MS = 2_000;

/** One request admitted for a task, until its end. */
interface Admitted {
  readonly ctx: BlockContext;
  readonly ref: TaskCollectionRef;
  readonly ticket: TaskClaimTicket;
  readonly renewal: LeaseRenewalDriver | undefined;
  /** Whether this request's answer is the task's result: the entry's and a woken turn's are, a check's isn't. */
  readonly answerCounts: boolean;
  /** What the row waited on when this request was admitted. */
  readonly prior: TaskKeptOpenBy | undefined;
  readonly rules: TaskEndRules;
  /** The answer this request gave, once it gave one that counts. */
  answer?: { output: unknown };
  /** No request-end seam: the check runs where the answer is noted. */
  readonly inline: boolean;
  // FIX-2133.
  /**
   * This request asked questions midway: its turn is over, and the
   * row is the next turn's once they're answered, even when the last answer
   * lands before this request ends.
   */
  askedQuestions?: boolean;
  /**
   * The task's own request (its entry, or that entry's resume), rather than a
   * later one admitted for it while it waits (a notice, a steer's turn).
   */
  readonly own: boolean;
  // FIX-2795.
  /**
   * Whether this request's admission took a turn the row owed (`turnOwed`):
   * a later request that a person stops gives that turn back to the row.
   */
  readonly tookOwedTurn?: true;
  // FIX-2795.
  /** Set by the check of a request a person stopped: every write it makes untakes the steers this request took. */
  stoppedBy?: string;
  // FIX-2288.
  /** The tick writing this request's live spend onto the row, while it runs. */
  spendTick?: Ticker;
  // FIX-2288.
  /**
   * This admission's own id, on each spend write: a request continued
   * in a new process is admitted again under the same request id, and the row
   * tells that run's writes from the dead one's by it.
   */
  readonly writer: string;
  /** When this admission was made: a later admission of the same request supersedes this one's unsettled live part. */
  readonly admittedAt: number;
  /**
   * What the request's ledger held, not yet handed on, when it was admitted:
   * what a continuation recovered from the run before it's log. The row counts
   * that run's live part less this, so a block that never finished (and so
   * logged nothing) still counts once. `undefined` without a ledger.
   */
  readonly recovered: RequestSpend | undefined;
}

// FIX-2288 D2.
/**
 * How often a request admitted for a task writes what it has spent so far
 * onto the row, while that changes.
 */
export const SPEND_TICK_MS = 2_000;

/**
 * The requests admitted in this process, by request id. Each leaves at its
 * request's end. Requests for the same task are serialized by admission, not
 * by this map: a task session's notices run one at a time on its line, and
 * the task's own request is told from later ones by `own`.
 */
const admitted = new Map<string, Admitted>();

// FIX-2082.
/**
 * The task the running request was admitted for in this process, and the
 * ledger it is on: what a wait reads its request's own task from.
 * `undefined` when the request was admitted for no task.
 */
export function admittedTaskOf(ctx: BlockContext): { readonly ref: TaskCollectionRef; readonly taskId: string } | undefined {
  const requestId = ctx.request?.identity?.id;
  const record = requestId === undefined ? undefined : admitted.get(requestId);
  return record === undefined ? undefined : { ref: record.ref, taskId: record.ticket.taskId };
}

// FIX-2133 D3.
/**
 * Whether the row is still on the claim `ticket` names: same row, running,
 * same attempt and same turn, by the one predicate the write
 * fence shares (`ticketStillRunsTask`).
 */
function claimHolds(ref: TaskCollectionRef, ticket: TaskClaimTicket, row: Task | undefined): row is Task {
  return ticketStillRunsTask(ticket, ref.collectionId, row);
}

// FIX-2133.
/**
 * Whether `record`'s turn asked questions midway: this request
 * asked, or the row's `askedInTurn` names the turn its ticket holds (a resume of
 * the asking turn, whose own record is new).
 */
function askedThisTurn(record: Admitted, row: Task | undefined): boolean {
  return record.askedQuestions === true || askedOnTicket(row, record.ticket);
}

/** A task's request ended with a result that settles it, or that the next request picks up. */
function answeredBefore(prior: TaskKeptOpenBy | undefined): boolean {
  return prior === "filed" || prior === "steer";
}

/**
 * Admit the running request for a task whose claim it holds: clear what the
 * row waited on, give it a lease again, renew it until the request ends, and
 * check the task at that end.
 *
 * @returns the lease renewal driver, when the task holds a lease to renew,
 *   and the ticket the request holds now: the one passed in, or, when the
 *   admission took a turn the row owed, the same claim at its new turn.
 * @throws {Error} when the row can't be given a lease again because its claim moved on.
 */
export async function admitClaimedTask(
  ctx: BlockContext,
  options: {
    ref: TaskCollectionRef;
    row: Task;
    ticket: TaskClaimTicket;
    answerCounts: boolean;
    /** Whether this is the task's own request: its entry or that entry's resume. */
    own: boolean;
    rules?: TaskEndRules;
    /** Called when the row's lease could not be restored, with the decline reason. */
    onStale?: (reason: string) => Error;
  }
): Promise<{ renewal: LeaseRenewalDriver | undefined; ticket: TaskClaimTicket }> {
  const { ref } = options;
  let ticket = options.ticket;
  let row = options.row;
  const prior = row.keptOpenBy ?? undefined;
  const owedTurn = row.turnOwed === true;
  // The task's own request resuming a turn that asked (FIX-2133): the turn is
  // over, and the row, owed turn included, is the next turn's. Admitted for
  // nothing to write: it takes no lease and no turn.
  const askedTurn = options.own && row.askedInTurn === ticket.turn;
  // The run's own resume closes the mirror of its stop (FIX-2133), also on a
  // row whose wait a later request's admission cleared (FIX-2898). A later
  // request (a notice, a steer's turn) keeps it: the task's own run is still
  // parked on it, and a cancel meanwhile owes that run its resume.
  const closesMirror = options.own && suspensionHoldOf(row) !== undefined;
  if (!askedTurn && (prior !== undefined || row.turnOwed === true || closesMirror) && ref.setKeptOpenBy !== undefined) {
    const span = row.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
    const outcome = await ref.setKeptOpenBy(row.id, null, {
      claim: ticket,
      leaseUntil: ref.now() + span,
      ...(options.own ? { resume: true } : {}),
    });
    if (outcome.outcome === "declined") {
      throw (options.onStale ?? ((reason: string) => new TaskAdmissionLost(row.id, reason)))(outcome.reason);
    }
    row = ref.get(row.id) ?? row;
    // A turn the row owed, taken here, moved its turn generation (D3).
    if ((row.turn ?? 0) !== ticket.turn) ticket = { ...ticket, turn: row.turn ?? 0 };
  }
  const renewal =
    row.leaseUntil == null
      ? undefined
      : startLeaseRenewal({
          collection: ref,
          ticket,
          claimedTask: row,
          // The request's signal, as before: a request that is stopped or torn
          // down stops renewing. The check at its end stops it otherwise.
          signal: ctx.signal,
        });
  const key = ctx.request.identity.id;
  const before = admitted.get(key);
  before?.renewal?.stop();
  before?.spendTick?.stop();
  const record: Admitted = {
    ctx,
    ref,
    ticket,
    renewal,
    answerCounts: options.answerCounts,
    prior,
    ...(askedTurn ? { askedQuestions: true } : {}),
    rules: options.rules ?? {},
    inline: false,
    own: options.own,
    ...(owedTurn && !askedTurn && ref.setKeptOpenBy !== undefined ? { tookOwedTurn: true as const } : {}),
    writer: crypto.randomUUID(),
    admittedAt: Date.now(),
    recovered: readRequestSpend(ctx),
  };
  // The hook closes over its own record: a resume reuses the request id, so a
  // hook from the run before it must never check (or drop) the resume's record.
  // Its writes settle the task, so a stopped request's must land (FIX-2795):
  // stopped on the abort, they left the row running until its lease lapsed.
  const registered = onRequestEnded(ctx, (ending) => endRequest(key, record, ending), { writesOutliveAbort: true });
  // What the request spends, written onto the row while it runs (FIX-2288):
  // only where its end settles it, so a live part never outlives its request.
  if (registered) record.spendTick = startSpendTick(record);
  admitted.set(key, registered ? record : { ...record, inline: true });
  // A continuation's baseline lands before it spends anything: the row counts
  // the run before it less what this one recovered, so a continuation that
  // dies before its first tick must not leave that run measured against the
  // next one's recovery (which holds what this one logged too).
  if (record.spendTick !== undefined && record.recovered !== undefined && requestSpendSources(record.recovered).length > 0) {
    await writeSpend(record, "live", record.recovered);
  }
  return { renewal, ticket };
}

// FIX-2288.
/**
 * Write one part of the request's spend onto its task: the one
 * writer of `Task.spend`. Never fails the request: a write that can't land is
 * logged, and the next tick or the ending writes again.
 */
async function writeSpend(record: Admitted, part: "live" | "settle", spend: RequestSpend): Promise<boolean> {
  const recordSpend = record.ref.recordSpend;
  if (recordSpend === undefined) return false;
  const requestId = record.ctx.request.identity.id;
  try {
    // Only the task this request was admitted for: two tasks a worker runs at once never share a request's spend.
    await recordSpend.call(record.ref, record.ticket.taskId, { requestId, part, spend, writer: record.writer, admittedAt: record.admittedAt, recovered: record.recovered }, { claim: record.ticket });
    return true;
  } catch (error) {
    console.warn(`[task-board] task "${record.ticket.taskId}": what its run spent couldn't be written: ${(error as Error).message}`);
    return false;
  }
}

/**
 * Start writing the request's live spend onto its task every
 * {@link SPEND_TICK_MS} while it changes, on the lease driver's ticker
 * (single-flight, stopped on the request's signal). `undefined` when the
 * board keeps no spend or the request carries no spend ledger.
 */
function startSpendTick(record: Admitted): Ticker | undefined {
  const { ctx, ref } = record;
  if (ref.recordSpend === undefined || readRequestSpend(ctx) === undefined) return undefined;
  let written: string | undefined;
  return startTicker({
    cadenceMs: SPEND_TICK_MS,
    firstDelayMs: SPEND_TICK_MS,
    now: () => ref.now(),
    signal: ctx.signal,
    tick: async () => {
      const spend = readRequestSpend(ctx);
      if (spend === undefined) return;
      const seen = JSON.stringify(spend);
      if (seen === written) return;
      if (await writeSpend(record, "live", spend)) written = seen;
    },
  });
}

// FIX-2288.
/**
 * Settle what the request's ending handed on into its task's spend, clearing
 * its live part, in one write, once no live write is in flight.
 * Before the task's check, so the check's own write never races it. A context
 * whose ending carries no spend (the inline check) writes nothing.
 */
async function settleSpend(record: Admitted, spend: RequestSpend | undefined): Promise<void> {
  const tick = record.spendTick;
  if (tick === undefined || spend === undefined) return;
  tick.stop();
  await tick.idle();
  await writeSpend(record, "settle", spend);
}

// FIX-2133 D3.
/**
 * The admission a request lost: the row moved on between its read and the
 * write (another claim took the turn it was owed first). A
 * request admitted for a task while it waits admits nothing on it.
 */
class TaskAdmissionLost extends Error {
  constructor(
    readonly taskId: string,
    readonly reason: string
  ) {
    super(`[task-board] task "${taskId}" could not be admitted: ${reason}`);
    this.name = "TaskAdmissionLost";
  }
}

/** How a request ended, as a task's check reads it: everything but its spend. */
type TaskEnding = Omit<RequestEnding, "spend">;

/**
 * Note the answer the running request gave, when it is one the task's
 * result can be (see {@link Admitted.answerCounts}). With no request-end seam,
 * the task is checked here.
 */
async function noteAnswer(ctx: BlockContext, output: unknown): Promise<void> {
  const key = ctx.request.identity.id;
  const record = admitted.get(key);
  if (record === undefined) return;
  if (record.answerCounts) record.answer = { output };
  if (record.inline) {
    const failure = await endRequest(key, record, { status: "completed" });
    if (failure !== undefined) throw failure.fail;
  }
}

// FIX-963.
/**
 * The request admitted for a task ended: check the task, then stop renewing
 * its lease. A failure to record the result is handed back as the request's
 * own, so the run's status never reads as success.
 */
async function endRequest(
  key: string,
  record: Admitted,
  ending: TaskEnding & { readonly spend?: RequestSpend }
): Promise<RequestEndVerdict | undefined> {
  // Only this record's own entry leaves the map: a resume's is another record.
  if (admitted.get(key) === record) admitted.delete(key);
  // What it spent first, in one write, before the check (FIX-2288).
  await settleSpend(record, ending.spend);
  try {
    const failure = await checkTask(record, ending);
    return failure === undefined ? undefined : { fail: failure };
  } finally {
    // After the write, never before: the write is fenced on the lease.
    record.renewal?.stop();
  }
}

/** The guards every write of the check presents: advisory, fenced on the claim. */
const guardsOf = (ticket: TaskClaimTicket) => ({ ifAllowed: true, claim: ticket }) as const;

/**
 * Whether a request ending is one that fails the attempt. Not `aborted`: a
 * person stopped the request, and its task is cancelled ({@link USER_STOPPED}).
 */
const failsTheAttempt = (status: RequestEnding["status"]) => status === "failed" || status === "interrupted";

// FIX-2795.
/** Why a task is cancelled when a person stopped the request working it. */
const USER_STOPPED = "The request working the task was stopped.";

/** The one check (rule 6), at the end of a request admitted for the task. A failure to record comes back. */
async function checkTask(record: Admitted, ending: TaskEnding): Promise<Error | undefined> {
  const { ref, ticket } = record;
  const row = ref.get(ticket.taskId);
  // First, before any other branch (FIX-2133): a request whose turn asked
  // questions midway waits once, on those questions. It may not stop for the
  // user (its stop is cancelled, and the run resumes `cancelled`) and never
  // settles or records a wait, whether the questions are answered yet or not,
  // and whether or not a later turn has claimed the row since. Read from the
  // request (`askedQuestions`) and the turn generation its questions wrote, never from the
  // holds the row has open now.
  if (askedThisTurn(record, row)) {
    const suspension = ending.status === "suspended" ? ending.suspension : undefined;
    const stop = suspension !== undefined && isUserSuspension(suspension) ? mirrorOf(record.ctx, ending) : undefined;
    if (stop !== undefined) cancelRefusedStop(record.ctx, ticket.taskId, stop.source);
    return undefined;
  }
  // Settled, retried, taken back or claimed for a later
  // turn meanwhile: not this request's to write.
  if (!claimHolds(ref, ticket, row)) {
    await endOrphanedStop(record, ending);
    return undefined;
  }
  // A later request (a notice, a steer's turn) while the task's own request is
  // suspended settles nothing and fails nothing: the task still waits on that
  // request, and keeps an answer this one gave that counts. One a person
  // stopped keeps no answer (below).
  if (!record.own && waitsOnItsOwnRequest(record.prior) && ending.status !== "aborted") {
    if (await ownRequestParked(record, row)) await waitOn(record, row, record.prior!, record.answer);
    return undefined;
  }
  if (ending.status === "suspended") {
    const stop = stopOf(record, ending);
    const mirror = stop.forPerson ? mirrorOf(record.ctx, ending) : undefined;
    let outcome = await waitOn(record, row, stop.on, undefined, mirror);
    // Refused on a lease that lapsed after the read above: the mirror must
    // land, so the person can still answer the stop. Cancelling the stop
    // instead would let the resume, admitted on this same attempt, settle the
    // task on a review nobody gave (FIX-2847). So the row is taken back after
    // the refusal, by the same takeover a stopped request takes before its
    // end write, and the mirror written again. A failed takeover is thrown:
    // the attempt may still own the row, so the stop stays suspended, still
    // needing its review, for the request's recovery. A definite refusal
    // leaves the write refused, and the stop is ended below as superseded.
    if (mirror !== undefined && outcome?.outcome === "declined" && outcome.reason === "lost-claim" && (await takeBackLapsedLease(record, row))) {
      outcome = await waitOn(record, row, stop.on, undefined, mirror);
    }
    // Defence in depth (FIX-2133): a turn that asked never reaches here (the
    // first branch), and the collection still refuses a mirror on a row a
    // question holds, one source at a time. Cancelled if it does.
    if (mirror !== undefined && outcome?.outcome === "declined" && outcome.reason === "open-question") {
      cancelRefusedStop(record.ctx, row.id, mirror.source);
    } else if (outcome?.outcome === "declined") {
      // The row moved on between the read above and this write (a cancel, a
      // later claim, a lapsed lease): no mirror holds the stop, so nothing
      // could answer it (FIX-2847).
      await endOrphanedStop(record, ending);
    }
    return undefined;
  }
  if (ending.status === "aborted") {
    // The stop ended the lease's renewal, and a side chain that ignored the
    // abort can hold the request's end past its lapse (FIX-2897).
    await takeBackLapsedLease(record, row);
    if (!record.own) return checkStopped(record, row);
    // A person stopped the task's own request (the abort route,
    // `stopRequest`): the task stops with it, rather than retrying the work
    // they stopped (FIX-2795). An answer it gave before the stop settles
    // nothing either: the person stopped the run, so its result is not taken.
    let refused: string | undefined;
    const failure = await settleAtRequestEnd({
      ctx: record.ctx,
      collection: ref,
      claim: ticket,
      recorder: "cancel",
      settle: async (write) => {
        const outcome = await advisoryCancel(ref, row.id, USER_STOPPED, { ...guardsOf(ticket), write });
        if (outcome.outcome === "declined") refused = outcome.reason;
        return outcome;
      },
    });
    if (refused !== undefined) {
      console.warn(`[task-board] task "${row.id}": its request was stopped, and the cancel it owed was refused (${refused})`);
    }
    return failure;
  }
  // The first failure only, on purpose: one fails the attempt, and the row records one error.
  const background = ending.backgroundFailures?.[0];
  if (failsTheAttempt(ending.status) || background !== undefined) {
    // The request's own error wins; then the first background step that failed (FIX-2088).
    const message =
      ending.error?.message ??
      (background !== undefined
        ? `Background work "${background.step}" failed: ${background.message}`
        : `The request working the task was ${ending.status}.`);
    return settleAtRequestEnd({
      ctx: record.ctx,
      collection: ref,
      claim: ticket,
      recorder: "fail",
      settle: (write) => advisoryFail(ref, row.id, message, { ...guardsOf(ticket), write }),
    });
  }
  return checkAnswered(record, row);
}

// FIX-2795.
/**
 * The check for a later request admitted for the task (a steer's turn, a
 * notice) that a person stopped. The stop was of that turn, not of the task:
 * it fails nothing and cancels nothing. Two things of the turn are dropped,
 * and then the task is checked as at any later request's end, each wait's
 * reason judged as it stands now, never restored from what the row waited on
 * before the turn:
 *
 * - **its answer** is not taken, even one that counts as the task's result;
 * - **the steers its read took** are untaken again in the check's write: it
 *   never answered them, so the turn after it must read them.
 *
 * Then, by what the row waited on when the turn was admitted:
 *
 * - **nothing, a turn owed** (the last question answered): the turn is given
 *   back, owed again with no lease, for the board's claim.
 * - **the task's own request, parked** (`suspended`): it waits on that again.
 *   A later turn ends nothing of it, and while the turn ran the row admitted
 *   no resume.
 * - **its filed work, or a steer's turn** (the task's own request answered):
 *   steers left untaken owe a steer's turn; else work it filed and still open
 *   holds it; else nothing holds it, and it settles on the answer its own
 *   request kept.
 *
 * So no write here leaves the row running with no lease, no wait whose
 * reason holds, and no turn owed. A declined write is logged: the row is then
 * another claim's or ended, or its lease lapsed first.
 */
async function checkStopped(record: Admitted, row: Task, rechecked = false): Promise<Error | undefined> {
  const { ref, ticket } = record;
  record.answer = undefined;
  record.stoppedBy = record.ctx.request.identity.id;
  const parked = (outcome: TaskWriteOutcome | undefined) => {
    if (outcome?.outcome === "declined") {
      console.warn(`[task-board] task "${row.id}": a stopped later request couldn't park the task again (${outcome.reason}); the next claim takes it`);
    }
  };
  if (record.prior === undefined) {
    // Admitted from an owed turn alone (a later request is admitted only from
    // a wait or an owed turn).
    if (ref.setKeptOpenBy !== undefined) parked(await ref.setKeptOpenBy(row.id, null, { claim: ticket, owesTurn: true, untakeSteersOf: record.stoppedBy }));
    return undefined;
  }
  if (record.prior === "suspended") {
    if (await ownRequestParked(record, row)) parked(await waitOn(record, row, "suspended", undefined));
    return undefined;
  }
  // As stored, with the steers this request took untaken, as the write below leaves them.
  const stored = untakenBy((await readCommittedTask(ref, row.id)) ?? row, record.stoppedBy);
  if (untakenSteers(stored).length > 0 && (await oweSteerTurn(record, row))) return undefined;
  if ((await holdingWork(record, row)) !== undefined) {
    parked(await waitOn(record, row, "filed", undefined));
    return undefined;
  }
  return completeFenced(record, row, row.output, !rechecked, (fresh) => checkStopped(record, fresh, true));
}

// FIX-2897; FIX-2847.
/**
 * Before an end write that must land, or after one refused on it, take back
 * a lease that only lapsed: the row as stored is still this claim's attempt
 * and turn, and no reclaim moved it. By the start gate's own takeover (`adoptLapsedLease`: the span the claim
 * committed to, a renewal that must say it landed), so the write that follows
 * is not refused `lost-claim` and the task settles on its same attempt rather
 * than being taken by the next claim as abandoned.
 *
 * A definite refusal (`StaleTaskClaimError`: a reclaim won, a hold refused
 * the renewal, no verdict, no span to take it back for) takes nothing back,
 * and the write is refused as before.
 *
 * @returns whether the row was taken back.
 * @throws any other failure of the takeover: the attempt may still own the row.
 */
async function takeBackLapsedLease(record: Admitted, task: Task): Promise<boolean> {
  const { ref, ticket } = record;
  const stored = await readCommittedTask(ref, task.id);
  if (!claimHolds(ref, ticket, stored) || !leaseLapsed(stored, ref.now())) return false;
  try {
    await adoptLapsedLease(ref, stored);
    return true;
  } catch (error) {
    if (error instanceof StaleTaskClaimError) {
      // Said here: the write that follows is refused as `lost-claim`, which doesn't say what blocked the takeover.
      console.warn(`[task-board] task "${task.id}": its lease lapsed before its request's end write and was not taken back: ${error.message}`);
      return false;
    }
    // Said here: an engine with no logger says nothing of a hook that throws.
    console.warn(`[task-board] task "${task.id}": its lease lapsed before its request's end write, and taking the row back failed: ${(error as Error).message}`);
    throw error;
  }
}

/**
 * Whether request `requestId` took any of `task`'s steers on its attempt:
 * every take records its request (`takenFor`).
 */
function tookSteers(task: Task, requestId: string): boolean {
  return (task.steers ?? []).some((steer) => takenByRequest(task, steer, requestId));
}

// FIX-2898.
/**
 * Whether the task's own request (the one its stop's mirror names, else the
 * row's run link) is still parked, as
 * the engine records it ({@link requestStates}). A later request's admission
 * clears the row's wait, and the task's own entry admits that request's
 * resume on a row showing none, so a person can answer the stop while the
 * later request runs. Then the row is left as it stands: the own request,
 * running, checks the task at its end, and one that ended has checked it
 * already. A host that records neither state, or a row with no run link,
 * answers parked, as the row last recorded.
 */
async function ownRequestParked(record: Admitted, task: Task): Promise<boolean> {
  // A stop for a person names its request on the row: a steer's turn that
  // stopped is not the request the run link names.
  const requestId = suspensionHoldOf(task)?.source.requestId ?? task.run?.requestId;
  if (requestId === undefined) return true;
  const standing = (await requestStates(record.ctx, [requestId]))?.[requestId];
  return standing !== "running" && standing !== "ended";
}

/** A task whose own request stopped (for a person, or any other wait) and has not ended. */
function waitsOnItsOwnRequest(prior: TaskKeptOpenBy | undefined): boolean {
  return prior === "suspended";
}

/**
 * What a suspended request leaves the task waiting on: its own request's stop
 * (`"suspended"`), mirrored on the row when it waits for a person (the one
 * predicate, `isUserSuspension`). A request other than the task's own that
 * stops after the task answered leaves it waiting on what it waited on.
 */
function stopOf(record: Admitted, ending: TaskEnding): { on: TaskKeptOpenBy; forPerson: boolean } {
  if (!record.own && answeredBefore(record.prior)) return { on: record.prior!, forPerson: false };
  const suspension = ending.suspension;
  return { on: "suspended", forPerson: suspension !== undefined && isUserSuspension(suspension) };
}

// FIX-2133 D2.
/**
 * The row's mirror of its run's stop for a person (a suspension hold), from the request's ending: its address, what it asks, and its
 * deadline (the stop's own, which the engine ends). The flow its answer goes
 * through is the run's session's, which a reader reads off the session the
 * row's run link names. `undefined` when the ending names no suspension id (a
 * host before it).
 */
function mirrorOf(ctx: BlockContext, ending: TaskEnding): SuspensionHold | undefined {
  const suspension = ending.suspension;
  if (suspension?.suspensionId === undefined) return undefined;
  const kind = suspendForUserKindOf(suspension);
  if (kind === undefined) return undefined;
  const prompt = suspension.message ?? "";
  return {
    id: suspension.suspensionId,
    actor: "user",
    openedAt: Date.now(),
    ...(suspension.expiresAt !== undefined ? { due: suspension.expiresAt } : {}),
    source: {
      kind: "suspension",
      requestId: ctx.request.identity.id,
      suspensionId: suspension.suspensionId,
      // FIX-3008: the events that end it unanswered, as its call named them.
      ...(suspension.closedBy !== undefined && suspension.closedBy.length > 0
        ? { closedBy: suspension.closedBy.map((r) => ({ by: "event" as const, event: r.event, key: r.key })) }
        : {}),
    },
    ask: {
      kind,
      prompt: prompt.length > MAX_QUESTION_PROMPT ? `${prompt.slice(0, MAX_QUESTION_PROMPT - 1)}…` : prompt,
      ...(suspension.title !== undefined ? { title: suspension.title } : {}),
    },
  };
}

/** How long the cancel of a refused stop keeps trying while its request finishes parking. */
const REFUSED_STOP_RETRY_MS = [50, 100, 250, 500, 1_000, 2_000, 5_000];

// FIX-2847.
/**
 * End a stop for a person that this request's claim can no longer mirror: the
 * row moved on before the check wrote its hold. Nothing else can answer the
 * stop (a later claim's run can't address it, and a cancel that landed first
 * found no mirror to resume), so its request would stay `suspended` for good,
 * counted as a run still going. Decided by ownership, read from the committed
 * row:
 *
 * - **the row ended** (a cancel pressed while the run worked on past its
 *   harness, before it stopped for its review), or is gone: the stop is
 *   cancelled as the task's cancel would have, `taskCancelled`, so the run
 *   asks nobody again.
 * - **the row runs on for another claim** (a later attempt or turn took it),
 *   or this claim's lease lapsed and the row couldn't be taken back (see the
 *   suspended branch of the check): the stop is cancelled as superseded. The
 *   task is not marked cancelled, and its row is not written: it is the newer
 *   claim's.
 *
 * Called only where this request's claim no longer holds the row: the check
 * found it moved on, or the hold write was refused for a reason other than an
 * open question.
 */
async function endOrphanedStop(record: Admitted, ending: TaskEnding): Promise<void> {
  const suspension = ending.status === "suspended" ? ending.suspension : undefined;
  if (suspension === undefined || !isUserSuspension(suspension)) return;
  const stop = mirrorOf(record.ctx, ending);
  if (stop === undefined) return;
  const stored = await readCommittedTask(record.ref, record.ticket.taskId);
  const ended = stored === undefined || isTerminalStatus(stored.status);
  cancelRefusedStop(record.ctx, record.ticket.taskId, stop.source, ended ? { taskCancelled: true } : undefined);
}

// FIX-2133.
/**
 * Cancel a stop a held row refused to mirror (one wait per turn),
 * through ER-1's cancel: the run resumes `cancelled` and reads it, and no
 * Inbox item survives for it. Called while the request is still parking, so
 * the cancel is tried again until the engine has recorded it parked. Not the
 * task's cancel: the row and its questions stand. Never fails the caller.
 * With `taskCancelled`, the stop ends as a cancelled task's does: the run asks
 * nobody again ({@link endOrphanedStop}).
 */
function cancelRefusedStop(ctx: BlockContext, taskId: string, address: SuspensionAddress, options?: { taskCancelled: true }): void {
  const resumeWait = requestHostOf(ctx)?.resumeWait;
  if (resumeWait === undefined) return;
  const suspension = { requestId: address.requestId, suspensionId: address.suspensionId };
  void (async () => {
    for (const wait of [0, ...REFUSED_STOP_RETRY_MS]) {
      if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
      try {
        const result = await resumeWait({ suspension, outcome: { cancelled: true }, ...options });
        if (result.ok || result.refused !== "busy") return;
      } catch (error) {
        console.warn(`[task-board] task "${taskId}": the stop its questions refused couldn't be cancelled: ${(error as Error).message}`);
        return;
      }
    }
    console.warn(`[task-board] task "${taskId}": the stop its questions refused is still parking; the user can still answer it`);
  })();
}

/**
 * A request that ended with a result: done, or what still holds the task.
 * `rechecked` is set on the one pass after the settle declined for a steer
 * that landed after this check read the row.
 */
async function checkAnswered(record: Admitted, row: Task, rechecked = false): Promise<Error | undefined> {
  const { ref, ticket } = record;
  if (record.answer === undefined && !answeredBefore(record.prior)) {
    // The task's own request hasn't answered yet: it still waits on that.
    if (record.prior !== undefined) await waitOn(record, row, record.prior, undefined);
    return undefined;
  }
  // A steer no request of this attempt took: one more turn first (D2). Read
  // as stored: a steer is another request's write, which this one's
  // snapshot doesn't hold.
  const stored = (await readCommittedTask(ref, row.id)) ?? row;
  // The turn owed for a steer that took none: owing another would loop with
  // no end, so the task settles and the steers stay on it, untaken.
  const noProgress = record.prior === "steer" && !tookSteers(stored, record.ctx.request.identity.id);
  if (untakenSteers(stored).length > 0) {
    if (noProgress) {
      console.warn(`[task-board] task "${row.id}"'s steer turn took none of its steers; it settles without another turn`);
    } else if (await oweSteerTurn(record, row)) {
      return undefined;
    }
  }
  const holding = await holdingWork(record, row);
  if (holding !== undefined) {
    if (ref.setKeptOpenBy !== undefined) {
      await waitOn(record, row, holding, record.answer);
      return undefined;
    }
    // A ref that can't record a wait: leave the task running on its lease,
    // which lapses with nothing renewing it, rather than settle it early.
    console.warn(
      `[task-board] task "${row.id}" is still held by ${holding} work, and its ledger "${ref.collectionId}" ` +
        "has no setKeptOpenBy; it stays running on its lease."
    );
    return undefined;
  }
  // Done. The latest checkpoint stays the output (the collection's rule);
  // otherwise this request's answer, or the one the task kept while it waited.
  const output = record.answer !== undefined ? record.answer.output : row.output;
  return completeFenced(record, row, output, !noProgress && !rechecked, (fresh) => checkAnswered(record, fresh, true));
}

// FIX-2086 D2; FIX-2795.
/**
 * The check's completion, the one way the task settles done at a request's
 * end. A steer that lands after the check read the row, while held work was
 * checked, would be settled over: with `fence`, the complete itself declines
 * on an untaken steer, and `recheck` runs on the row as stored, where a turn
 * can be owed for it. Once only (a recheck passes no fence), and only while
 * this request's claim still holds the row: a steer for an attempt that took
 * the row over is that attempt's to take.
 */
async function completeFenced(
  record: Admitted,
  task: Task,
  output: unknown,
  fence: boolean,
  recheck: (fresh: Task) => Promise<Error | undefined>
): Promise<Error | undefined> {
  const { ref, ticket } = record;
  const fenceSteers = fence && record.rules.steerTurn !== undefined && ref.setKeptOpenBy !== undefined;
  let lateSteer = false;
  const settled = await settleAtRequestEnd({
    ctx: record.ctx,
    collection: ref,
    claim: ticket,
    recorder: "complete",
    settle: async (write) => {
      const outcome = await advisoryComplete(ref, task.id, output, {
        ...guardsOf(ticket),
        ...(fenceSteers ? { refuseUntakenSteers: true } : {}),
        write,
      });
      lateSteer = outcome.outcome === "declined" && outcome.reason === "untaken-steers";
      return outcome;
    },
  });
  if (!lateSteer) return settled;
  const fresh = await readCommittedTask(ref, task.id);
  if (!claimHolds(ref, ticket, fresh)) return undefined;
  return recheck(fresh);
}

/** What else holds the task open: work it filed, or nothing. */
async function holdingWork(record: Admitted, row: Task): Promise<"filed" | undefined> {
  const { ref, ctx, rules } = record;
  if (await (rules.filedWorkKeepsOpen ?? defaultFiledWorkKeepsOpen)(ctx, row, ref)) return "filed";
  return undefined;
}

// FIX-2133.
/**
 * Record what the task waits on, with no lease, and keep `answer` as its
 * output while it waits; with `hold`, mirror its run's stop for a person on
 * the row in the same write. A later request that leaves the task
 * waiting on what it waited on passes none, and the mirror stays. A ref
 * without `setKeptOpenBy` keeps its lease instead.
 */
async function waitOn(
  record: Admitted,
  row: Task,
  on: TaskKeptOpenBy,
  answer: { output: unknown } | undefined,
  hold?: SuspensionHold,
  owesTurn?: boolean
): Promise<Awaited<ReturnType<NonNullable<TaskCollectionRef["setKeptOpenBy"]>>> | undefined> {
  if (record.ref.setKeptOpenBy === undefined) return undefined;
  return record.ref.setKeptOpenBy(row.id, on, {
    claim: record.ticket,
    ...(answer !== undefined ? { answer } : {}),
    ...(hold !== undefined ? { hold: hold } : {}),
    ...(owesTurn === true ? { owesTurn: true } : {}),
    ...(record.stoppedBy !== undefined ? { untakeSteersOf: record.stoppedBy } : {}),
  });
}

/**
 * Owe the task one more turn for its untaken steers (D2): the wake first, then
 * the wait (`"steer"`, no lease, the answer kept), then the entry's start in
 * this session. `false` when no turn can be owed (no steer entry, a ledger
 * that records no wait, or a flow that declares no such entry), and the check
 * goes on as before.
 */
async function oweSteerTurn(record: Admitted, row: Task): Promise<boolean> {
  const entry = record.rules.steerTurn?.entry;
  const { ctx, ref } = record;
  if (entry === undefined || ref.setKeptOpenBy === undefined) return false;
  const wakes = requestHostOf(ctx)?.wakes;
  try {
    await wakes?.owe({ entry, dueAt: ref.now() + STEER_TURN_DUE_MS });
  } catch (error) {
    console.warn(`[task-board] the wake for task "${row.id}"'s steer turn couldn't be written; its start runs now only`, {
      error: (error as Error).message,
    });
  }
  await waitOn(record, row, "steer", record.answer, undefined, true);
  let refused: string | undefined;
  try {
    const sent = await dispatchThroughSeam(ctx, {
      type: "internal",
      action: entry,
      session: { id: ctx.session.identity.id },
      payload: {},
      from: "task-steer-turn",
    });
    if (!sent.ok && sent.refused === "no-entry") refused = sent.detail;
  } catch {
    // Not definitive: the wake starts it.
  }
  if (refused === undefined) return true;
  // The flow declares no steer entry: nothing can take the steer, so the check
  // goes on without it rather than leave the task waiting on a turn that never comes.
  console.warn(`[task-board] task "${row.id}"'s flow declares no "${entry}" entry, so its untaken steer gets no turn`, {
    detail: refused,
  });
  try {
    const read = await wakes?.read(entry);
    if (wakes !== undefined && read !== undefined) await wakes.settle(entry, read, null);
  } catch {
    // The wake fails on its own when it fires.
  }
  return false;
}

const defaultFiledWorkKeepsOpen: NonNullable<TaskEndRules["filedWorkKeepsOpen"]> = async (_ctx, task, ledger) =>
  filedWorkKeepsOpen(ledger, task.id);

/** What {@link taskRequestAdmission} is built from. */
export interface TaskRequestAdmissionOptions {
  /** Names the block. */
  readonly name: string;
  /**
   * The task this request is for, and the ledger it is on, read from
   * server-set state only. Answer only for a row this request may act for:
   * one whose run link names the running session. `undefined` admits nothing.
   */
  readonly find: (ctx: BlockContext) => Promise<{ ref: TaskCollectionRef; row: Task } | undefined>;
  /** Whether this entry's answer can be the task's result (a woken turn's can; the check entry's, which runs no turn, can't). */
  readonly answerCounts: boolean;
  /** What else holds the task open, as on the gate. */
  readonly endRules?: TaskEndRules;
}

// FIX-2133.
/**
 * Admit a request for a task that is waiting, as the head of its entry:
 * `.tap(taskRequestAdmission({ ... }))`, first in the entry's sequencer, and
 * `.tap(noteTaskAnswer)` after the turn whose answer counts. The request then
 * holds the task's claim (its tools write as the worker, `reportProgress`
 * included), renews its lease, and checks the task at its end.
 *
 * A task that is not waiting (no `keptOpenBy`, and no turn owed for its
 * answered questions) is left to the request working it, and this
 * request is admitted for nothing. Nor is one whose owed turn another claim
 * took first: whichever claims first wins (D3).
 */
export function taskRequestAdmission(options: TaskRequestAdmissionOptions) {
  return handler({
    name: options.name,
    transient: true,
    inputSchema: z.unknown(),
    // No `uses` and no resources here, deliberately: a block that declares
    // them is entered after an await (their load), and the claim and lease
    // scopes opened below would then publish to nobody. `find` reads ledgers
    // the entry's flow declares.
    execute: async (_input, ctx) => {
      // FIRST STATEMENTS, before any await: past the first await both publish to nobody.
      openWorkerClaimScope();
      await withLeaseRenewalScope(async () => {
        const found = await options.find(ctx);
        if (found === undefined) return;
        const { ref, row } = found;
        // The resume of the stop the row waits on is that stop's own request, whichever entry
        // started it (a steer's turn, after an answered question): its admission closes the
        // mirror, and its end settles the task. Admitted on a row a later request cleared too
        // (FIX-2898). Any other request admitted meanwhile is a later one.
        const own = suspensionHoldOf(row)?.source.requestId === ctx.request.identity.id;
        if (row.status !== "in_progress" || (row.keptOpenBy == null && row.turnOwed !== true && !own)) return;
        let admittedAs: Awaited<ReturnType<typeof admitClaimedTask>>;
        try {
          admittedAs = await admitClaimedTask(ctx, {
            ref,
            row,
            ticket: ticketForClaim(ref.collectionId, row, ref.partition),
            answerCounts: options.answerCounts,
            own,
            ...(options.endRules !== undefined ? { rules: options.endRules } : {}),
          });
        } catch (error) {
          // The board's claim took the turn first (D3): admitted for nothing.
          if (error instanceof TaskAdmissionLost) return;
          throw error;
        }
        stampCurrentClaim(admittedAs.ticket, ctx);
        if (admittedAs.renewal !== undefined) stampLeaseRenewal(admittedAs.renewal);
      });
    },
  });
}

/**
 * After the turn whose answer is the task's result: note it for the check at
 * the request's end. Passes nothing on; a `.tap()`.
 */
export const noteTaskAnswer = handler({
  name: "note-task-answer",
  transient: true,
  inputSchema: z.unknown(),
  execute: async (output, ctx) => {
    await noteAnswer(ctx, output);
  },
});

/**
 * Run `after` once the running request's task has been checked: at the
 * request's end, right after the check, when the request was admitted for a
 * task; at once otherwise. For a package's own step that reads the task's
 * ending, such as a send of the notice it owes, from a hook like `onCompleted`
 * that runs before the check.
 */
export async function afterTaskCheck(ctx: BlockContext, after: () => Promise<unknown>): Promise<void> {
  const record = admitted.get(ctx.request.identity.id);
  if (record !== undefined && !record.inline && onRequestEnded(ctx, async () => void (await after()))) return;
  await after();
}

/** The claim this request holds on `ledger`, server-set (the gate's or an admission's), and its admission record. */
function heldClaimOn(ctx: BlockContext, ledger: TaskCollectionRef) {
  const record = admitted.get(ctx.request.identity.id);
  const claim = record !== undefined && record.ref.collectionId === ledger.collectionId ? record.ticket : currentWorkerClaim(ctx);
  return { record, claim: claim === undefined || claim.collectionId !== ledger.collectionId ? undefined : claim };
}

/** Why a midway ask was refused: the board's decline, or no claim to ask with. */
type AskDeclineReason = Extract<Awaited<ReturnType<NonNullable<TaskCollectionRef["ask"]>>>, { outcome: "declined" }>["reason"];

/** What {@link askMidway} answers: the questions' ids once asked, or why not. */
export type MidwayAsk =
  | { readonly ok: true; readonly questions: readonly string[] }
  | { readonly ok: false; readonly reason: "no-claim" | "not-supported" | AskDeclineReason };

// FIX-2131; FIX-2133; FIX-2241.
/**
 * Ask questions midway, from the turn holding the task's claim: the
 * collection's one write opens them on the row, drops its lease and ends the
 * turn unsettled, and this request stops renewing that lease. What the turn
 * did stands (its writes, messages and last checkpoint); the next turn starts
 * from the brief, that checkpoint and the answers, on the same attempt, once
 * the user has answered every one (or a deadline the host set passes).
 *
 * The claim is the one this request holds (the gate's or an admission's,
 * server-set), never one from input, so only the turn holding the current
 * ticket asks. The model's tool calls this.
 *
 * After the question is opened, a ledger that declares `onMidwayQuestion` is told the
 * row's open midway questions, read from the committed row, so its filer
 * hears them; a replay whose ask is declined tells them again, and the
 * declaration's implementer dedupes per hold (Workforce by message id). Only
 * this turn's questions are told: a decline for any other reason tells
 * nothing. The telling runs inline, before this returns.
 *
 * Once per request for the same turn and questions (`ctx.runOnce`): a durable
 * turn that resumes from a stop replays the code before it, and that replay
 * gets the first ask's answer back rather than opening the questions twice.
 *
 * @param ledger The board the task is on, as the request resolves it.
 */
export async function askMidway(
  ctx: BlockContext,
  ledger: TaskCollectionRef,
  questions: readonly { readonly kind?: "question" | "confirm"; readonly prompt: string; readonly title?: string; readonly onNo?: "cancel" | "continue" }[]
): Promise<MidwayAsk> {
  const { record, claim } = heldClaimOn(ctx, ledger);
  if (claim === undefined) return { ok: false, reason: "no-claim" };
  const ask = ledger.ask;
  if (ask === undefined) return { ok: false, reason: "not-supported" };
  const asks = questions.map((question) => ({
    kind: question.kind ?? ("question" as const),
    prompt: question.prompt,
    ...(question.title !== undefined ? { title: question.title } : {}),
    ...(question.onNo !== undefined ? { onNo: question.onNo } : {}),
  }));
  const write = async (): Promise<MidwayAsk> => {
    const outcome = await ask(claim.taskId, asks, { claim });
    return outcome.outcome === "declined" ? { ok: false, reason: outcome.reason } : { ok: true, questions: outcome.questions ?? [] };
  };
  const key = `task-board:ask-midway:${claim.collectionId}:${claim.taskId}:${claim.attempt}:${claim.turn}:${JSON.stringify(asks)}`;
  const asked = ctx.runOnce !== undefined ? await ctx.runOnce(key, write) : await write();
  // The turn is over: its lease is gone, and nothing renews it again.
  if (asked.ok && record !== undefined) {
    record.askedQuestions = true;
    record.renewal?.stop();
  }
  // Tell the filer (FIX-2241), from the committed row: a replay whose ask is
  // declined (its lease already gone) still tells the questions this turn
  // opened. Any other decline (another turn's ticket, a row no longer
  // running) tells nothing: the row's questions aren't this turn's. Outside
  // `runOnce` on purpose: a durable replay tells again, by the same hold ids.
  if (ledger.tellMidwayQuestions !== undefined) {
    try {
      const task = await readCommittedTask(ledger, claim.taskId);
      if (task !== undefined && (asked.ok || askedOnTicket(task, claim))) await ledger.tellMidwayQuestions(task);
    } catch (error) {
      // Best effort: the question stands on the row and in the Inbox either way.
      console.warn(`[task-board] task "${claim.taskId}" couldn't be read to tell the filer its question; it stays in the Inbox: ${(error as Error).message}`);
    }
  }
  return asked;
}

// FIX-2578.
/**
 * Wait on something outside the board, from the turn holding the
 * task's claim: the collection's `awaitExternal` opens one external wait on
 * the row (`actor: "system"`), drops its lease and ends the turn unsettled,
 * and this request stops renewing that lease, as {@link askMidway} does for a
 * question. A steer that answers the wait (a person's line, a delivered
 * message) owes the same attempt one more turn.
 *
 * Nobody is told: an external wait is no question for the filer, and the
 * Inbox lists only a person's holds.
 *
 * Once per request for the same turn and wait (`ctx.runOnce`), as a question is.
 *
 * @param ledger The board the task is on, as the request resolves it.
 */
export async function waitExternally(ctx: BlockContext, ledger: TaskCollectionRef, wait: ExternalWait): Promise<MidwayAsk> {
  const { record, claim } = heldClaimOn(ctx, ledger);
  if (claim === undefined) return { ok: false, reason: "no-claim" };
  const awaitExternal = ledger.awaitExternal;
  if (awaitExternal === undefined) return { ok: false, reason: "not-supported" };
  const write = async (): Promise<MidwayAsk> => {
    const outcome = await awaitExternal(claim.taskId, wait, { claim });
    return outcome.outcome === "declined" ? { ok: false, reason: outcome.reason } : { ok: true, questions: outcome.questions ?? [] };
  };
  const key = `task-board:wait-externally:${claim.collectionId}:${claim.taskId}:${claim.attempt}:${claim.turn}:${JSON.stringify(wait)}`;
  const waited = ctx.runOnce !== undefined ? await ctx.runOnce(key, write) : await write();
  // The turn is over, as after a question: the gate's end-of-request check records nothing for it.
  if (waited.ok && record !== undefined) {
    record.askedQuestions = true;
    record.renewal?.stop();
  }
  return waited;
}

/** What {@link cancelFromTurn} answers: the board's write, or that the request holds no claim to cancel with. */
export type TurnCancel = Awaited<ReturnType<TaskCollectionRef["cancel"]>> | { readonly outcome: "declined"; readonly reason: "no-claim" };

// FIX-2578 D2.
/**
 * Cancel the task from the turn holding its claim, when what it worked toward
 * was closed by a person and another attempt would end the same way (its pull requests were closed without merging). The claim is the one
 * this request holds, server-set, as {@link waitExternally}'s is, so only the
 * turn holding the current ticket cancels; a later turn's claim declines it.
 * Once the row ends this request stops renewing its lease, and the check at
 * the request's end finds the row no longer its claim's and writes nothing.
 *
 * @param ledger The board the task is on, as the request resolves it.
 */
export async function cancelFromTurn(ctx: BlockContext, ledger: TaskCollectionRef, reason: string): Promise<TurnCancel> {
  const { record, claim } = heldClaimOn(ctx, ledger);
  if (claim === undefined) return { outcome: "declined", reason: "no-claim" };
  const cancelled = await advisoryCancel(ledger, claim.taskId, reason, { claim });
  if (cancelled.outcome !== "declined") record?.renewal?.stop();
  return cancelled;
}
