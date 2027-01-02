/**
 * Worker contract types. A worker is a plain `BlockDefinition` that returns its
 * result; the board or pattern running it writes the task's completion.
 */
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import { attachmentReferenceSchema } from "@flow-state-dev/core/attachments";

/**
 * Input contract handed to every worker, and the `inputSchema` workers reuse. A
 * declared schema filters, so a field the substrate packs but this omits never
 * reaches a worker that declares it.
 */
export const taskWorkerInputSchema = z.object({
  taskId: z.string(),
  goal: z.string(),
  /** Concise label for the task, distinct from `goal`. Mirrors `Task.title`. */
  title: z.string().optional(),
  /** Prose support text the worker renders into its prompt. Mirrors `Task.context`. */
  context: z.string().optional(),
  /** The brief's files (`Task.attachments`), in reference form. */
  attachments: z.array(attachmentReferenceSchema).optional(),
  input: z.unknown().optional(),
  /** Outputs of the task's `done` deps, keyed by dep task id, read from the collection at claim time. */
  deps: z.record(z.unknown()).optional(),
  attempts: z.number().int().nonnegative(),
  feedback: z.string().optional(),
  /** Every steer on the task (`Task.steers`), oldest first, whether or not an earlier attempt took it. */
  steers: z
    .array(
      z.object({
        message: z.string(),
        from: z.enum(["filer", "user", "board", "service"]),
        /** The question this steer answers, as it was asked; absent on a steer that answers none. */
        question: z.string().optional(),
        /** A `"service"` steer's sender, whose words these are. */
        by: z.string().optional(),
      })
    )
    .optional(),
  /** The finished task this one follows up (`Task.followUpOf`), on a follow-up only. */
  followUpOf: z.string().optional(),
  metadata: z.record(z.unknown()).optional(),
  /**
   * The row's server-written payload (`Task.sealed`), left by the code that filed it; never
   * model-written.
   */
  sealed: z.record(z.unknown()).optional(),
  /**
   * Observations from prior tasks in this board run, when the board's `flowPolicy`
   * selected any: the raw `observations`, and a `narrative` if the policy rendered
   * one. Absent otherwise, never a present `undefined`, which the JSON-safety check
   * on a dispatched payload rejects.
   */
  priorWork: z.unknown().optional(),
});

/** {@link taskWorkerInputSchema}'s type, generic over the task's typed `input`. */
export type TaskWorkerInput<TIn = unknown> = Omit<
  z.infer<typeof taskWorkerInputSchema>,
  "input"
> & { input?: TIn };

/** Any block whose input matches `TaskWorkerInput<TIn>`. */
export type TaskWorker<TIn = unknown, TOut = unknown> = BlockDefinition<any, any, TaskWorkerInput<TIn>, TOut>;

/** Named worker blocks, looked up by `task.assignee`. */
export type TaskWorkerRegistry = Record<string, TaskWorker>;
