/** Schemas the Task Board's blocks hand each other, and its sequencers' state shapes. */
import { z, type ZodTypeAny } from "zod";
import { transientSlot } from "@flow-state-dev/core";
import type { BlockContext, StateRef } from "@flow-state-dev/core/types";
import type { Task } from "../tasks";
import { taskClaimTicketSchema } from "../tasks/claim-ticket";

/**
 * Default outer-sequencer state shape: a `tasks` record under the default key.
 * The value is `z.unknown()` because inferring a deep record of `taskSchema`
 * exhausts the typecheck.
 */
const tasksRecordSchema: ZodTypeAny = z
  .record(z.string(), z.unknown())
  .default({});

export const taskBoardStateSchema: ZodTypeAny = z.object({
  tasks: tasksRecordSchema,
});

/**
 * Per-worker (outer) sequencer state. `lastClaimed`, set by `claimTask`, is what
 * `checkBoard` reads to decide whether to sleep. A `transientSlot`, so idle polls
 * don't fill the SSE stream with patches.
 */
export const taskBoardWorkerStateSchema = z.object({
  lastClaimed: transientSlot(z.boolean().default(false)),
});

/**
 * Worker-body sequencer state, fresh for each iteration of the worker loop.
 *
 * `currentClaim` is the ticket for the task this worker holds. Both recorders
 * present it as `claim`, so a write-back from a displaced attempt declines
 * instead of settling another worker's live attempt. It lives on the body because
 * the recorders run inside the body's `.rescue()` scope.
 */
export const taskBoardWorkerBodyStateSchema = z.object({
  currentClaim: transientSlot(taskClaimTicketSchema.optional()),
  /**
   * The ledger id a gate served by many ledgers read the claimed row from, so its
   * recorders settle the claim there. Unset on a board's own drain and gate.
   */
  currentLedger: transientSlot(z.string().optional()),
});

/** Context of a block running inside the declared worker-body sequencer. */
export type TaskBoardWorkerBodyContext = Omit<BlockContext, "sequencer"> & {
  sequencer?: StateRef<z.infer<typeof taskBoardWorkerBodyStateSchema>>;
};

/**
 * Output of `claimTask`. When `claimed` is false the pipeline skips to
 * `checkBoard`. `task` is a `Task` at runtime, typed `z.unknown()` for the reason
 * `tasksRecordSchema` is.
 */
export const claimResultSchema = z.object({
  claimed: z.boolean(),
  task: z.unknown().optional(),
});

export type ClaimResult = {
  claimed: boolean;
  task?: Task;
};

/** Output of `checkBoard`, read by the worker's `loopBack` predicate. */
export const checkBoardOutputSchema = z.object({
  shouldContinue: z.boolean(),
  reason: z.enum(["drained", "exit", "claimed", "idle", "blocked"]),
});

export type CheckBoardOutput = z.infer<typeof checkBoardOutputSchema>;
