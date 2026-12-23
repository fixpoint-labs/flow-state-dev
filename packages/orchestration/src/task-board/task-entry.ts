/**
 * The claim gate a board puts in front of each task entry its assignees dispatch to. `taskBoard()`
 * builds it once and `defineFlow` applies it to every entry a reachable dispatch addresses, so a
 * `task` dispatch never reaches the bare block.
 *
 * One durable read per dispatched request does four jobs before the worker runs:
 *
 * 1. **The start gate.** A cancel or reclaim between claim and dispatch would leave the claimant
 *    running from a stale snapshot, so the gate re-reads the row and aborts unless the claim is
 *    current: `attempts`, `createdAt`, incarnation, `running`, and the same assignee. It
 *    checks which row as well as which attempt, because a delete-and-recreate resets `attempts`.
 * 2. **The task-scope mark.** `_markTaskScope` walks up to the first sequencer parent, so it runs
 *    in the root sequencer's leading `.tap`, before any child scope exists; otherwise the worker's
 *    items are unattributed.
 * 3. **The claim-ticket re-mint**, from the row just verified. The parent's ticket lives in
 *    `AsyncLocalStorage` and cannot reach here, and a ticket carried on a payload is forgeable.
 * 4. **Lease renewal**, started from the child's own async chain.
 *
 * Then one write: **the run link** (this run's session, request and attempt), fenced by the
 * ticket, written before the ticket goes on state.
 *
 * A lease that lapsed while the dispatch queued is not refused on the clock: with every identity
 * check passing, the gate renews it with the claim's own ticket and lets the atomic write decide.
 * Winning is the takeover; losing means a real successor. Refusing on the clock alone would let a
 * sustained queue backlog fail every dispatch.
 */
import { sequencer } from "@flow-state-dev/core";
import type { DefinedMixin } from "@flow-state-dev/core";
import { taskDispatchInputSchema } from "@flow-state-dev/core/types";
import { requestResumeOf } from "@flow-state-dev/core/internal";
import type {
  ActionCore,
  BlockContext,
  TaskBinding,
  TaskDispatchInput,
} from "@flow-state-dev/core/types";
import { z } from "zod";
import { assertDispatchEntrySupported } from "./dispatch-assignee";
import { ticketForClaim, type TaskClaimTicket } from "../tasks/claim-ticket";
import {
  currentLeaseRenewal,
  stampLeaseRenewal,
  withLeaseRenewalScope,
} from "../tasks/lease-renewal-scope";
import { openWorkerClaimScope, stampCurrentClaim, stampCurrentTask } from "./flow-policy-wiring";
import { createRecordError } from "./blocks/record-result";
import { taskBoardWorkerBodyStateSchema, type TaskBoardWorkerBodyContext } from "./schemas";
import { admitClaimedTask, noteTaskAnswer, type TaskEndRules } from "./task-request";
import { StaleTaskClaimError, adoptLapsedLease } from "./stale-claim";
import { attemptOpen } from "../tasks/collection/holds";
import {
  leaseLapsed,
  type Task,
  type TaskCollectionRef,
  type TaskWriteOutcome,
  type TaskWorker,
  type TaskWorkerInput,
} from "../tasks";

/** The `task` envelope, re-exported from core: `{ boardId, assignee, taskId, attempt, createdAt, incarnationId?, session?, payload }`. */
export { taskDispatchInputSchema };
export type { TaskDispatchInput };

export interface TaskGateOptions {
  /** Board name, used to name the assembled blocks. */
  name: string;
  /** The board's stable id — what a dispatch for this board carries, and what the gate is scoped to. */
  boardId: string;
  /**
   * Resolve this board's collection from a block context: in the child, the child's own session.
   * A board kept per session is read through `collectionInSession` instead.
   */
  collection: (ctx: BlockContext) => Promise<TaskCollectionRef>;
  /**
   * Resolve this board in a named session, present exactly when the ledger keeps one board per
   * session; the gate then reads each row on the board the dispatch names.
   */
  collectionInSession?: (ctx: BlockContext, session: string) => Promise<TaskCollectionRef>;
  /**
   * The board's resource declarations, the same `uses` the drain carries: a `task` dispatch enters
   * here directly, so nothing the drain installed is in scope.
   */
  uses?: readonly DefinedMixin[];
  /**
   * The board's worker-failure policy: `"skip"` settles the row and lets the child's request
   * complete; `"fail"` also fails that request.
   */
  onError: "skip" | "fail";
  /** What else holds a task open at a request's end. */
  endRules?: TaskEndRules;
}

/**
 * Build this board's claim gate: the function `defineFlow` applies to each task entry a
 * reachable dispatch of this board addresses. Its `inputSchema` is narrowed to this board, so a
 * dispatch addressed to a removed or renamed board is refused before any row is read.
 */
export function createTaskGate(options: TaskGateOptions): TaskBinding["gate"] {
  const { boardId, collection, collectionInSession } = options;
  return buildTaskGate({
    ...options,
    // Every dispatch this entry accepts names this board, so the ledger does not depend on the
    // dispatch, except for the session of a board kept per session.
    ledger: {
      kind: "board",
      boardId,
      collection,
      ...(collectionInSession !== undefined ? { collectionInSession } : {}),
    },
  });
}

export interface TaskLedgersOptions {
  /** Names the assembled blocks and the binding, so a refusal says which entry it came from. */
  name: string;
  /**
   * The ledger a dispatch's tasks are read from, by its `boardId`, or `undefined` when this entry
   * takes no tasks from it.
   *
   * **The id is untrusted**: resolve against `ctx`, never a process-wide map of every ledger; the
   * row re-read on the returned ledger is what authorizes the run. `session` (present for a ledger
   * kept per session) names the board to resolve on, via `ctx.resources.at({ session })`.
   * `taskId` is untrusted too; its row is re-read and checked on the returned ledger.
   */
  resolve: (
    ledgerId: string,
    ctx: BlockContext,
    session: string | undefined,
    taskId: string
  ) => Promise<TaskCollectionRef | undefined>;
  /** Declarations the resolved ledgers need in scope (their resources). */
  uses?: readonly DefinedMixin[];
  /** The worker-failure policy, as on a board. Default `"skip"`. */
  onError?: "skip" | "fail";
  /**
   * Accept an entry whose blocks keep session state. Refused by default because a shared session
   * policy (`per-worker`, a `key`) runs several rows in one child session.
   */
  allowSessionState?: boolean;
  /** What else holds a task open at a request's end. See {@link TaskEndRules}. */
  endRules?: TaskEndRules;
}

/**
 * A task entry's own source: take tasks from any ledger `resolve` answers for, read per dispatch,
 * instead of from the one board that dispatches to it. Pass it as the entry's `from`
 * (`task: { actions: { work: { block, from: taskLedgers({ name, resolve }) } } }`). An id the
 * resolver does not answer for is refused before any read; every check a board's gate runs then
 * runs on that ledger.
 */
export function taskLedgers(options: TaskLedgersOptions): TaskBinding {
  const { name, resolve } = options;
  const boardId = `${name} (by ledger)`;
  return {
    boardId,
    gate: buildTaskGate({
      name,
      boardId,
      ...(options.uses !== undefined ? { uses: options.uses } : {}),
      onError: options.onError ?? "skip",
      allowSessionState: options.allowSessionState === true,
      ...(options.endRules !== undefined ? { endRules: options.endRules } : {}),
      ledger: { kind: "by-id", resolve },
    }),
  };
}

/** Where a gate reads each dispatch's row: one board's ledger, or one resolved per dispatch. */
type GateLedger =
  | {
      kind: "board";
      boardId: string;
      collection: (ctx: BlockContext) => Promise<TaskCollectionRef>;
      collectionInSession?: (ctx: BlockContext, session: string) => Promise<TaskCollectionRef>;
    }
  | { kind: "by-id"; resolve: TaskLedgersOptions["resolve"] };

/** The one gate, over either ledger source; only where the row is read from differs. */
function buildTaskGate(options: {
  name: string;
  boardId: string;
  ledger: GateLedger;
  uses?: readonly DefinedMixin[];
  onError: "skip" | "fail";
  allowSessionState?: boolean;
  endRules?: TaskEndRules;
}): TaskBinding["gate"] {
  const { name, boardId, ledger, uses, onError } = options;

  // A session named for a ledger that keeps none, or missing for one that does, is a dispatch this
  // board's claim never made.
  const boardLedgerAt = async (
    board: Extract<GateLedger, { kind: "board" }>,
    ctx: BlockContext,
    taskId: string,
    session: string | undefined
  ): Promise<TaskCollectionRef> => {
    if (board.collectionInSession === undefined) {
      if (session !== undefined) {
        throw new StaleTaskClaimError(
          taskId,
          `it names session "${session}", but board "${boardId}" keeps no board per session`
        );
      }
      return board.collection(ctx);
    }
    if (session === undefined) {
      throw new StaleTaskClaimError(
        taskId,
        `board "${boardId}" keeps a board per session, and the dispatch names none`
      );
    }
    return board.collectionInSession(ctx, session);
  };

  // A resolver that does not answer is a refusal decided before any row is read.
  const ledgerFor = async (ctx: BlockContext, dispatch: TaskDispatchInput): Promise<TaskCollectionRef> => {
    if (ledger.kind === "board") return boardLedgerAt(ledger, ctx, dispatch.taskId, dispatch.session);
    const resolved = await ledger.resolve(dispatch.boardId, ctx, dispatch.session, dispatch.taskId);
    if (resolved === undefined) {
      throw new UnknownTaskLedgerError(name, dispatch.taskId, dispatch.boardId);
    }
    return onBoardOf(resolved, dispatch.taskId, dispatch.boardId, dispatch.session);
  };

  // A resolver that answered with another session's board is refused before the read, and again
  // before the recorders write.
  const onBoardOf = (
    resolved: TaskCollectionRef,
    taskId: string,
    ledgerId: string,
    session: string | undefined
  ): TaskCollectionRef => {
    if (resolved.session !== session) {
      throw new StaleTaskClaimError(
        taskId,
        `it names the board of session ${JSON.stringify(session ?? null)} on ledger "${ledgerId}", ` +
          `and the resolver answered with ${JSON.stringify(resolved.session ?? null)}'s`
      );
    }
    return resolved;
  };

  // The recorders settle the claim the tap put on state; a resolved ledger is re-resolved from the
  // id the tap recorded beside the claim.
  const collectionFactory = async (ctx: TaskBoardWorkerBodyContext): Promise<TaskCollectionRef> => {
    const { currentClaim: claim, currentLedger: ledgerId } = ctx.sequencer!.state;
    if (ledger.kind === "board") {
      return boardLedgerAt(ledger, ctx, claim?.taskId ?? "(no claim)", claim?.session);
    }
    if (ledgerId !== undefined && claim !== undefined) {
      const resolved = await ledger.resolve(ledgerId, ctx, claim.session, claim.taskId);
      if (resolved !== undefined) return onBoardOf(resolved, claim.taskId, ledgerId, claim.session);
    }
    throw new Error(
      `[task-board] "${name}" cannot settle its claim: the ledger it was read from ` +
        `(${ledgerId === undefined ? "none recorded" : `"${ledgerId}"`}) no longer resolves.`
    );
  };

  // The inline drain's error recorder. The gate has no batch and no drain tail, so a recorder
  // failure raises here and fails the child run. The success settle is the request-end check in
  // `./task-request`.
  const recorderFailure = { onRecorderFailure: "raise" as const };

  const recordError = createRecordError({
    name: `${name}-gate-record-error`,
    collection: collectionFactory,
    onError,
    recorderFailure,
  });

  return (entry: ActionCore, target: string): ActionCore => {
    const worker = entry.block as TaskWorker;
    if (options.allowSessionState !== true) assertDispatchEntrySupported({ name, target, block: worker });

    const block = sequencer({
      name: `${name}-${target}-gate`,
      stateSchema: taskBoardWorkerBodyStateSchema,
      ...(uses !== undefined ? { uses } : {}),
    })
      .tap(async (dispatch: TaskDispatchInput, ctx) => {
        // FIRST STATEMENTS, before any await: past the first `await` the claim slot and lease scope
        // publish to nobody.
        openWorkerClaimScope();
        return withLeaseRenewalScope(async () => {
          const board = await ledgerFor(ctx, dispatch);
          const row = board.get(dispatch.taskId) as Task | undefined;

          // THE START GATE. Each arm closes a different window.
          if (row === undefined) {
            throw new StaleTaskClaimError(
              dispatch.taskId,
              `no such task on board "${boardId}" — it was deleted, or this board resolved to a ` +
                `different ledger than the one that claimed it`
            );
          }
          if (row.attempts !== dispatch.attempt) {
            throw new StaleTaskClaimError(
              dispatch.taskId,
              `attempt ${dispatch.attempt} was superseded by attempt ${row.attempts}`
            );
          }
          // A dispatch for an earlier turn of this attempt is stale once a later turn is claimed.
          if (dispatch.turn !== undefined && dispatch.turn !== (row.turn ?? 0)) {
            throw new StaleTaskClaimError(
              dispatch.taskId,
              `turn ${dispatch.turn} of attempt ${dispatch.attempt} was superseded by turn ${row.turn ?? 0}`
            );
          }
          if (row.createdAt !== dispatch.createdAt) {
            throw new StaleTaskClaimError(
              dispatch.taskId,
              "the task was deleted and recreated under the same id after this dispatch was addressed"
            );
          }
          if (
            row.incarnationId !== undefined &&
            dispatch.incarnationId !== undefined &&
            row.incarnationId !== dispatch.incarnationId
          ) {
            throw new StaleTaskClaimError(
              dispatch.taskId,
              "the task was deleted and recreated under the same id after this dispatch was " +
                "addressed (its incarnation differs, though its creation stamp does not)"
            );
          }
          // The task's own run, resumed from its wait for a user without an answer. It holds no claim, so
          // nothing it writes, returns or files is kept; a stop cancels the task here.
          const resumed = userResumeOf(ctx, row);
          if (resumed === "stopped" && attemptOpen(row)) await cancelForStop(board, row);
          if (resumed === "stopped" || (resumed === "cancelled" && row.status === "cancelled")) {
            stampCurrentTask({ collectionId: board.collectionId, ...(board.session !== undefined ? { session: board.session } : {}), taskId: row.id }, ctx);
            ctx._markTaskScope?.(row.id);
            return;
          }
          if (!attemptOpen(row)) {
            throw new StaleTaskClaimError(
              dispatch.taskId,
              `the task is "${row.status}", so no claim is outstanding on it`
            );
          }
          // A dispatch board freezes a running task's assignee, so a mismatch means that guard was bypassed.
          // Ahead of the lease arm because that arm writes: every refusal decidable by reading comes first.
          if (row.assignee !== dispatch.assignee) {
            throw new StaleTaskClaimError(
              dispatch.taskId,
              `this dispatch was sent from assignee "${dispatch.assignee}" but the task now routes to ` +
                `"${row.assignee ?? "(no assignee)"}"`
            );
          }
          // The one liveness arm, decided by the substrate (see the file header).
          const held = leaseLapsed(row, board.now())
            ? await adoptLapsedLease(board, row)
            : row;

          // Minted from the row just verified, never carried on the envelope, and stored under the same
          // state key the drain's worker body uses so the shipped recorders settle this row.
          let ticket = ticketForClaim(board.collectionId, held, board.session);

          // THE RUN LINK. Written before the ticket goes on state: a store failure here must stop the
          // attempt without the rescue's recorder settling the row errored.
          await writeRunLink(board, held, ticket, ctx);

          await ctx.sequencer!.patchState({
            currentClaim: ticket,
            ...(ledger.kind === "by-id" ? { currentLedger: dispatch.boardId } : {}),
          });

          ctx._markTaskScope?.(held.id);
          stampCurrentClaim(ticket, ctx);
          // ADMISSION: a waiting row gets a lease again until this request ends, and is checked then.
          const admitted = await admitClaimedTask(ctx, {
            ref: board,
            row: held,
            ticket,
            answerCounts: true,
            own: true,
            ...(options.endRules !== undefined ? { rules: options.endRules } : {}),
            onStale: (reason) =>
              new StaleTaskClaimError(held.id, `it was waiting, and its lease could not be restored (${reason})`),
          });
          if (admitted.ticket.turn !== ticket.turn) {
            ticket = admitted.ticket;
            await ctx.sequencer!.patchState({ currentClaim: ticket });
            stampCurrentClaim(ticket, ctx);
          }
          if (admitted.renewal !== undefined) stampLeaseRenewal(admitted.renewal);
        });
      })
      // The payload the parent packed at claim time, not a re-pack: `priorWork` and dependency outputs
      // are selected against the parent's live board.
      .step(
        worker.connectInput<TaskDispatchInput>(
          (dispatch) => dispatch.payload as TaskWorkerInput
        ),
        {
          // Losing the claim stops the worker paying for work it can no longer record.
          abortSignal: () => currentLeaseRenewal()?.signal,
          // Suspension bypasses both recorders and never aborts the signal, so stop renewal here.
          onSettled: (_ctx, outcome) => {
            if (outcome === "suspended") currentLeaseRenewal()?.stop();
          },
        }
      )
      // Noted, not recorded: the task is checked after the engine's last drain.
      .tap(noteTaskAnswer)
      .rescue([{ block: recordError }]);

    return {
      ...entry,
      block,
      // A board's entry accepts only its own board's dispatches; an entry
      // served by many ledgers accepts any id and refuses an unknown one in
      // the tap, before any read.
      inputSchema: ledger.kind === "board" ? boardScopedSchema(boardId) : taskDispatchInputSchema,
    };
  };
}

/**
 * Thrown by a gate served by many ledgers when a dispatch names a ledger its
 * resolver does not answer for. Decided before any row is read, so nothing
 * was written; the sender's attempt fails through its ordinary error path.
 */
export class UnknownTaskLedgerError extends Error {
  readonly code = "unknown-task-ledger";

  constructor(
    readonly entry: string,
    readonly taskId: string,
    readonly ledgerId: string
  ) {
    super(
      `[task-board] "${entry}" takes no tasks from ledger "${ledgerId}" (task "${taskId}"). ` +
        `It resolves only ledgers the running organization holds and this flow declares.`
    );
    this.name = "UnknownTaskLedgerError";
  }
}

/** Why a stop cancels a task waiting on a user, on its row. */
const STOPPED_WHILE_WAITING = "Stopped while it waited for a user.";

/**
 * How the running request, `row`'s own run resumed without an answer, ended its wait:
 * `cancelled` or `stopped`. `undefined` otherwise.
 */
function userResumeOf(ctx: BlockContext, row: Task): "cancelled" | "stopped" | undefined {
  const resumed = requestResumeOf(ctx);
  if (resumed === undefined || !resumed.userSuspension || row.run?.requestId !== ctx.request.identity.id) return undefined;
  return resumed.resolution === "cancelled" || resumed.resolution === "stopped" ? resumed.resolution : undefined;
}

/**
 * A stop of a run waiting on a user cancels the task (asked again, the user would be asked the
 * same thing). Written with the run's own claim.
 */
async function cancelForStop(board: TaskCollectionRef, row: Task): Promise<void> {
  await board.cancel(row.id, STOPPED_WHILE_WAITING, { claim: ticketForClaim(board.collectionId, row, board.session) });
}

/**
 * Write the run link for the attempt this dispatch holds, fenced by the claim ticket. A committed
 * link stays even if the gate fails after it; only the next claim clears it.
 *
 * @throws {StaleTaskClaimError} when the write is declined, or a hand-written collection returns
 *   no verdict.
 */
async function writeRunLink(
  board: TaskCollectionRef,
  held: Task,
  ticket: TaskClaimTicket,
  ctx: BlockContext
): Promise<void> {
  const outcome: TaskWriteOutcome | undefined = await board.linkRun(
    held.id,
    {
      sessionId: ctx.session.identity.id,
      requestId: ctx.request.identity.id,
      attempt: held.attempts,
      // Kept when this run relinks the same attempt (a resume, a lapsed lease taken back).
      startedAt: held.run?.attempt === held.attempts && held.run.startedAt != null ? held.run.startedAt : board.now(),
    },
    { claim: ticket }
  );
  if (outcome === undefined) {
    throw new StaleTaskClaimError(
      held.id,
      `this board's collection reported no verdict for the run link, so nothing says the task ` +
        `is still this dispatch's to run`
    );
  }
  if (outcome.outcome === "declined") {
    throw new StaleTaskClaimError(
      held.id,
      `the run link was refused (${outcome.reason}): the claim moved on after the gate read it`
    );
  }
}

/**
 * The dispatch schema, narrowed to this board: accepting any `boardId` would let a dispatch for a
 * removed board be re-resolved into whatever board holds this assignee name now.
 */
function boardScopedSchema(boardId: string) {
  return taskDispatchInputSchema.superRefine((input, ctx) => {
    if (input.boardId === boardId) return;
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["boardId"],
      message:
        `[task-board] this dispatch is addressed to board "${input.boardId}", but this entry ` +
        `belongs to board "${boardId}". The envelope names a board that no longer holds this ` +
        `assignee — it was removed or renamed since the dispatch was addressed.`,
    });
  });
}
