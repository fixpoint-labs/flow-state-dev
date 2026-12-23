/**
 * A request admitted for a dispatched task, and the one check that settles the task at that
 * request's end.
 *
 * Done means: a request for the task ended with a result, its background work ended, no steer is
 * untaken by its attempt, and no filed work still holds it. The claim gate admits the task's own
 * entry (and its resume); {@link taskRequestAdmission} admits the other requests a package runs
 * in the task's session while it waits (a piece's notice, a steer's turn). A plain message to
 * the session is conversation, never part of the task. Every admitted request ends at the check,
 * run after the engine's last drain (`onRequestEnded`):
 *
 * - completed: done → complete with the latest checkpoint, else the last counting answer. Not
 *   done → `waiting` on its `children` hold, keep the answer, drop the lease.
 * - an untaken steer: `queued` for one more turn on its attempt (no lease) and start the steer
 *   entry. Each turn takes at least one steer, so the steer cap bounds the turns.
 * - suspended: `waiting` on the stop and drop the lease in one write; a stop for a person is
 *   mirrored as the row's suspension hold, any other is the board's `suspended` hold. On a row a
 *   question holds, the stop is cancelled instead (one wait per turn).
 * - held: the turn asked questions; it writes nothing more.
 * - failed / interrupted: the attempt fails. aborted: a person stopped it, so the task is cancelled.
 *
 * The check's writes outlive the request's abort, so a stopped request settles its task at once.
 * Admission re-mints the claim, takes the turn up (`running`, its parked hold off) and restores a lease; admitting an owed turn
 * is that turn's claim. Other requests are admitted only while the task waits, so two requests
 * never check it at once. Without a request-end seam (a test context) the gate checks inline.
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
  type TaskTurnPark,
  type TaskWriteOutcome,
} from "../tasks";
import { DEFAULT_LEASE_DURATION_MS } from "../tasks/collection/internal";
import { MAX_QUESTION_PROMPT, type ExternalWait, type QuestionInit } from "../tasks/schema/hold";
import { readCommittedTask } from "../tasks/collection/read-committed";
import { requestStates } from "../tasks/helpers/request-states";
import { takenByRequest, untakenBy, untakenSteers } from "../tasks/steers";
import { ticketStillRunsTask } from "../tasks/collection/internal";
import { askedOnTicket, attemptOpen, boardHoldOf, isSuspensionHold, openHolds, openOwnHolds, suspensionHoldOf } from "../tasks/collection/holds";
import { midwayQuestionAskedHook, plainTask, raiseLedgerPoint } from "../tasks/notice/points";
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
   * Whether work the task filed still holds it. Default: an open or notice-owing row it filed on
   * its own ledger (`filedWorkKeepsOpen`).
   */
  filedWorkKeepsOpen?: (ctx: BlockContext, task: Task, ledger: TaskCollectionRef) => Promise<boolean>;
  /**
   * The internal entry that runs one more turn for an untaken steer. Absent: a late steer waits
   * for the attempt's next request, if any.
   */
  steerTurn?: { readonly entry: string };
}

/** When a steer's owed turn falls due if its fast-path start was lost (the wake's due time). */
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
  readonly prior: TaskTurnPark | undefined;
  /**
   * The request the board's suspended hold named at admission, when this later request took it up
   * (a steer's turn stopped on a wait of its own): the request the task still waits on, which its
   * end parks the task on again.
   */
  readonly parkedRequest?: string;
  readonly rules: TaskEndRules;
  /** The answer this request gave, once it gave one that counts. */
  answer?: { output: unknown };
  /** No request-end seam: the check runs where the answer is noted. */
  readonly inline: boolean;
  /**
   * This request asked questions midway: its turn is over, even if the last answer lands before
   * this request ends.
   */
  askedQuestions?: boolean;
  /** The task's own request (entry or resume), not a later one admitted while it waits. */
  readonly own: boolean;
  /** This admission took a turn the row owed; a later request a person stops gives it back. */
  readonly tookOwedTurn?: true;
  /** Set by the check of a request a person stopped: every write it makes untakes the steers this request took. */
  stoppedBy?: string;
  /** The tick writing this request's live spend onto the row, while it runs. */
  spendTick?: Ticker;
  /**
   * This admission's own id on each spend write: a continuation in a new process reuses the
   * request id, and the row tells the dead run's writes apart by it.
   */
  readonly writer: string;
  /** When this admission was made: a later admission of the same request supersedes this one's unsettled live part. */
  readonly admittedAt: number;
  /**
   * What the request's ledger held, not yet handed on, at admission (what a continuation
   * recovered), so a block that never logged still counts once.
   */
  readonly recovered: RequestSpend | undefined;
}

/** How often an admitted request writes its live spend onto the row, while it changes. */
export const SPEND_TICK_MS = 2_000;

/**
 * The requests admitted in this process, by request id. Requests for one task are serialized by
 * admission (a task session runs its notices one at a time), not by this map.
 */
const admitted = new Map<string, Admitted>();

/** The task the running request was admitted for here, and its ledger (what a wait reads). */
export function admittedTaskOf(ctx: BlockContext): { readonly ref: TaskCollectionRef; readonly taskId: string } | undefined {
  const record = admitted.get(ctx.request.identity.id);
  return record === undefined ? undefined : { ref: record.ref, taskId: record.ticket.taskId };
}

/**
 * Whether the row is still on `ticket`'s claim (same row, running, attempt and turn), by the
 * write fence's predicate.
 */
function claimHolds(ref: TaskCollectionRef, ticket: TaskClaimTicket, row: Task | undefined): row is Task {
  return ticketStillRunsTask(ticket, ref.collectionId, row);
}

/**
 * Whether `record`'s turn asked questions midway: this request asked, or the row's
 * `askedInTurn` names its ticket's turn (a resume of the asking turn).
 */
function askedThisTurn(record: Admitted, row: Task | undefined): boolean {
  return record.askedQuestions === true || askedOnTicket(row, record.ticket);
}

/**
 * What a claimed row's turn is parked on, read from the row: open children, its own request's stop
 * (a person's, mirrored, or any other), or a steer's turn it is queued for. `undefined` for a row
 * that runs, or waits only on its own questions, or is queued only for the turn its answered
 * questions owe.
 */
export function parkedOn(task: Task): TaskTurnPark | undefined {
  if (task.status === "waiting") {
    if (boardHoldOf(task, "children") !== undefined) return "children";
    if (boardHoldOf(task, "suspended") !== undefined || openHolds(task).some(isSuspensionHold)) return "suspended";
    return undefined;
  }
  // Queued for a turn owed to untaken steers (not answers): the turn before answered and the steers
  // want one more. A turn owed to answered questions, or given back by a stopped request, gave no answer.
  if (task.status === "queued" && task.turnOwed === true) {
    const steered = untakenSteers(task).some((steer) => steer.answers === undefined);
    return task.askedInTurn !== (task.turn ?? 0) && steered ? "steer" : undefined;
  }
  return undefined;
}

/** A task's request ended with a result that settles it, or that the next request picks up. */
function answeredBefore(prior: TaskTurnPark | undefined): boolean {
  return prior === "children" || prior === "steer";
}

/**
 * Admit the running request for a task whose claim it holds: clear what the row waited on,
 * restore and renew its lease, and check the task at the request's end.
 *
 * @returns the renewal driver (when a lease is held) and the ticket now held (moved to the new
 *   turn when admission took an owed turn).
 * @throws {Error} when the claim moved on before the lease could be restored.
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
  // A later request resuming the stop the board kept for it (a steer's turn that waited on its
  // own step) resumes a turn that answered before, as the steer's turn it is.
  const parked = parkedOn(row);
  const stoppedRequest = boardHoldOf(row, "suspended")?.source.requestId;
  const prior = !options.own && parked === "suspended" && stoppedRequest === ctx.request.identity.id ? "steer" : parked;
  // Any other later request takes the hold up for its turn: it keeps the request the hold named.
  const parkedRequest = !options.own && prior === "suspended" ? stoppedRequest : undefined;
  const owedTurn = row.turnOwed === true;
  // The task's own request resuming a turn that asked: that turn is over, so it takes no lease or turn.
  const askedTurn = options.own && row.askedInTurn === ticket.turn;
  // The run's own resume closes its stop's mirror. A later request keeps it: the run is still
  // parked on it.
  const closesMirror = options.own && suspensionHoldOf(row) !== undefined;
  if (!askedTurn && (prior !== undefined || row.turnOwed === true || closesMirror) && ref.parkTurn !== undefined) {
    const span = row.leaseDurationMs ?? DEFAULT_LEASE_DURATION_MS;
    const outcome = await ref.parkTurn(row.id, null, {
      claim: ticket,
      leaseUntil: ref.now() + span,
      ...(options.own ? { resume: true } : {}),
    });
    if (outcome.outcome === "declined") {
      throw (options.onStale ?? ((reason: string) => new TaskAdmissionLost(row.id, reason)))(outcome.reason);
    }
    row = ref.get(row.id) ?? row;
    // A turn the row owed, taken here, moved its turn generation.
    if ((row.turn ?? 0) !== ticket.turn) ticket = { ...ticket, turn: row.turn ?? 0 };
  }
  const renewal =
    row.leaseUntil == null
      ? undefined
      : startLeaseRenewal({
          collection: ref,
          ticket,
          claimedTask: row,
          // A request that is stopped or torn down stops renewing.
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
    ...(parkedRequest !== undefined ? { parkedRequest } : {}),
    ...(askedTurn ? { askedQuestions: true } : {}),
    rules: options.rules ?? {},
    inline: false,
    own: options.own,
    ...(owedTurn && !askedTurn && ref.parkTurn !== undefined ? { tookOwedTurn: true as const } : {}),
    writer: crypto.randomUUID(),
    admittedAt: Date.now(),
    recovered: readRequestSpend(ctx),
  };
  // The hook closes over its own record: a resume reuses the request id. Its writes settle the
  // task, so they must land even after an abort.
  const registered = onRequestEnded(ctx, (ending) => endRequest(key, record, ending), { writesOutliveAbort: true });
  // Live spend, only where the request's end settles it, so a live part never outlives its request.
  if (registered) record.spendTick = startSpendTick(record);
  admitted.set(key, registered ? record : { ...record, inline: true });
  // A continuation's baseline lands before it spends, so a continuation that dies before its first
  // tick doesn't leave the earlier run mismeasured.
  if (record.spendTick !== undefined && record.recovered !== undefined && requestSpendSources(record.recovered).length > 0) {
    await writeSpend(record, "live", record.recovered);
  }
  return { renewal, ticket };
}

/**
 * Write one part of the request's spend onto its task (the one writer of `Task.spend`). Never
 * fails the request: a failed write is logged and retried by the next tick or the ending.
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
 * Write the live spend every {@link SPEND_TICK_MS} while it changes, on the lease driver's
 * single-flight ticker. `undefined` without spend support.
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

/**
 * Settle the ending's spend into the task, clearing its live part, once no live write is in
 * flight; before the check, so the check's write never races it.
 */
async function settleSpend(record: Admitted, spend: RequestSpend | undefined): Promise<void> {
  const tick = record.spendTick;
  if (tick === undefined || spend === undefined) return;
  tick.stop();
  await tick.idle();
  await writeSpend(record, "settle", spend);
}

/** The admission a request lost: another claim took the owed turn between its read and write. */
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
 * Note the running request's answer when it can be the task's result; without a request-end
 * seam, check the task here.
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

/**
 * The admitted request ended: check the task, then stop renewing. A failure to record the result
 * becomes the request's own error.
 */
async function endRequest(
  key: string,
  record: Admitted,
  ending: TaskEnding & { readonly spend?: RequestSpend }
): Promise<RequestEndVerdict | undefined> {
  // Only this record's own entry leaves the map: a resume's is another record.
  if (admitted.get(key) === record) admitted.delete(key);
  // What it spent first, in one write, before the check.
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

/** Whether an ending fails the attempt. Not `aborted`: a stopped request cancels its task. */
const failsTheAttempt = (status: RequestEnding["status"]) => status === "failed" || status === "interrupted";

/** Why a task is cancelled when a person stopped the request working it. */
const USER_STOPPED = "The request working the task was stopped.";

/** The one check (rule 6), at the end of a request admitted for the task. A failure to record comes back. */
async function checkTask(record: Admitted, ending: TaskEnding): Promise<Error | undefined> {
  const { ref, ticket } = record;
  const row = ref.get(ticket.taskId);
  // First: a turn that asked midway waits once, on those questions. It never stops for the user
  // (its stop is cancelled) or settles, answered or not. Read from the request and the turn
  // generation, never from the row's open holds.
  if (askedThisTurn(record, row)) {
    const suspension = ending.status === "suspended" ? ending.suspension : undefined;
    const stop = suspension !== undefined && isUserSuspension(suspension) ? mirrorOf(record.ctx, ending) : undefined;
    if (stop !== undefined) cancelRefusedStop(record.ctx, ticket.taskId, stop.source);
    return undefined;
  }
  // Settled, retried, taken back or claimed for a later turn: not this request's to write.
  if (!claimHolds(ref, ticket, row)) {
    await endOrphanedStop(record, ending);
    return undefined;
  }
  // A later request while the task's own request is suspended settles and fails nothing: the task
  // still waits on that request.
  if (!record.own && waitsOnItsOwnRequest(record.prior) && ending.status !== "aborted") {
    if (await ownRequestParked(record, row)) await waitOn(record, row, record.prior!, record.answer);
    return undefined;
  }
  if (ending.status === "suspended") {
    const stop = stopOf(record, ending);
    const mirror = stop.forPerson ? mirrorOf(record.ctx, ending) : undefined;
    let outcome = await waitOn(record, row, stop.on, undefined, mirror);
    // A lease that lapsed after the read refuses the mirror. The mirror must land so the person can
    // answer (cancelling the stop would let the resume settle on a review nobody gave), so the row
    // is taken back and the mirror written again. A failed takeover throws; a definite refusal ends
    // the stop below as superseded.
    if (mirror !== undefined && outcome?.outcome === "declined" && outcome.reason === "lost-claim" && (await takeBackLapsedLease(record, row))) {
      outcome = await waitOn(record, row, stop.on, undefined, mirror);
    }
    // Defence in depth: a turn that asked never reaches here, and the collection still refuses a
    // mirror on a row a question holds.
    if (mirror !== undefined && outcome?.outcome === "declined" && outcome.reason === "open-question") {
      cancelRefusedStop(record.ctx, row.id, mirror.source);
    } else if (outcome?.outcome === "declined") {
      // The row moved on before this write: no mirror holds the stop, so nothing could answer it.
      await endOrphanedStop(record, ending);
    }
    return undefined;
  }
  if (ending.status === "aborted") {
    // The stop ended renewal, and a side chain ignoring the abort can hold the end past the lapse.
    await takeBackLapsedLease(record, row);
    if (!record.own) return checkStopped(record, row);
    // A person stopped the task's own request: the task stops with it, and an answer it gave first
    // is not taken.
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
    // The request's own error wins; then the first background step that failed.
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

/**
 * The check for a later request (a steer's turn, a notice) that a person stopped: it fails and
 * cancels nothing. Its answer is not taken and the steers it took are untaken again; then the
 * task is checked by what the row waited on at admission:
 *
 * - an owed turn: given back, owed again with no lease;
 * - the task's own parked request: wait on it again;
 * - filed work or a steer's turn: owe a steer's turn, else wait on open filed work, else settle
 *   on the answer the task's own request kept.
 *
 * So no write leaves the row running with no lease, no valid wait, and no owed turn.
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
    // Admitted from an owed turn alone.
    if (ref.parkTurn !== undefined) parked(await ref.parkTurn(row.id, null, { claim: ticket, owesTurn: true, untakeSteersOf: record.stoppedBy }));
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
    parked(await waitOn(record, row, "children", undefined));
    return undefined;
  }
  return completeFenced(record, row, row.output, !rechecked, (fresh) => checkStopped(record, fresh, true));
}

/**
 * Take back a lease that only lapsed (the row is still this claim's attempt and turn) before an
 * end write that must land, by the start gate's takeover (`adoptLapsedLease`), so the task
 * settles on its attempt instead of being recovered as abandoned. A definite refusal
 * (`StaleTaskClaimError`) takes nothing back.
 *
 * @returns whether the row was taken back.
 * @throws any other takeover failure: the attempt may still own the row.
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

/** Whether request `requestId` took any of `task`'s steers on its attempt. */
function tookSteers(task: Task, requestId: string): boolean {
  return (task.steers ?? []).some((steer) => takenByRequest(task, steer, requestId));
}

/**
 * Whether the task's own request (named by the stop's mirror, else the run link) is still parked,
 * as the engine records it. A person can answer the stop while a later request runs; then the own
 * request checks the task itself. Unknown state reads as parked.
 */
async function ownRequestParked(record: Admitted, task: Task): Promise<boolean> {
  // A stop for a person names its request, and a steer's turn stopped on its own wait was named by
  // the board's hold at admission: neither is the run link's request.
  const requestId = suspensionHoldOf(task)?.source.requestId ?? record.parkedRequest ?? task.run?.requestId;
  if (requestId === undefined) return true;
  const standing = (await requestStates(record.ctx, [requestId]))?.[requestId];
  return standing !== "running" && standing !== "ended";
}

/** A task whose own request stopped (for a person, or any other wait) and has not ended. */
function waitsOnItsOwnRequest(prior: TaskTurnPark | undefined): boolean {
  return prior === "suspended";
}

/**
 * What a suspended request leaves the task waiting on: its own stop (`"suspended"`), mirrored
 * when for a person. Another request stopping after the task answered leaves the prior wait,
 * except a steer's turn: it took its steers, so nothing is owed, and it waits on its own stop.
 */
function stopOf(record: Admitted, ending: TaskEnding): { on: TaskTurnPark; forPerson: boolean } {
  if (!record.own && answeredBefore(record.prior)) return { on: record.prior === "steer" ? "suspended" : record.prior!, forPerson: false };
  const suspension = ending.suspension;
  return { on: "suspended", forPerson: suspension !== undefined && isUserSuspension(suspension) };
}

/**
 * The row's mirror of its run's stop for a person, from the ending: address, ask, and deadline.
 * `undefined` when the ending names no suspension id.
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
      // The events that end it unanswered, as its call named them.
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

/**
 * End a stop for a person this claim can no longer mirror (the row moved on first); otherwise its
 * request would stay `suspended` for good. By the committed row: if it ended or is gone, cancel
 * the stop as `taskCancelled`; if another claim runs it (or the lapsed lease couldn't be taken
 * back), cancel it as superseded without writing the row.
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

/**
 * Cancel a stop a held row refused to mirror: the run resumes `cancelled` and no Inbox item
 * survives. Retried until the engine records the request parked. Not the task's cancel; never
 * fails the caller.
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
 * A request that ended with a result: done, or what still holds the task. `rechecked` marks the
 * one pass after the settle declined for a late steer.
 */
async function checkAnswered(record: Admitted, row: Task, rechecked = false): Promise<Error | undefined> {
  const { ref, ticket } = record;
  if (record.answer === undefined && !answeredBefore(record.prior)) {
    // The task's own request hasn't answered yet: it still waits on that.
    if (record.prior !== undefined) await waitOn(record, row, record.prior, undefined);
    return undefined;
  }
  // An untaken steer: one more turn first. Read as stored: a steer is another request's write.
  const stored = (await readCommittedTask(ref, row.id)) ?? row;
  // A steer turn that took none would loop forever, so the task settles with the steers untaken.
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
    if (ref.parkTurn !== undefined) {
      await waitOn(record, row, holding, record.answer);
      return undefined;
    }
    // A ref that can't record a wait: leave the lease to lapse rather than settle early.
    console.warn(
      `[task-board] task "${row.id}" is still held by ${holding} work, and its ledger "${ref.collectionId}" ` +
        "has no parkTurn; it stays running on its lease."
    );
    return undefined;
  }
  // Done. The latest checkpoint stays the output (the collection's rule);
  // otherwise this request's answer, or the one the task kept while it waited.
  const output = record.answer !== undefined ? record.answer.output : row.output;
  return completeFenced(record, row, output, !noProgress && !rechecked, (fresh) => checkAnswered(record, fresh, true));
}

/**
 * The one done-settlement at a request's end. With `fence` the complete declines on a steer that
 * landed after the read, and `recheck` runs once on the stored row, only while this claim holds it.
 */
async function completeFenced(
  record: Admitted,
  task: Task,
  output: unknown,
  fence: boolean,
  recheck: (fresh: Task) => Promise<Error | undefined>
): Promise<Error | undefined> {
  const { ref, ticket } = record;
  const fenceSteers = fence && record.rules.steerTurn !== undefined && ref.parkTurn !== undefined;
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
async function holdingWork(record: Admitted, row: Task): Promise<"children" | undefined> {
  const { ref, ctx, rules } = record;
  if (await (rules.filedWorkKeepsOpen ?? defaultFiledWorkKeepsOpen)(ctx, row, ref)) return "children";
  return undefined;
}

/**
 * Record what the task waits on (no lease, `answer` kept as output); with `hold`, mirror its
 * run's stop in the same write. A ref without `parkTurn` keeps its lease.
 */
async function waitOn(
  record: Admitted,
  row: Task,
  on: TaskTurnPark,
  answer: { output: unknown } | undefined,
  hold?: SuspensionHold,
  owesTurn?: boolean
): Promise<Awaited<ReturnType<NonNullable<TaskCollectionRef["parkTurn"]>>> | undefined> {
  if (record.ref.parkTurn === undefined) return undefined;
  return record.ref.parkTurn(row.id, on, {
    claim: record.ticket,
    ...(answer !== undefined ? { answer } : {}),
    ...(hold !== undefined ? { hold: hold } : {}),
    ...(owesTurn === true ? { owesTurn: true } : {}),
    ...(record.stoppedBy !== undefined ? { untakeSteersOf: record.stoppedBy } : {}),
    // Parked again on the request the task waited on at admission, else on this one's own stop.
    ...(on === "suspended" ? { requestId: record.parkedRequest ?? record.ctx.request.identity.id } : {}),
  });
}

/**
 * Owe one more turn for untaken steers: the wake first, then the `"steer"` wait, then start the
 * entry. `false` when no turn can be owed; the check goes on without it.
 */
async function oweSteerTurn(record: Admitted, row: Task): Promise<boolean> {
  const entry = record.rules.steerTurn?.entry;
  const { ctx, ref } = record;
  if (entry === undefined || ref.parkTurn === undefined) return false;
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
  // No steer entry: the check goes on rather than wait for a turn that never comes.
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
   * The task and its ledger, from server-set state only, for a row whose run link names the running
   * session. `undefined` admits nothing.
   */
  readonly find: (ctx: BlockContext) => Promise<{ ref: TaskCollectionRef; row: Task } | undefined>;
  /** Whether this entry's answer can be the task's result (a woken turn's can; the check entry's, which runs no turn, can't). */
  readonly answerCounts: boolean;
  /** What else holds the task open, as on the gate. */
  readonly endRules?: TaskEndRules;
}

/**
 * Admit a request for a waiting task, as the head of its entry: `.tap(taskRequestAdmission(...))`
 * first, `.tap(noteTaskAnswer)` after the counting turn. The request then holds the claim, renews
 * the lease and checks the task at its end. A task not waiting, or whose owed turn another claim
 * took first, admits nothing.
 */
export function taskRequestAdmission(options: TaskRequestAdmissionOptions) {
  return handler({
    name: options.name,
    transient: true,
    inputSchema: z.unknown(),
    // No `uses` or resources: a block that declares them is entered after an await, and the scopes
    // opened below would publish to nobody.
    execute: async (_input, ctx) => {
      // FIRST STATEMENTS, before any await: past the first await both publish to nobody.
      openWorkerClaimScope();
      await withLeaseRenewalScope(async () => {
        const found = await options.find(ctx);
        if (found === undefined) return;
        const { ref, row } = found;
        // The resume of the stop the row waits on is that stop's own request, whichever entry started
        // it: its admission closes the mirror and its end settles the task.
        const own = suspensionHoldOf(row)?.source.requestId === ctx.request.identity.id;
        if (!attemptOpen(row) || (parkedOn(row) === undefined && row.turnOwed !== true && !own)) return;
        let admittedAs: Awaited<ReturnType<typeof admitClaimedTask>>;
        try {
          admittedAs = await admitClaimedTask(ctx, {
            ref,
            row,
            ticket: ticketForClaim(ref.collectionId, row, ref.session),
            answerCounts: options.answerCounts,
            own,
            ...(options.endRules !== undefined ? { rules: options.endRules } : {}),
          });
        } catch (error) {
          // The board's claim took the turn first: admitted for nothing.
          if (error instanceof TaskAdmissionLost) return;
          throw error;
        }
        stampCurrentClaim(admittedAs.ticket, ctx);
        if (admittedAs.renewal !== undefined) stampLeaseRenewal(admittedAs.renewal);
      });
    },
  });
}

/** After the turn whose answer is the task's result: note it for the end check. A `.tap()`. */
export const noteTaskAnswer = handler({
  name: "note-task-answer",
  transient: true,
  inputSchema: z.unknown(),
  execute: async (output, ctx) => {
    await noteAnswer(ctx, output);
  },
});

/**
 * Run `after` once the running request's task has been checked (at once when admitted for none),
 * for a step that reads the ending from a hook that runs before the check.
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

/**
 * Ask questions (or an approval) midway from the turn holding the task's claim (server-set, never input): one
 * write opens them, drops the lease and ends the turn unsettled. The next turn starts on the same
 * attempt once every question is answered (or a host deadline passes). Then, when the row has a
 * filer, `orchestration.midwayQuestionAsked` is raised with the row's open midway questions on a
 * ledger that carries it (a declined replay raises again by the same hold ids; fills dedupe per
 * hold). Once per request per turn (`ctx.runOnce`).
 *
 * @param ledger The board the task is on.
 */
export async function askMidway(
  ctx: BlockContext,
  ledger: TaskCollectionRef,
  questions: readonly (Pick<QuestionInit, "prompt"> & Partial<QuestionInit>)[]
): Promise<MidwayAsk> {
  const { record, claim } = heldClaimOn(ctx, ledger);
  if (claim === undefined) return { ok: false, reason: "no-claim" };
  const ask = ledger.ask;
  if (ask === undefined) return { ok: false, reason: "not-supported" };
  const asks = questions.map((question): QuestionInit => ({ ...question, kind: question.kind ?? "question" }));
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
  // Raise from the committed row; a replay declined because its lease is gone still raises this
  // turn's questions. Outside `runOnce`, so a durable replay raises again by the same hold ids.
  let task: Task | undefined;
  try {
    task = await readCommittedTask(ledger, claim.taskId);
  } catch (error) {
    // Best effort: the question stands on the row and in the Inbox either way.
    console.warn(`[task-board] task "${claim.taskId}" couldn't be read to tell the filer its question; it stays in the Inbox: ${(error as Error).message}`);
  }
  if (task === undefined || task.filer?.sessionId === undefined || !(asked.ok || askedOnTicket(task, claim))) return asked;
  const holds = openOwnHolds(task).filter((hold) => hold.midway === true);
  if (holds.length === 0) return asked;
  const boardId = ledger.collectionId;
  await raiseLedgerPoint(ctx, boardId, midwayQuestionAskedHook, { boardId, task: plainTask(task), holds }, [boardId, task.id, ...holds.map((hold) => hold.id)]);
  return asked;
}

/**
 * Wait on something outside the board from the turn holding the claim: one external wait
 * (`actor: "system"`) through `awaitExternal`, as {@link askMidway} does for a question. Nobody
 * is told. Once per request per turn.
 *
 * @param ledger The board the task is on.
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

/**
 * Cancel the task from the turn holding its claim, when a person closed what it worked toward
 * (its pull requests closed unmerged). A later turn's claim declines it.
 *
 * @param ledger The board the task is on.
 */
export async function cancelFromTurn(ctx: BlockContext, ledger: TaskCollectionRef, reason: string): Promise<TurnCancel> {
  const { record, claim } = heldClaimOn(ctx, ledger);
  if (claim === undefined) return { outcome: "declined", reason: "no-claim" };
  const cancelled = await advisoryCancel(ledger, claim.taskId, reason, { claim });
  if (cancelled.outcome !== "declined") record?.renewal?.stop();
  return cancelled;
}
