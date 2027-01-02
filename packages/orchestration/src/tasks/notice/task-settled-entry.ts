/** The `onTaskSettled` internal entry: how the session that filed a task hears it end. */
import { handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext, BlockDefinition, ConcurrencyConfig } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { Task } from "../schema/task";
import type { TaskCollectionRef } from "../collection/types";
import { readCommittedTask } from "../collection/read-committed";
import { decideTake, requestStates } from "../helpers/request-states";
import { cancelledDependents, clearNotice, deferredNoticePatch, isNoticeOwed, noticeTakenBy, type TaskNotice } from "./task-notice";
import { TASK_SETTLED_ENTRY, type DeclaredDelivery } from "./delivery";
import { delegatingBoardsOf, payBoardDebts, settlePassWake, type BoardDebts } from "./pass";
import { requestHostOf } from "@flow-state-dev/core/internal";
import { taskSettledHook, taskSettledInputSchema, taskSettledValue, taskSettledValueSchema, type TaskSettledInput, type TaskSettledValue } from "./points";

/** What `onTaskSettled` takes: a notice, or nothing (a wake: pay what is owed). */
const entryInputSchema = z.union([taskSettledInputSchema, z.object({}).strict()]);

const admittedSchema = z.object({
  owed: z.boolean(),
  notice: taskSettledInputSchema.optional(),
  /** Set with an owed notice: the value `taskSettled` is raised with. */
  settled: taskSettledValueSchema.optional()
});

/** Options of {@link taskSettledEntry}. */
export interface TaskSettledEntryOptions {
  /** The flow's own handling of one ending, given the notice. Runs once per ending. */
  readonly block: BlockDefinition<any, any>;
  /** Default `queue` on the session, so a second copy of one notice waits and finds it no longer owed. */
  readonly concurrency?: ConcurrencyConfig;
  /**
   * Whether this notice must wait, such as while the session is busy with work it must not run
   * beside. `true` runs nothing and leaves the notice owed, and the filer's pass sends it again with
   * its backoff. Its age, which ends it as undeliverable, counts from the last time it was turned
   * away. Default: never.
   */
  readonly defer?: (ctx: BlockContext, notice: TaskSettledInput) => Promise<boolean>;
}

/**
 * Whether a request is running now, neither parked nor ended. `false` on a host that keeps no such
 * record.
 */
async function isRunning(ctx: BlockContext, requestId: string): Promise<boolean> {
  return (await requestStates(ctx, [requestId]))?.[requestId] === "running";
}

/** The running session's board a notice names. */
async function boardOf(ctx: BlockContext, boardId: string) {
  return (await delegatingBoardsOf(ctx, boardId)).find((board) => board.ref.collectionId === boardId);
}

/**
 * A failure's or a cancel's notice, naming every dependent its ending cancelled. The ending's own
 * cascade misses a dependent another request filed after the board was read, so this touches the
 * board again first. A cascaded cancel owes no notice of its own, so this is the only way the filer
 * hears of it.
 *
 * @internal Exported for its tests.
 */
export async function withCascadeNamed(
  board: { ref: TaskCollectionRef; delivery: DeclaredDelivery },
  row: Task,
  notice: TaskSettledInput
): Promise<TaskSettledInput> {
  if (notice.ending !== "errored" && notice.ending !== "cancelled") return notice;
  try {
    await board.ref.payOwedCascades?.();
  } catch {
    // What it cancelled before failing is still named below.
  }
  const { cancelled: _sent, ...rest } = notice;
  await board.ref.loadCancelledBy?.(row.id);
  const named = cancelledDependents(row, board.ref.list());
  return named.length > 0 ? { ...rest, cancelled: named } : rest;
}

/**
 * Take `notice` for the running request in one conditional write, with the cancelled dependents
 * named. `"busy"` when a request that hasn't ended took it first; `"gone"` when it is no longer owed
 * or another request holds it. A taker that ended without clearing it is taken over.
 */
async function takeFor(
  ctx: BlockContext,
  board: { ref: TaskCollectionRef; delivery: DeclaredDelivery },
  row: Task,
  notice: TaskSettledInput
): Promise<TaskSettledInput | "busy" | "gone"> {
  const rule = await decideTake(ctx, noticeTakenBy(row, notice));
  if (rule.take === "busy") return "busy";
  if (board.ref.takeNotice !== undefined) {
    const took = await board.ref.takeNotice(row.id, notice, {
      by: ctx.request.identity.id,
      ...(rule.take === "takeover" ? { replacing: rule.replacing } : {})
    });
    if (took.outcome !== "recorded") return "gone";
  }
  return withCascadeNamed(board, row, notice);
}

/**
 * Take an owed notice in the running request, as `onTaskSettled` does before its block runs, but
 * without turning it away for `defer` or while the filing request is running. The copy queued for
 * `onTaskSettled` then runs nothing, unless this request ends without clearing the notice. The
 * caller handles the notice and clears it ({@link clearNotice}).
 *
 * On a custom board ref with no `takeNotice`, nothing records the take, so the queued copy can run
 * beside this request.
 *
 * @returns The notice taken, with the dependents its ending cancelled named, or `undefined` when
 *   the row doesn't owe it or another request holds it.
 */
export async function takeOwedNotice(ctx: BlockContext, notice: TaskNotice): Promise<TaskNotice | undefined> {
  const board = await boardOf(ctx, notice.boardId);
  const row = board === undefined ? undefined : await readCommittedTask(board.ref, notice.taskId);
  if (board === undefined || row === undefined || !isNoticeOwed(row, notice)) return undefined;
  const { cancelled, ...rest } = notice;
  const taken = await takeFor(ctx, board, row, { ...rest, ...(cancelled !== undefined ? { cancelled: [...cancelled] } : {}) });
  return typeof taken === "string" ? undefined : taken;
}

/**
 * Build the `onTaskSettled` internal entry, for any flow that hands rows out:
 *
 * ```ts
 * internal: { actions: { onTaskSettled: taskSettledEntry({ block: onEnding }) } }
 * ```
 *
 * It admits a notice only while its row owes it, takes it, runs `block` with it
 * (`taskSettledInputSchema`), then acknowledges it. If `block` fails, the notice stays owed and is
 * sent again. While the request that filed the task is running, the notice is turned away: a wait
 * there may read the ending first. An empty input (a wake) pays what this session's boards owe.
 */
export function taskSettledEntry(options: TaskSettledEntryOptions) {
  const admit = handler({
    name: "task-settled-admit",
    inputSchema: entryInputSchema,
    outputSchema: admittedSchema,
    execute: async (input, ctx) => {
      if (!("taskId" in input)) {
        // A wake: pay this session's own board of every delegating ledger the flow declares.
        const wake = await requestHostOf(ctx)?.wakes?.read(TASK_SETTLED_ENTRY);
        let nextDue: BoardDebts["nextDue"];
        for (const { ref, delivery } of await delegatingBoardsOf(ctx)) {
          const debts = await payBoardDebts(ctx, ref, {
            ...(delivery.noticeEntry !== undefined ? { noticeEntry: delivery.noticeEntry } : {}),
            ...(delivery.onUndeliverable !== undefined ? { onUndeliverable: delivery.onUndeliverable } : {})
          });
          if (debts.nextDue !== undefined) nextDue = nextDue === undefined ? debts.nextDue : Math.min(nextDue, debts.nextDue);
        }
        await settlePassWake(ctx, TASK_SETTLED_ENTRY, wake, nextDue);
        return { owed: false };
      }
      const notice = input as TaskSettledInput;
      const board = await boardOf(ctx, notice.boardId);
      const row = board?.ref.get(notice.taskId);
      // A notice its row doesn't owe was delivered already, or never owed.
      if (row === undefined || !isNoticeOwed(row, notice)) return { owed: false };
      // Not now: left owed, and the time recorded. Turned away while the filing request is running
      // too: a wait in it reads the ending first, and it sends what is still owed as it ends.
      const own = ctx.request.identity.id;
      const filing = row.filer?.requestId;
      const busy = options.defer !== undefined && (await options.defer(ctx, notice));
      // Recorded, so its pass sends the notice past its backoff once that request parks or ends.
      const heldFor = !busy && filing !== undefined && filing !== own && (await isRunning(ctx, filing)) ? filing : undefined;
      const notNow = async (whileRunning?: string) => {
        await board!.ref.patchMetadata(row.id, deferredNoticePatch(row, notice, board!.ref.now(), whileRunning));
        return { owed: false };
      };
      if (busy || heldFor !== undefined) return notNow(heldFor);
      const taken = await takeFor(ctx, board!, row, notice);
      // Recorded as turned away, so the notice doesn't age out while another request delivers it.
      if (taken === "busy") return notNow();
      if (taken === "gone") return { owed: false };
      return {
        owed: true,
        notice: taken,
        settled: taskSettledValue({ notice: taken, task: row, boardId: notice.boardId, session: ctx.session.identity.id })
      };
    }
  });

  /** The flow's block ran: acknowledge the notice, clearing only its marker. */
  const acknowledge = handler({
    name: "task-settled-acknowledge",
    inputSchema: admittedSchema,
    outputSchema: z.object({}),
    execute: async (admitted, ctx) => {
      const notice = admitted.notice as TaskNotice;
      const board = await boardOf(ctx, notice.boardId);
      await board?.ref.patchMetadata(notice.taskId, clearNotice(notice));
      return {};
    }
  });

  /**
   * The `taskSettled` point. Before the flow's block, which on some flows acknowledges inside
   * itself: a failed fill must leave the notice owed. A `.handler()`, not `taskSettledHook.block`,
   * which logs a failed fill and goes on when there are several.
   */
  const settledPoint = taskSettledHook.handler({
    name: "task-settled",
    execute: async (settled, _ctx, { fills, hook }) => {
      for (const fill of fills) await hook(fill, settled);
      return settled;
    }
  });

  const block = sequencer({ name: "on-task-settled", inputSchema: entryInputSchema })
    .step(admit)
    .tapIf(
      (admitted: z.infer<typeof admittedSchema>) => admitted.owed,
      (admitted: z.infer<typeof admittedSchema>) => admitted.settled as TaskSettledValue,
      settledPoint
    )
    .tapIf(
      (admitted: z.infer<typeof admittedSchema>) => admitted.owed,
      (admitted: z.infer<typeof admittedSchema>) => admitted.notice as TaskSettledInput,
      options.block
    )
    .tapIf((admitted: z.infer<typeof admittedSchema>) => admitted.owed, acknowledge);

  return {
    inputSchema: entryInputSchema,
    block,
    concurrency: options.concurrency ?? ("queue" as const)
  };
}
