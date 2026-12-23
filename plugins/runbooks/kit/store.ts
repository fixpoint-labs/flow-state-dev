/** Where runbooks and runs live: one record per user for the runbooks, and one per run. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { applyRun, begin, checked, type Heard, MOST, outlived, Refused, type Run, type Runbook, type RunEdit } from "../ui/rules";

export const idSchema = z.string().regex(/^[\w-]{1,60}$/);
export const stepSchema = z.object({ id: idSchema, title: z.string(), how: z.string(), owner: z.string().nullable().default(null), ownerName: z.string(), proof: z.string(), approval: z.boolean(), days: z.number().nullable().default(null) });
export const runbookSchema = z.object({ id: idSchema, name: z.string(), about: z.string(), steps: z.array(stepSchema), updatedAt: z.number(), version: z.number() });
const shelfSchema = z.object({ runbooks: z.array(runbookSchema) });
const resultSchema = z.object({ how: z.enum(["completed", "errored", "cancelled"]), text: z.string(), at: z.number() });
export const checkSchema = z.object({ met: z.boolean(), quote: z.string(), missing: z.string(), failed: z.boolean() });
const doneSchema = z.object({ at: z.number(), by: z.enum(["you", "check"]), evidence: z.string() });
const attemptSchema = z.object({
  at: z.number(),
  note: z.string(),
  sessionId: z.string(),
  claim: z.object({ by: z.string(), at: z.number() }).nullable().default(null),
  taskId: z.string().nullable().default(null),
  after: z.string().nullable().default(null),
  trouble: z.object({ why: z.string(), at: z.number() }).nullable().default(null),
  result: resultSchema.nullable().default(null),
  check: checkSchema.nullable().default(null),
});
export const runSchema = z.object({
  id: idSchema,
  runbook: idSchema,
  runbookName: z.string(),
  name: z.string(),
  values: z.record(z.string(), z.string()),
  steps: z.array(stepSchema),
  entries: z.array(
    z.object({
      step: idSchema,
      openedAt: z.number().nullable().default(null),
      attempts: z.array(attemptSchema),
      mine: z.number().nullable().default(null),
      held: z.number(),
      done: doneSchema.nullable().default(null),
      before: z.array(doneSchema),
      lesson: z.string().nullable().default(null),
      due: z.string().nullable().default(null),
    }),
  ),
  startedAt: z.number(),
  zone: z.string(),
  ended: z.object({ at: z.number(), how: z.enum(["done", "stopped"]), why: z.string() }).nullable().default(null),
  version: z.number(),
});

const at = z.number().int().min(0);
const turn = z.number().int().min(1);
const id = z.string().min(1).max(200);
/** What a screen may do to a run. What a task came to, and the check, are the server's alone. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("claim"), at, turn, by: id, sessionId: id }),
  z.object({ do: z.literal("filed"), at, turn, taskId: id }),
  z.object({ do: z.literal("trouble"), at, turn, by: id, why: z.string() }),
  z.object({ do: z.literal("approve"), at, turn }),
  z.object({ do: z.literal("back"), at, turn, note: z.string() }),
  z.object({ do: z.literal("again"), at, turn }),
  z.object({ do: z.literal("takeOver"), at }),
  z.object({ do: z.literal("giveBack"), at }),
  z.object({ do: z.literal("submit"), at, evidence: z.string() }),
  z.object({ do: z.literal("reopen"), at }),
  z.object({ do: z.literal("lesson"), at, text: z.string() }),
  z.object({ do: z.literal("due"), at, day: z.string().nullable() }),
  z.object({ do: z.literal("stop"), why: z.string() }),
]);

export const resources = {
  runbooks: defineResource({ scope: "user", flowIsolation: false, stateSchema: shelfSchema, default: { runbooks: [] } }),
  runbookRuns: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "runbook-runs/*", stateSchema: runSchema }),
} as const;

interface Ref<T> {
  readonly state: T;
}
interface Runs {
  getOptional(key: string): Promise<Ref<Run> | undefined>;
  create(key: string, state: Run): Promise<unknown>;
  delete(key: string): Promise<unknown>;
  list(): Promise<readonly Ref<Run>[]>;
}
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const held = (ctx: BlockContext) => ctx.resources as unknown as { runbooks: Ref<{ runbooks: readonly Runbook[] }>; runbookRuns: Runs };

/** Change `ref` in one step. Two windows and a finished task can write at once, and the write alone gives up after three tries. */
const update = <T, R>(ref: Ref<T>, next: (now: T) => { state: T; result: R }): Promise<R> => retryOnConflict(() => updateStateWith(ref as never, next as never)) as Promise<R>;
/** What `work` answers, or its refusal in words. */
async function refusing<T extends object>(work: () => Promise<T>): Promise<T | { refused: string }> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof Refused) return { refused: error.message };
    throw error;
  }
}

export const readRunbooks = (ctx: BlockContext): readonly Runbook[] => held(ctx).runbooks.state.runbooks;
export const readRuns = async (ctx: BlockContext): Promise<Run[]> => (await held(ctx).runbookRuns.list()).map((ref) => ref.state).sort((a, b) => b.startedAt - a.startedAt);
export const readRun = async (ctx: BlockContext, run: string): Promise<Run | undefined> => (await held(ctx).runbookRuns.getOptional(run))?.state;

/** Store `draft`. `seen` is the version it was written over, 0 for a new one, so an older window can't undo a newer save. */
export const saveRunbook = (ctx: BlockContext, draft: Omit<Runbook, "updatedAt" | "version">, seen: number) =>
  refusing(() =>
    update(held(ctx).runbooks, ({ runbooks }) => {
      const before = runbooks.find((one) => one.id === draft.id);
      if (before === undefined && seen !== 0) throw new Refused("This runbook was removed in another window. Copy your steps, then start a new one.");
      const next = checked(draft);
      // Sent again after its answer was lost.
      if (before !== undefined && JSON.stringify(checked(before)) === JSON.stringify(next)) return { state: { runbooks }, result: { runbook: before } };
      if (before !== undefined && before.version !== seen) throw new Refused("This runbook was changed in another window. Copy what you need, discard this, then edit it again.");
      if (before === undefined && runbooks.length >= MOST.runbooks) throw new Refused(`You can keep ${MOST.runbooks} runbooks. Remove one first.`);
      const runbook: Runbook = { ...next, updatedAt: Date.now(), version: seen + 1 };
      return { state: { runbooks: before === undefined ? [...runbooks, runbook] : runbooks.map((one) => (one.id === runbook.id ? runbook : one)) }, result: { runbook } };
    }),
  );

/** Remove a runbook and the record of its runs. */
export const removeRunbook = (ctx: BlockContext, runbook: string) =>
  refusing(async () => {
    const runs = (await readRuns(ctx)).filter((run) => run.runbook === runbook);
    if (runs.some((run) => run.ended === null)) throw new Refused("A run of it is under way. Finish or stop that first.");
    await update(held(ctx).runbooks, ({ runbooks }) => ({ state: { runbooks: runbooks.filter((one) => one.id !== runbook) }, result: null }));
    for (const run of runs) await held(ctx).runbookRuns.delete(run.id);
    return {};
  });

export const startRun = (ctx: BlockContext, input: { runbook: string; id: string; name: string; values: Record<string, string>; zone: string }) =>
  refusing(async () => {
    // Pressed twice, or sent again after its answer was lost.
    const already = await readRun(ctx, input.id);
    if (already !== undefined) return { run: already };
    const runbook = readRunbooks(ctx).find((one) => one.id === input.runbook);
    if (runbook === undefined) throw new Refused("This runbook was removed in another window.");
    const runs = await readRuns(ctx);
    if (runs.filter((run) => run.ended === null).length >= MOST.underWay) throw new Refused(`${MOST.underWay} runs are under way. Finish or stop one first.`);
    const run = begin(runbook, input, Date.now());
    await held(ctx).runbookRuns.create(run.id, run);
    return { run };
  });

/** Do `edit` to a run as it is now, in one step. */
export const editRun = (ctx: BlockContext, run: string, edit: RunEdit | Heard) =>
  refusing(async () => {
    const ref = await held(ctx).runbookRuns.getOptional(run);
    if (ref === undefined) throw new Refused("This run is gone. It was removed in another window.");
    const done = await update(ref, (now) => {
      const after = applyRun(now, edit, Date.now());
      return { state: after, result: { run: after, ends: now.ended === null && after.ended !== null } };
    });
    if (done.ends) for (const old of outlived((await readRuns(ctx)).filter((one) => one.runbook === done.run.runbook))) await held(ctx).runbookRuns.delete(old.id);
    return { run: done.run };
  });
