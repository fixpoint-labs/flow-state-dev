/**
 * The block that dispatches a claimed row instead of running a worker, installed at each assignee
 * holding a `dispatcher({ type: "task" })`. It takes the dispatcher's address (entry and session
 * policy) and adds what only the drain can do, because only the drain holds the claim: mint the
 * envelope from the ticket, release the claim before the point of no return, dispatch through the
 * seam, and hand the claim back on refusal. It also carries the board's binding (id and claim
 * gate), which `defineFlow` uses to put the entry behind the gate.
 *
 * **Surviving without being settled.** `recordSuccess` settles nothing when `currentClaim` is
 * empty, so clearing it leaves the row `running`, owned by the child, which re-mints the same
 * ticket and settles it there.
 *
 * **Release before dispatch.** A clear that failed after an accepted dispatch would reach
 * `recordError` and fail a row the child is running, so nothing fallible follows acceptance.
 * **Refused** (`ok: false`) is decided before anything runs: the claim is put back and the block
 * throws, so the row fails against a claim still genuinely this request's. **Threw** is not
 * definitive (the `onBackgroundWork` hook runs after the child starts): the claim stays released
 * and the next drain recovers the row by its lapsing lease. Lease renewal stops here; the child
 * renews from its own chain.
 *
 * **A plan board waits on the row it handed over** (`wait`), through `waitOnTask`, until the row
 * ends. Its checks run before the hand-over with the claim held, and the hand-over is recorded
 * (`runOnce`) so the replay after a park hands nothing over again. Past the hand-over every throw
 * leaves as a {@link HandedOverTaskError}, which every recorder rethrows: the row is the child's,
 * so `skip` swallowing it would leave the drain waiting on nothing. A park passes through. Without
 * `wait` (a delegation board) a throw past the release is not wrapped: the drain waits on no row.
 */
import { handler, SuspensionError } from "@flow-state-dev/core";
import {
  bindTaskDispatcher,
  DispatchRefusedError,
  markDispatcher,
  resolveTaskAction,
  resolveTaskFlowKind,
  resolveTaskSessionTarget
} from "@flow-state-dev/core/types";
import {
  dispatchThroughSeam
} from "@flow-state-dev/core/internal";
import type {
  BlockContext,
  BlockDefinition,
  TaskBinding,
  TaskDispatchInput,
  TaskTargetQuery,
} from "@flow-state-dev/core/types";
import { z } from "zod";
import { currentLeaseRenewal } from "../../tasks/lease-renewal-scope";
import type { TaskCollectionRef, TaskWorker, TaskWorkerInput } from "../../tasks";
import { checkWait, waitOnTask, type CheckedWait, type WaitOnTaskOptions } from "../../tasks/helpers/wait-on-task";
import type { TaskAssigneeAddress } from "../dispatch-assignee";
import { taskBoardWorkerBodyStateSchema, type TaskBoardWorkerBodyContext } from "../schemas";
import { assertJsonSafe } from "./json-safe";
import { HandedOverTaskError } from "./recorder-failure";
import { taskTitle } from "../../tasks/derived-title";

export interface CreateTaskDispatchOptions {
  /** Block-name prefix, so a refusal names the board it came from. */
  name: string;
  /** The declaring board's stable id — half of the durable address. */
  boardId: string;
  /**
   * The assignee this dispatch stands in for. Omitted for the board's fallback, which hands each row
   * over under the assignee it was claimed with.
   */
  assignee?: string;
  /** The assignee's dispatcher address: the entry it dispatches to and the session policy. */
  address: TaskAssigneeAddress;
  /** The board's claim gate, bound onto this block for `defineFlow` to apply to the entry. */
  binding: TaskBinding;
  /** Wait on the row once it is handed over, until it ends: a plan board's dispatch. */
  wait?: { collection: (ctx: BlockContext) => Promise<TaskCollectionRef> };
}

/**
 * Build the block the drain installs at one dispatcher assignee. Its input is the packed
 * `TaskWorkerInput`, the same value an inline worker would receive.
 */
export function createTaskDispatch(options: CreateTaskDispatchOptions): TaskWorker {
  const { name, boardId, assignee: named, address, binding, wait } = options;

  const handOver = async (payload: TaskWorkerInput, ctx: TaskBoardWorkerBodyContext) => {
    const claim = ctx.sequencer!.state.currentClaim;
    if (claim === undefined) {
      // Unreachable through the drain, which mints the ticket first; named so it never dispatches a
      // request with no row behind it.
      throw new Error(
        `[task-board] "${boardId}" cannot dispatch assignee "${named ?? "(fallback)"}": no claim is on the ` +
          `worker body state. This block must run inside the board's drain, after the claim.`
      );
    }
    // A row with no assignee has nothing to address the hand-over by: refused with the claim held.
    const assignee = named ?? claim.assignee;
    if (assignee === undefined) {
      throw new DispatchRefusedError(
        name,
        address,
        "flow-not-found",
        `[task-board] "${boardId}" could not dispatch task "${claim.taskId}": it names no ` +
          `assignee, and the fallback hands a task over by the name on it.`
      );
    }

    // Dependency outputs and `priorWork` are folded in after the claim, typed `unknown` and authored
    // by another worker, so a value that can't cross a process boundary most likely fails here.
    assertJsonSafe(payload, {
      label: `[task-board] "${boardId}" dispatch payload for task "${claim.taskId}"`,
    });

    // Round-trip here so both deployment modes (serialized, in-process) send the same value, and the
    // value checked is the value sent.
    const snapshot = JSON.parse(JSON.stringify(payload)) as TaskWorkerInput;

    const envelope: TaskDispatchInput = {
      boardId,
      assignee,
      taskId: claim.taskId,
      // Carried so the child's gate can verify it against the row, not trust it.
      attempt: claim.attempt,
      // Which turn of that attempt: a later turn's claim moves it.
      turn: claim.turn,
      createdAt: claim.createdAt,
      // Spread conditionally: the gate rejects a present key holding `undefined`.
      ...(claim.incarnationId !== undefined
        ? { incarnationId: claim.incarnationId }
        : {}),
      // The child's gate reads the row on this session's board, never on its own.
      ...(claim.session !== undefined ? { session: claim.session } : {}),
      payload: snapshot,
    };

    // Where this row goes is resolved per row from the packed row (never a store); a bad answer is
    // refused here, before dispatching, with the claim held.
    const task: TaskTargetQuery = {
      assignee,
      taskId: claim.taskId,
      input: snapshot,
      ...(claim.createdBy !== undefined ? { filedBy: claim.createdBy } : {}),
    };
    const action = await resolveTaskAction(name, address, task, ctx);
    // An existing session is delivered into, never created; the seam refuses a missing or
    // unreachable one before dispatching.
    const session = await resolveTaskSessionTarget(name, address, envelope, task, ctx);
    const flowKind = await resolveTaskFlowKind(name, address, task, ctx);
    const outside = (await address.outside?.(task, ctx)) === true;

    // Release before the point of no return (see the file header). `handOverAndWait` reads "no claim
    // on the state" as "handed over".
    await ctx.sequencer!.patchState({ currentClaim: undefined });

    const outcome = await dispatchThroughSeam(ctx, {
      type: "task",
      action,
      session,
      payload: envelope,
      from: name,
      // Stamped on the dispatched request record, so a run can be correlated back to its row.
      provenance: { taskId: claim.taskId },
      ...(outside ? { outside } : {}),
      // An assignee may name another flow; without `flowKind` the seam resolves on the sender.
      ...(flowKind !== undefined ? { flowKind } : {}),
    });

    if (!outcome.ok) {
      // Decided before anything is dispatched, so the claim is still ours: hand it back and throw, so
      // `recordError` fails the row.
      await ctx.sequencer!.patchState({ currentClaim: claim });
      // The same error a `dispatcher()` block throws, so a `.rescue()` can branch on `refused`.
      throw new DispatchRefusedError(
        name,
        address,
        outcome.refused,
        `[task-board] "${boardId}" could not dispatch task "${claim.taskId}" from assignee ` +
          `"${assignee}": ${outcome.detail}`
      );
    }

    // Past this point the child owns the row and nothing fallible remains. A lease that lapses before
    // the child's gate runs (an external runner, `queue` concurrency) is taken back there with a
    // fenced renewal (`task-entry.ts`).
    currentLeaseRenewal()?.stop();

    return {
      dispatched: true as const,
      taskId: claim.taskId,
      sessionId: outcome.sessionId,
      requestId: outcome.requestId,
      /** True when the child session already existed. */
      adopted: outcome.adopted,
    };
  };

  const block = handler({
    name,
    // Substrate-internal: the child session is the user-visible signal.
    transient: true,
    inputSchema: z.unknown(),
    sequencerStateSchema: taskBoardWorkerBodyStateSchema,
    execute: async (payload: TaskWorkerInput, ctx) => {
      if (wait === undefined) return handOver(payload, ctx);
      return handOverAndWait(payload, ctx);
    },
  });

  /**
   * A plan board's hand-over (see the file header): the wait's checks with
   * the claim held, the hand-over once, then the wait until the row ends. Any
   * failure past the hand-over is the plan's.
   */
  const handOverAndWait = async (payload: TaskWorkerInput, ctx: TaskBoardWorkerBodyContext) => {
    const collection = await wait!.collection(ctx);
    const taskId = payload.taskId;
    const key = `fsd.plan.dispatch:${boardId}:${taskId}:${payload.attempts}`;
    const waitOptions: WaitOnTaskOptions = {
      key: `${key}:wait`,
      waitAgain: true,
      ownBoard: true,
      message: `Waiting on the step "${taskTitle(payload)}" it handed to its own session`,
    };
    if (ctx.runOnce === undefined) {
      throw new Error(`[task-board] "${boardId}" can't wait on task "${taskId}": this request keeps no record to replay.`);
    }
    // Set once an earlier run of this request handed the row over: its replay.
    let replayed = false;
    try {
      let checked: CheckedWait | undefined;
      const handed = await ctx.runOnce(key, async () => {
        const passed = await checkWait(ctx, collection, taskId, waitOptions);
        if ("ok" in passed) {
          // The claim is still held: the row fails through the board's error path.
          throw new Error(
            `[task-board] "${boardId}" can't hand task "${taskId}" to a session of its own and wait on it: ` +
              `${passed.error}: ${passed.message}`
          );
        }
        checked = passed;
        return handOver(payload, ctx);
      });
      if (checked === undefined) {
        // The replay after a park: the row is the child's. Drop the claim the drain's tap took again on
        // the way here, and its renewal.
        replayed = true;
        await ctx.sequencer!.patchState({ currentClaim: undefined });
        currentLeaseRenewal()?.stop();
      }
      // On the replay the checks run here, past the hand-over.
      const waited = await waitOnTask(ctx, collection, taskId, waitOptions, checked);
      if (!waited.ok && waited.error !== "wait_ended_the_request") {
        throw new Error(`can't wait on it: ${waited.error}: ${waited.message}`);
      }
      return handed;
    } catch (error) {
      if (error instanceof SuspensionError) throw error;
      // Read off the state, so it holds only while `handOver` keeps the claim on every throw before its
      // release and hands it back on refusal: change either and fix this with it.
      const released = ctx.sequencer!.state.currentClaim === undefined;
      if (!replayed && !released) throw error;
      throw new HandedOverTaskError(boardId, taskId, error);
    }
  };

  // A fresh address object, so the assignee's own dispatcher stays unbound (refused outside this
  // board).
  markDispatcher(block, { ...address });
  bindTaskDispatcher(block, binding);
  // Declared over `z.unknown()` because the seam validates the envelope; the drain hands it the
  // packed worker input.
  return block as TaskWorker;
}
