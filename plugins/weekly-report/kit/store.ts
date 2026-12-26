/** Where the reports are kept: a record per week, and a shelf that lists them and holds replies for the next draft. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { KINDS, type Kept, LONGEST, MOST, type Report, SECTIONS } from "../ui/rules";

const id = z.string().min(1).max(300);
export const weekSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const taskSchema = z.object({ sessionId: id, taskId: id }).nullable();
export const factSchema = z.object({
  key: id,
  kind: z.enum(KINDS),
  at: z.number(),
  title: z.string().max(400),
  words: z.string().max(LONGEST.words + 50),
  who: z.string().max(200).nullable(),
  times: z.number().int().min(1),
  task: taskSchema,
});
export const lineSchema = z.object({ id, section: z.enum(SECTIONS), text: z.string().max(LONGEST.line), fact: factSchema.nullable(), quote: z.string().max(LONGEST.words + 50).nullable(), doubt: z.boolean(), edited: z.boolean() });
export const tiedSchema = z.object({ sessionId: id, taskId: id, title: z.string().max(400) }).nullable();
const promiseSchema = z.object({ id, text: z.string(), task: tiedSchema, first: weekSchema });
export const outcomeSchema = z.enum(["done", "not", "dropped"]);
export const reportSchema = z.object({
  week: weekSchema,
  status: z.enum(["draft", "approved", "none"]),
  from: z.number(),
  until: z.number(),
  lines: z.array(lineSchema),
  past: z.array(promiseSchema.extend({ outcome: outcomeSchema.nullable(), recorded: z.boolean(), why: z.string().nullable(), again: z.boolean().nullable(), fact: factSchema.nullable() })),
  next: z.array(promiseSchema),
  checks: z.array(z.object({ key: id, quote: z.string() })),
  wording: z.enum(["model", "titles"]),
  version: z.number(),
});
export const shelfSchema = z.object({
  reports: z.array(z.object({ week: weekSchema, status: z.enum(["draft", "approved", "none"]), until: z.number(), lines: z.number(), version: z.number() })),
  /** Replies the user kept for a report. `week`: the report that took it. */
  held: z.array(z.object({ fact: factSchema, week: weekSchema.nullable() })),
});
export type Shelf = z.infer<typeof shelfSchema>;
const EMPTY: Shelf = { reports: [], held: [] };

export const resources = {
  weeklyReportShelf: defineResource({ scope: "user", flowIsolation: false, stateSchema: shelfSchema, default: EMPTY }),
  weeklyReports: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "weekly-reports/*", stateSchema: reportSchema }),
} as const;

interface Ref<T> {
  readonly state: T;
}
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const kept = (ctx: BlockContext) =>
  ctx.resources as unknown as {
    weeklyReportShelf: Ref<Shelf>;
    weeklyReports: { getOptional(key: string): Promise<Ref<Report> | undefined>; create(key: string, state: Report): Promise<Ref<Report>> };
  };
/** Change `ref` in one step: two windows can write at once, and the write alone gives up after three tries. */
const update = <T, R>(ref: Ref<T>, next: (now: T) => { state: T; result: R }): Promise<R> => retryOnConflict(() => updateStateWith(ref as never, next as never)) as Promise<R>;

export const readShelf = (ctx: BlockContext): Shelf => kept(ctx).weeklyReportShelf.state;
export const readReport = async (ctx: BlockContext, week: string): Promise<Report | null> => (await kept(ctx).weeklyReports.getOptional(week))?.state ?? null;
export const changeShelf = <R>(ctx: BlockContext, next: (now: Shelf) => { state: Shelf; result: R }): Promise<R> => update(kept(ctx).weeklyReportShelf, next);

/** Change the report of `week` in one step and list it on the shelf. `next` may answer null to make none. */
export async function changeReport(ctx: BlockContext, week: string, next: (now: Report | null) => Report | null): Promise<Report | null> {
  const { weeklyReports } = kept(ctx);
  const ref = await weeklyReports.getOptional(week);
  let after: Report | null;
  if (ref === undefined) {
    after = next(null);
    if (after === null) return null;
    try {
      await weeklyReports.create(week, after);
    } catch (error) {
      // Another window made it first: change that one.
      if ((await weeklyReports.getOptional(week)) === undefined) throw error;
      return changeReport(ctx, week, next);
    }
  } else {
    after = await update(ref, (now) => {
      const state = next(now) ?? now;
      return { state, result: state };
    });
  }
  const { status, until, lines, version } = after;
  await changeShelf(ctx, (shelf) => {
    const old = shelf.reports.find((one) => one.week === week);
    // Two changes can reach the shelf in the other order.
    if (old !== undefined && old.version >= version) return { state: shelf, result: null };
    return { state: { ...shelf, reports: [...shelf.reports.filter((one) => one.week !== week), { week, status, until, lines: lines.length, version }] }, result: null };
  });
  return after;
}

export const keptOf = (shelf: Shelf): readonly Kept[] => shelf.reports;
/** The newest replies held. One that a report took is only a mark on the reply, so those go first. */
export const trimHeld = (held: Shelf["held"]): Shelf["held"] => (held.length <= MOST.held ? held : [...held.filter((one) => one.week !== null).slice(-10), ...held.filter((one) => one.week === null)].slice(-MOST.held));
