/** Where the reports are kept: one record per repository and week, and a shelf that says which there are and what is being made. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { KINDS, type Report, SECTIONS, type Shelf } from "../ui/rules";

export const weekSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const pull = z.object({ n: z.number().int(), title: z.string() });
export const reportSchema = z.object({
  repository: z.string(),
  week: weekSchema,
  branch: z.string(),
  at: z.number(),
  merged: z.array(pull.extend({ kind: z.enum(KINDS), at: z.number().nullable().default(null), area: z.string().nullable().default(null) })),
  total: z.number(),
  aside: z.array(pull),
  asideTotal: z.number(),
  lines: z.array(z.object({ section: z.enum(SECTIONS), text: z.string(), pulls: z.array(z.number().int()) })),
  open: z.object({ total: z.number(), drafts: z.number(), still: z.array(pull.extend({ since: z.number() })), stillTotal: z.number() }).nullable(),
  wording: z.enum(["model", "titles", "none"]),
  partial: z.boolean(),
  artifact: z.string().nullable().default(null),
  behind: z.boolean().default(false),
});
export const shelfSchema = z.object({
  repository: z.string().nullable(),
  made: z.array(z.object({ repository: z.string(), week: weekSchema, at: z.number(), total: z.number().nullable().default(null) })),
  making: z.object({ week: weekSchema, at: z.number() }).nullable(),
  trouble: z.object({ week: weekSchema, said: z.string(), at: z.number() }).nullable(),
});
const EMPTY: z.infer<typeof shelfSchema> = { repository: null, made: [], making: null, trouble: null };

export const resources = {
  weeklyChangesShelf: defineResource({ ref: "weekly-report/shelf", scope: "user", flowIsolation: false, stateSchema: shelfSchema, default: EMPTY }),
  weeklyChanges: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "weekly-report/reports/*", stateSchema: reportSchema }),
} as const;

interface Ref<T> {
  readonly state: T;
}
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const stored = (ctx: BlockContext) =>
  ctx.resources as unknown as {
    weeklyChangesShelf: Ref<Shelf>;
    weeklyChanges: { getOptional(key: string): Promise<Ref<Report> | undefined>; create(key: string, state: Report): Promise<Ref<Report>> };
  };
/** Change `ref` in one step: two windows can write at once, and the write alone gives up after three tries. */
const update = <T, R>(ref: Ref<T>, next: (now: T) => { state: T; result: R }): Promise<R> => retryOnConflict(() => updateStateWith(ref as never, next as never)) as Promise<R>;
/** GitHub's names ignore case, and an owner's has no underscore. */
const keyOf = (repository: string, week: string) => `${repository.toLowerCase().replace("/", "_")}_${week}`;

export const readShelf = (ctx: BlockContext): Shelf => stored(ctx).weeklyChangesShelf.state;
export const changeShelf = <R>(ctx: BlockContext, next: (now: Shelf) => { state: Shelf; result: R }): Promise<R> => update(stored(ctx).weeklyChangesShelf, next);
/** Parsed again: a stored record has none of the fields that came later, and only the schema knows what stands in for them. */
export async function readReport(ctx: BlockContext, repository: string, week: string): Promise<Report | null> {
  const found = await stored(ctx).weeklyChanges.getOptional(keyOf(repository, week));
  return found === undefined ? null : reportSchema.parse(found.state);
}
export async function keepReport(ctx: BlockContext, report: Report): Promise<void> {
  const { weeklyChanges } = stored(ctx);
  const key = keyOf(report.repository, report.week);
  const old = await weeklyChanges.getOptional(key);
  if (old === undefined) await weeklyChanges.create(key, report);
  // Written again, it stays the same artifact, which now has an older one.
  else await update(old, ({ artifact = null }) => ({ state: { ...report, artifact, behind: artifact !== null }, result: null }));
}
export async function linkArtifact(ctx: BlockContext, repository: string, week: string, artifact: string): Promise<void> {
  const report = await stored(ctx).weeklyChanges.getOptional(keyOf(repository, week));
  if (report !== undefined) await update(report, (now) => ({ state: { ...now, artifact, behind: false }, result: null }));
}
