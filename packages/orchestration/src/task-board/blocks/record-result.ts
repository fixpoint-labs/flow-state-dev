/**
 * Result-recorder blocks for the Task Board worker pipeline.
 *
 * - `recordSuccess`: `.tap()`-shaped. Settles the claimed task with `collection.complete` and
 *   clears `currentClaim` (and `currentLedger`) so a stale claim can't leak into a retry.
 * - `recordError`: runs from the worker body's `.rescue()`. Settles with `collection.fail` and
 *   honors `onError`. A {@link TaskEndsForGoodError} ends the row on this attempt.
 *
 * Both write-backs are advisory (`ifAllowed` plus the worker's claim): a result that arrives after
 * someone else settled the task is dropped, because a throw would escape the rescue and abandon
 * every sibling task. The ticket names the target, so "which task do I settle" and "which task
 * may I settle" cannot disagree.
 *
 * A write that committed but whose announcement threw is reported, not swallowed
 * (see {@link ./recorder-failure}). The write step is shared
 * ({@link writeRethrowingIfNothingSaved}); each recorder keeps its own exits in its body so they
 * read top to bottom.
 */
import { handler } from "@flow-state-dev/core";
import { errorText } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import {
  beginTaskWrite,
  didWriteLand,
  type Task,
  type TaskClaimTicket,
  type TaskCollectionRef,
  type TaskWriteToken,
} from "../../tasks";
import {
  advisoryCancel,
  advisoryComplete,
  advisoryFail,
} from "../../tasks/collection/advisory-write-back";
import { currentLeaseRenewal } from "../../tasks/lease-renewal-scope";
import { taskBoardWorkerBodyStateSchema, type TaskBoardWorkerBodyContext } from "../schemas";
import {
  HandedOverTaskError,
  reportRecorderFailure,
  TaskBoardRecorderFailureError,
  TaskBoardReportFailureError,
  type RecorderFailureReport,
  type RecorderKind,
  type RecorderWriteVerdict,
} from "./recorder-failure";

/**
 * Stop renewing this worker's lease. Both recorders call it; the driver comes from the per-worker
 * AsyncLocalStorage seam, which keeps it correct under concurrent fan-out.
 *
 * Call it only once no further fenced write can follow, never before the settlement: `complete()`
 * and `fail()` are fenced on the ticket, so a lapsed lease would reject a healthy worker's result
 * and repeat its side effects. So `recordSuccess` leaves the driver running when `complete()`
 * throws having committed nothing, because the rescue's `fail()` follows.
 *
 * The driver also stops when the request signal aborts, and when the worker step reports it
 * SUSPENDED (`onSettled`): a worker that calls `ctx.suspend()` exits through neither recorder.
 */
function stopLeaseRenewal(): void {
  currentLeaseRenewal()?.stop();
}

/**
 * Read a task without letting the read replace the failure being classified. An unreadable task
 * makes `didWriteLand(undefined, …)` answer *cannot tell*.
 */
function readTaskQuietly(
  collection: TaskCollectionRef,
  taskId: string
): Task | undefined {
  try {
    return collection.get(taskId) as Task | undefined;
  } catch {
    return undefined;
  }
}

/**
 * Thrown when the next attempt would end the same way: the recorder ends the row on this attempt,
 * under the worker's claim. `ending` defaults to `errored`. It speaks only for `taskId`; a recorder
 * holding another row reads it as an ordinary failure.
 */
export class TaskEndsForGoodError extends Error {
  readonly taskId: string;
  readonly ending: "errored" | "cancelled";

  constructor(message: string, options: { taskId: string; ending?: "errored" | "cancelled" }) {
    super(message);
    this.name = "TaskEndsForGoodError";
    this.taskId = options.taskId;
    this.ending = options.ending ?? "errored";
  }
}

/**
 * How a settlement site (the inline drain, or the gate around a child-run task) reports a recorder
 * failure.
 */
export interface RecorderFailureWiring {
  /**
   * This drain run's stamp, read at failure time. Reports accumulate per request and a request can
   * drain a board more than once, so the tail filters on this. Omitted where there is no batch.
   */
  runId?: (ctx: BlockContext) => string | undefined;
  /**
   * `"defer"` reports and returns, leaving the drain's tail to fail the run; `"raise"` (the default)
   * throws here. Deferring must be asked for: a recorder composed without a tail would otherwise
   * report into a stream nobody reads.
   */
  onRecorderFailure?: "defer" | "raise";
}

/** Resolve the wiring's raise/defer choice. Absent wiring raises — see above. */
function raisesHere(wiring: RecorderFailureWiring): boolean {
  return (wiring.onRecorderFailure ?? "raise") === "raise";
}

/**
 * The recorders' shared write step: baseline, write, classify, release.
 *
 * Mints the write token from the task as read before the write, so `didWriteLand` has a baseline.
 * Returns `undefined` when the write did not throw; rethrows the write's own error unchanged when
 * it committed nothing; otherwise returns the report to emit, releasing the row when the board
 * cannot tell. Never an exit: each recorder stops renewal, clears the claim, reports and raises
 * or defers itself.
 */
async function writeRethrowingIfNothingSaved(params: {
  ctx: BlockContext;
  collection: TaskCollectionRef;
  claim: TaskClaimTicket;
  recorder: RecorderKind;
  runId: RecorderFailureWiring["runId"];
  attempt: (write: TaskWriteToken) => Promise<unknown>;
  /** The row's failure is final, so a release ends it rather than re-queueing it. */
  noRetry?: boolean;
}): Promise<RecorderFailureReport | undefined> {
  const { ctx, collection, claim, recorder, attempt } = params;
  const write = beginTaskWrite(readTaskQuietly(collection, claim.taskId));
  try {
    await attempt(write);
    return undefined;
  } catch (err) {
    const landed = didWriteLand(
      readTaskQuietly(collection, claim.taskId),
      write
    );

    // `false`: the write changed nothing, so the error goes back the way it came.
    if (landed === false) throw err;

    // `true` and `undefined` are both reported, never merged: `undefined` is the permanent answer for
    // a caller-supplied store and for rows that predate write provenance.
    const verdict: RecorderWriteVerdict =
      landed === true ? "committed" : "undetermined";

    if (verdict === "undetermined") {
      await releaseRow(collection, claim, err, params.noRetry === true);
    }

    const runId = params.runId?.(ctx);
    return {
      collectionId: collection.collectionId,
      taskId: claim.taskId,
      recorder,
      verdict,
      error: errorText(err),
      ...(runId !== undefined ? { runId } : {}),
    };
  }
}

/**
 * Hand the row back when the board cannot tell whether its write landed, so it is not left
 * `in_progress` under a lease nobody renews. One fenced write covers both cases: if the original
 * write committed, the fence declines this one; otherwise it settles or re-queues the row (never
 * re-queued under `noRetry`). Best-effort: a failed recovery must not displace the report.
 */
async function releaseRow(
  collection: TaskCollectionRef,
  claim: TaskClaimTicket,
  err: unknown,
  noRetry: boolean
): Promise<void> {
  try {
    await advisoryFail(
      collection,
      claim.taskId,
      `task board could not confirm its own write: ${errorText(err)}`,
      { ifAllowed: true, claim, ...(noRetry ? { noRetry: true } : {}) }
    );
  } catch {
    /* see above */
  }
}

export interface RecordSuccessOptions {
  name: string;
  collection: (ctx: TaskBoardWorkerBodyContext) => Promise<TaskCollectionRef>;
  /** Recorder-failure reporting for this settlement site. */
  recorderFailure?: RecorderFailureWiring;
}

/**
 * Builds the success-path recorder, wired as `.tap(recordSuccess)`; the worker's output flows
 * through unchanged.
 */
export function createRecordSuccess(options: RecordSuccessOptions) {
  const { name, collection: collectionFactory } = options;
  const wiring = options.recorderFailure ?? {};
  return handler({
    name,
    // Substrate-internal write-back; user-visible task lifecycle flows
    // through the `task-change` data item `collection.complete` emits.
    transient: true,
    inputSchema: z.unknown(),
    sequencerStateSchema: taskBoardWorkerBodyStateSchema,
    execute: async (output: unknown, ctx) => {
      const claim = ctx.sequencer!.state.currentClaim;
      if (claim === undefined) {
        // Nothing fenced to protect, so nothing to keep the lease alive for.
        stopLeaseRenewal();
        return;
      }
      const collection = await collectionFactory(ctx);
      // Rethrows the write's own error when it committed nothing: the body's `.rescue()` then runs
      // `recordError`, whose fenced `fail()` settles the row, so renewal must keep running (the rethrow
      // skips the stop below). A returned report means the write landed, or may have: the row is
      // settled here and the failure reported.
      const recorderFailure = await writeRethrowingIfNothingSaved({
        ctx,
        collection,
        claim,
        recorder: "complete",
        runId: wiring.runId,
        attempt: (write) =>
          advisoryComplete(collection, claim.taskId, output, {
            ifAllowed: true,
            claim,
            write,
          }),
      });
      // Not in a `finally`: on the committed-nothing rethrow the rescue's fenced `fail()` still needs a
      // live lease.
      stopLeaseRenewal();
      await ctx.sequencer!.patchState({ currentClaim: undefined, currentLedger: undefined });

      if (recorderFailure !== undefined) {
        // Awaited; its own failure is caught by nothing.
        await reportRecorderFailure(ctx, recorderFailure);
        if (raisesHere(wiring)) {
          throw new TaskBoardRecorderFailureError([recorderFailure]);
        }
        // Otherwise return quietly: the drain's tail fails the run once every sibling has finished.
      }
    },
  });
}

export interface RecordErrorOptions {
  name: string;
  collection: (ctx: TaskBoardWorkerBodyContext) => Promise<TaskCollectionRef>;
  /**
   * `"skip"` swallows after writing the failure; `"fail"` rethrows so the failure surfaces on the
   * board's parent.
   */
  onError: "skip" | "fail";
  /** Recorder-failure reporting for this settlement site. */
  recorderFailure?: RecorderFailureWiring;
}

/**
 * Builds the rescue-path recorder, wired as `.rescue([{ block: recordError }])`. It writes `fail`
 * only to the task in this worker's `currentClaim`, under that claim, never to a sibling's
 * concurrently claimed work.
 */
export function createRecordError(options: RecordErrorOptions) {
  const { name, collection: collectionFactory, onError } = options;
  const wiring = options.recorderFailure ?? {};
  return handler({
    name,
    // Substrate-internal failure write-back; the failure is surfaced
    // via `task-change kind:"errored"` on the collection.
    transient: true,
    inputSchema: z.unknown(),
    outputSchema: z.unknown(),
    sequencerStateSchema: taskBoardWorkerBodyStateSchema,
    execute: async (error: unknown, ctx) => {
      const claim = ctx.sequencer!.state.currentClaim;
      const message = errorText(error);
      const forGood =
        error instanceof TaskEndsForGoodError && claim !== undefined && error.taskId === claim.taskId
          ? error.ending
          : undefined;
      const recorded = forGood === "cancelled" ? ("cancelled" as const) : ("errored" as const);

      // A report that could not be delivered is fatal everywhere: with nothing on the stream, there is
      // nothing for the drain's tail to defer to.
      if (error instanceof TaskBoardReportFailureError) {
        stopLeaseRenewal();
        throw error;
      }

      // A plan drain that failed past its hand-over: the row is another session's, so the plan fails
      // instead of recording or skipping (see `dispatch-task.ts`).
      if (error instanceof HandedOverTaskError) {
        stopLeaseRenewal();
        throw error;
      }

      // A recorder failure the success tap raised at a raising site: the row is settled and the claim
      // cleared, so leave. At a deferring site the same class can come from a nested board whose tail
      // already failed its run; rethrowing would abandon this board's siblings, so it goes to `onError`
      // like any worker failure.
      if (
        raisesHere(wiring) &&
        error instanceof TaskBoardRecorderFailureError
      ) {
        stopLeaseRenewal();
        throw error;
      }

      let recorderFailure: RecorderFailureReport | undefined;
      try {
        if (claim !== undefined) {
          const collection = await collectionFactory(ctx);
          // Rethrows the write's own error when it committed nothing (the claim stays set; the `finally`
          // still stops renewal). A committed or uncertain write is reported instead of escaping the rescue
          // and abandoning the tasks not yet started.
          recorderFailure = await writeRethrowingIfNothingSaved({
            ctx,
            collection,
            claim,
            recorder: "fail",
            runId: wiring.runId,
            ...(forGood !== undefined ? { noRetry: true } : {}),
            attempt: (write) =>
              forGood === "cancelled"
                ? advisoryCancel(collection, claim.taskId, message, {
                    ifAllowed: true,
                    claim,
                    write,
                  })
                : advisoryFail(collection, claim.taskId, message, {
                    ifAllowed: true,
                    claim,
                    write,
                    ...(forGood === "errored" ? { noRetry: true } : {}),
                  }),
          });
          await ctx.sequencer!.patchState({ currentClaim: undefined, currentLedger: undefined });
        }
      } finally {
        // After the fenced write, release included, as on the success path.
        stopLeaseRenewal();
      }

      if (recorderFailure !== undefined) {
        // Awaited, and its own failure is caught by nothing.
        await reportRecorderFailure(ctx, recorderFailure);
        if (raisesHere(wiring)) {
          throw new TaskBoardRecorderFailureError([recorderFailure]);
        }
        // `onError` is not consulted: a bookkeeping failure is not a task outcome, and the run fails at
        // the drain's tail either way. Throwing here would abandon every task not yet started.
        return { recorded, error: message };
      }

      if (onError === "fail") {
        throw error instanceof Error ? error : new Error(message);
      }
      return { recorded, error: message };
    },
  });
}

/**
 * Settle a dispatched task's claim at its request's end, with the recorders' write semantics.
 * `settle` is the fenced write, run under a write token.
 *
 * Returns `undefined` when the write didn't throw. When it threw having committed nothing, a
 * completion falls back to failing the attempt (returning that write's error if it throws too),
 * and a failure's or a cancel's own error comes back. When it committed or the board can't tell,
 * the report is emitted (the row released if uncertain) and a
 * {@link TaskBoardRecorderFailureError} comes back. Returned rather than raised: the engine turns
 * it into the request's own failure (`onRequestEnded`).
 */
export async function settleAtRequestEnd(params: {
  ctx: BlockContext;
  collection: TaskCollectionRef;
  claim: TaskClaimTicket;
  recorder: RecorderKind;
  settle: (write: TaskWriteToken) => Promise<unknown>;
}): Promise<Error | undefined> {
  const { ctx, collection, claim } = params;
  let report: RecorderFailureReport | undefined;
  try {
    report = await writeRethrowingIfNothingSaved({
      ctx,
      collection,
      claim,
      recorder: params.recorder,
      runId: undefined,
      attempt: params.settle,
    });
  } catch (err) {
    // A failure's or a cancel's own error comes back: only a completion has a failure to fall back on.
    if (params.recorder !== "complete") return err instanceof Error ? err : new Error(errorText(err));
    // Nothing was saved: fail the attempt, the rescue's write.
    try {
      await advisoryFail(collection, claim.taskId, errorText(err), { ifAllowed: true, claim });
      return undefined;
    } catch (failed) {
      return failed instanceof Error ? failed : new Error(errorText(failed));
    }
  }
  if (report === undefined) return undefined;
  await reportRecorderFailure(ctx, report);
  return new TaskBoardRecorderFailureError([report]);
}
