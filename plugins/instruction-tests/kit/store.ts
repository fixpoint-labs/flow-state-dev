/** What Instruction Tests keeps for each user: the saved requests with a line for each tested change, and every tested change in a record of its own. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { readCommitted, retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Edit, EMPTY, type Kept, KINDS, type Run, SIDES, tooMany } from "../ui/rules";

export const id = z.string().min(1).max(200);
const verdict = z.enum(["worse", "better", "same"]);
export const call = verdict.nullable();
export const outcome = z.enum(["applied", "dropped", "undone"]);
export const side = z.enum(SIDES);
const check = z.object({ id, kind: z.enum(KINDS), words: z.string(), count: z.number().nullable().default(null) });
const mark = z.object({ met: z.boolean().nullable().default(null), quote: z.string().nullable().default(null), why: z.string().nullable().default(null) });
const answer = z.object({ n: z.number(), text: z.string().nullable().default(null), why: z.string().nullable().default(null), words: z.number(), marks: z.array(mark), again: z.boolean().default(false) });
export const versionSchema = z.object({ core: z.string(), added: z.string(), model: id, team: z.boolean().default(false) });
const words = { request: z.string(), material: z.string(), checks: z.array(check).max(20) };
/** A request as a screen sends it. Its lengths are the rules' to refuse. */
export const savedInput = z.object({ id, worker: id, ...words, reply: z.string().max(200).nullable().default(null) });
export const runSchema = z.object({
  id,
  worker: id,
  name: z.string(),
  at: z.number(),
  fixed: z.boolean(),
  now: versionSchema,
  changed: versionSchema,
  tests: z.array(z.object({ id, ...words, now: z.array(answer), changed: z.array(answer), call: call.default(null), more: z.boolean().default(false), enough: z.boolean().default(false) })),
  beat: z.number(),
  stopped: z.boolean(),
  turn: z.number(),
  outcome: outcome.nullable().default(null),
  version: z.number(),
});
const summary = z.object({
  id,
  worker: id,
  at: z.number(),
  change: z.string(),
  counts: z.object({ worse: z.number(), better: z.number(), close: z.number(), unsure: z.number(), same: z.number() }),
  broke: z.array(z.string()),
  silent: z.boolean().default(false),
  landed: z.number(),
  wanted: z.number(),
  beat: z.number(),
  stopped: z.boolean(),
  outcome: outcome.nullable().default(null),
  version: z.number(),
});
export const keptSchema = z.object({ saved: z.array(savedInput.extend({ at: z.number() })), runs: z.array(summary), version: z.number() });

const scope = { scope: "user", flowIsolation: false } as const;
/** What a block that reads or changes the record declares. */
export const resources = {
  instructionTests: defineResource({ ref: "instruction-tests/tests", ...scope, stateSchema: keptSchema, default: EMPTY as z.infer<typeof keptSchema> }),
  instructionTestRuns: defineResourceCollection({ ...scope, pattern: "instruction-tests/runs/*", prefetchMode: "lazy", stateSchema: runSchema }),
} as const;

type Ref<T> = { readonly state: T; updateState(make: (now: T) => T): Promise<unknown> };
type Runs = { getOptional(key: string): Promise<Ref<Run> | undefined>; create(key: string, run: Run): Promise<unknown>; delete(key: string): Promise<void> };
// A block's context isn't typed by the resources it declares, so the casts are here once.
const recordOf = (ctx: BlockContext) => (ctx.resources as unknown as { instructionTests: Ref<Kept> }).instructionTests;
const runsOf = (ctx: BlockContext) => (ctx.resources as unknown as { instructionTestRuns: Runs }).instructionTestRuns;

export const readKept = (ctx: BlockContext): Kept => recordOf(ctx).state;
/** The record as it is stored now, which an answer landing beside this one may have changed. */
export const readKeptNow = async (ctx: BlockContext): Promise<Kept> => (await readCommitted(recordOf(ctx), (now) => now)) ?? readKept(ctx);
export const readRun = async (ctx: BlockContext, run: string): Promise<Run | null> => (await runsOf(ctx).getOptional(run))?.state ?? null;
/** A tested change as it is stored now. */
export async function readRunNow(ctx: BlockContext, run: string): Promise<Run | null> {
  const ref = await runsOf(ctx).getOptional(run);
  return ref === undefined ? null : ((await readCommitted(ref, (now) => now)) ?? null);
}

const update = async <T>(ref: Ref<T>, make: (now: T) => T): Promise<T> =>
  // On a busy machine the write alone gives up after three tries.
  (await retryOnConflict(() =>
    updateStateWith(ref as never, (now: T) => {
      const next = make(now);
      return { state: next, result: next } as never;
    }),
  )) as T;

export const keep = (ctx: BlockContext, edit: Edit): Promise<Kept> => update(recordOf(ctx), (now) => apply(now, edit, Date.now()));
/** Change a tested change. `null` when it was deleted meanwhile. */
export async function keepRun(ctx: BlockContext, run: string, make: (now: Run) => Run): Promise<Run | null> {
  const ref = await runsOf(ctx).getOptional(run);
  return ref === undefined ? null : update(ref, make);
}
export async function addRun(ctx: BlockContext, run: Run, first: Edit): Promise<void> {
  await runsOf(ctx).create(run.id, run);
  const kept = await keep(ctx, first);
  for (const old of tooMany(kept, run.worker)) await dropRun(ctx, old);
}
export async function dropRun(ctx: BlockContext, run: string): Promise<Kept> {
  await runsOf(ctx).delete(run);
  return keep(ctx, { do: "forget", id: run });
}
