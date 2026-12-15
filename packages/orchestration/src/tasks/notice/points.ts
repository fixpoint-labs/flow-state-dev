// FIX-3135; FIX-3143.
/**
 * The points of a delegated row's delivery, and the one value an ending's
 * points are raised with. A leaf: the delivery, the pass and the
 * `onTaskSettled` entry each raise one, and none imports another for it.
 *
 * - `orchestration.taskSettled` ({@link taskSettledHook}): a filer is hearing
 *   a task's ending. Placed by the sites that settle a heard notice.
 * - `orchestration.taskUndeliverable` ({@link taskUndeliverableHook}): a
 *   notice settled undeliverable, its filer gone or the notice aged out.
 * - `orchestration.midwayQuestionAsked` ({@link midwayQuestionAskedHook}): a
 *   task on the ledger asked its filer questions midway (raised by `task-board/task-request.ts`).
 *
 * The last two are points a ledger carries: it names them
 * (`defineTaskCollection({ carries })`), and every flow that declares it
 * places them (core's walk finds a collection's hook blocks), each with no
 * placing block, so only a kit's fills reach them, through
 * `SESSION_HOOK_FILLS`. Every block that writes the ledger raises the same
 * point ({@link raiseLedgerPoint}), whichever block it is.
 */
import { defineHook, type HookDefinition } from "@flow-state-dev/core/hooks";
import { raiseCarriedHook } from "@flow-state-dev/core/internal";
import type { BlockContext, BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import { ownHoldSchema } from "../schema/hold";
import type { Task } from "../schema/task";
import type { TaskNotice } from "./task-notice";

/** A notice, as `onTaskSettled` and a flow's block take it. */
export const taskSettledInputSchema = z
  .object({
    boardId: z.string().min(1),
    taskId: z.string().min(1),
    attempt: z.number().int().nonnegative(),
    ending: z.enum(["completed", "errored", "retried", "cancelled"]),
    output: z.unknown().optional(),
    error: z.string().optional(),
    question: z.string().optional(),
    waitedOn: z.literal(true).optional(),
    /** On a failure or a cancel: the dependents its ending cancelled that share its filer. */
    cancelled: z.array(z.string()).optional()
  })
  .strict();

/** A notice, as a flow's block takes it. */
export type TaskSettledInput = z.infer<typeof taskSettledInputSchema>;

/** What `orchestration.taskSettled` and `orchestration.taskUndeliverable` are raised with. Built by {@link taskSettledValue}. */
export const taskSettledValueSchema = z.object({
  /** The notice being settled. */
  notice: taskSettledInputSchema,
  /** The task, as the settling request read it, as plain data. */
  task: z.custom<Task>((value) => typeof value === "object" && value !== null && typeof (value as { id?: unknown }).id === "string"),
  /** The board the task is on: its id, and the session whose board it is. */
  board: z.object({ boardId: z.string(), session: z.string() })
});

/** What a `taskSettled` fill takes: the notice as every settle site holds it. */
export type TaskSettledValue = Omit<z.infer<typeof taskSettledValueSchema>, "notice"> & { readonly notice: TaskNotice };

/**
 * `task` as plain data, for a hook's value: a stored task can't be recorded as
 * it is read (a ref's read carries its live `items()` reader).
 */
export function plainTask(task: Task): Task {
  return JSON.parse(JSON.stringify(task)) as Task;
}

/**
 * The value every site that settles a notice raises `taskSettled` with, or
 * reports with: the one builder, so the sites can't drift. The task is copied
 * as plain data, since a stored task can't be recorded as it is read, and the
 * notice's list of cancelled dependents is copied as a list the schema takes.
 *
 * @internal On `@flow-state-dev/orchestration/internal`, for Workforce's settle sites.
 */
export function taskSettledValue(input: {
  readonly notice: TaskNotice | TaskSettledInput;
  readonly task: Task;
  readonly boardId: string;
  readonly session: string;
}): z.input<typeof taskSettledValueSchema> {
  const { cancelled, ...notice } = input.notice;
  return {
    notice: { ...notice, ...(cancelled !== undefined ? { cancelled: [...cancelled] } : {}) },
    task: plainTask(input.task),
    board: { boardId: input.boardId, session: input.session }
  };
}

/**
 * `orchestration.taskSettled`: a filer is hearing a task's ending, and its
 * notice is being settled, before it is acknowledged. Raised on the `onTaskSettled`
 * entry after the notice is taken and before the flow's block, and by any site that
 * hears a notice in the filer's name (a running turn that takes one itself).
 * Its fills wait, and a failure fails the step, so the notice stays owed and
 * is sent again: a fill that must happen once per ending (a failure report)
 * throws until it has.
 *
 * Not raised for an ending the filer never hears (a refused turn, the pass's
 * age-out, a write whose filer is gone): the last two raise
 * {@link taskUndeliverableHook} instead.
 */
export const taskSettledHook = defineHook({ name: "orchestration.taskSettled", inputSchema: taskSettledValueSchema });

// FIX-3143 D2.
/**
 * `orchestration.taskUndeliverable`: a notice was settled undeliverable, so
 * no filer will ever hear this ending (its session is gone while its board
 * remains, or the notice aged out unheard). Raised with `taskSettled`'s value
 * (one builder, {@link taskSettledValue}), naming the board the row was read
 * from, by the ending's write and by the filer's pass, right after the
 * board's `onUndeliverable`, on a ledger that carries it
 * (`defineTaskCollection({ carries })`, {@link raiseLedgerPoint}).
 *
 * Unlike `taskSettled`, nothing resends it: the notice is settled already. Its
 * fills run once, and one that fails is logged, never retried; the write or
 * pass it follows stands.
 *
 * @internal On `@flow-state-dev/orchestration/internal`: a ledger carries it, a kit fills it.
 */
export const taskUndeliverableHook = defineHook({ name: "orchestration.taskUndeliverable", inputSchema: taskSettledValueSchema });

/**
 * Raise {@link taskUndeliverableHook} for `notice` on `task`'s board: the
 * delivery's write and the filer's pass both raise it here. Keyed by the board
 * (its ledger and its session), the task, the attempt and the ending: two
 * boards of one ledger may hold the same task id, and one board's recorded
 * raise must never stand for the other's.
 */
export async function raiseUndeliverable(
  ctx: BlockContext,
  input: { readonly notice: TaskNotice; readonly task: Task; readonly boardId: string; readonly session: string }
): Promise<void> {
  const { notice, task, boardId, session } = input;
  await raiseLedgerPoint(ctx, boardId, taskUndeliverableHook, taskSettledValue(input), [boardId, session, task.id, String(notice.attempt), notice.ending]);
}

/** What `orchestration.midwayQuestionAsked` is raised with. */
const midwayQuestionAskedValueSchema = z.object({
  /** The board the task is on. */
  boardId: z.string(),
  /** The task as stored once the question was written. */
  task: z.custom<Task>((value) => typeof value === "object" && value !== null && typeof (value as { id?: unknown }).id === "string"),
  /** The row's open midway questions. */
  holds: z.array(ownHoldSchema)
});

/**
 * `orchestration.midwayQuestionAsked`: a task asked its filer questions
 * midway. Raised by `askMidway` from the asking request, once the question is
 * written and only when the row has a filer, with the row's open midway
 * questions; a durable replay of the asking turn raises it again with the
 * same hold ids, so a fill must be idempotent per hold. Its fills never fail
 * the question: one that throws is logged, and the question stays in the Inbox.
 *
 * @internal On `@flow-state-dev/orchestration/internal`: a ledger carries it, a kit fills it.
 */
export const midwayQuestionAskedHook = defineHook({ name: "orchestration.midwayQuestionAsked", inputSchema: midwayQuestionAskedValueSchema });

/** The carried placement of `hook` on ledger `boardId` as the running flow declares it, or `undefined`. */
function carriedPlacement(ctx: BlockContext, boardId: string, hook: HookDefinition): BlockDefinition | undefined {
  for (const entry of ctx.resources?.list?.() ?? []) {
    const config = entry.config as { readonly __taskCollection?: { readonly id?: string }; readonly __hookBlocks?: readonly BlockDefinition[] } | undefined;
    if (config?.__taskCollection?.id !== boardId) continue;
    return config.__hookBlocks?.find((block) => block.hookPlacement?.hook === hook);
  }
  return undefined;
}

/**
 * Raise `hook` on ledger `boardId` from the running block, when the ledger
 * carries it: its placement runs as a traced child of that block, keyed by
 * `key`, so a replay of the same raise finds its recorded run. Never throws:
 * a failed fill is logged, and the write, pass or question it follows stands.
 */
export async function raiseLedgerPoint(
  ctx: BlockContext,
  boardId: string,
  hook: HookDefinition,
  value: unknown,
  key: readonly string[]
): Promise<void> {
  const block = carriedPlacement(ctx, boardId, hook);
  if (block === undefined) return;
  try {
    await raiseCarriedHook(ctx, block, value, key);
  } catch (error) {
    console.warn(`[orchestration] a fill of "${hook.name}" failed; what it follows stands`, { boardId, error: (error as Error).message });
  }
}
