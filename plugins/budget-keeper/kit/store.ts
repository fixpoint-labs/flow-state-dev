/** What Budget Keeper keeps: one record per user, and the lists last fetched (prices, and what models can do), apart because they are long and rarely change. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import type { Catalog } from "../ui/fit";
import { cutOff, type DayUsage, dayOf, EMPTY, type Kept, type PriceList, Refused, type Shown, shown, type Source, withTries } from "../ui/rules";

const id = z.string().min(1).max(200);
const price = z.tuple([z.number(), z.number()]);
const tokens = z.object({ input: z.number(), output: z.number() });
const side = z.enum(["from", "to"]);
export const choice = z.enum(["first", "second", "same"]);
const move = z.object({ worker: id, from: id, to: id });
const switched = z.object({ worker: id, from: id, to: z.array(id).max(20) });
/** What a new try is asked with. Its words' lengths are the rules' to refuse. */
export const askedSchema = z.object({ id, worker: id, name: z.string().max(200), job: z.string(), from: id, to: id });

const trySchema = askedSchema.extend({
  first: side,
  at: z.number(),
  run: z.string(),
  answers: z.object({ from: z.string(), to: z.string() }).nullable().default(null),
  used: z.object({ from: tokens.nullable().default(null), to: tokens.nullable().default(null) }),
  counted: z.string().nullable().default(null),
  failed: z.string().nullable().default(null),
  pick: choice.nullable().default(null),
});
const keptSchema = z.object({
  budget: z.number().nullable().default(null),
  told: z.string().nullable().default(null),
  own: z.record(price),
  tries: z.array(trySchema),
  spent: z.array(tokens.extend({ day: z.string(), model: z.string() })),
  switches: z.array(switched),
  version: z.number(),
});
export const shownSchema = keptSchema.extend({
  tries: z.array(trySchema.omit({ counted: true, run: true }).extend({ first: side.nullable(), answers: z.tuple([z.string(), z.string()]).nullable(), used: trySchema.shape.used.nullable() })),
});
export const listSchema = z.object({ on: z.string(), prices: z.record(price), long: z.record(z.tuple([z.number(), z.number(), z.number()])) });

/** The changes a screen may send. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("budget"), usd: z.number().nullable() }),
  z.object({ do: z.literal("told"), month: z.string().regex(/^\d{4}-\d\d$/) }),
  z.object({ do: z.literal("price"), model: id, price: price.nullable() }),
  z.object({ do: z.literal("pick"), id, pick: choice }),
  z.object({ do: z.literal("drop"), id }),
  z.object({ do: z.literal("switched"), change: move }),
  z.object({ do: z.literal("unswitched"), undone: switched }),
]);

const scope = { scope: "user", flowIsolation: false } as const;
/** What a block that reads or changes the record declares. */
export const resources = {
  budgetKeeper: defineResource({ ref: "budget-keeper/budget", ...scope, stateSchema: keptSchema, default: EMPTY as z.infer<typeof keptSchema> }),
} as const;
/** What a block that reads or changes the fetched prices declares. */
export const priceResources = {
  budgetKeeperPrices: defineResource({ ref: "budget-keeper/prices", ...scope, stateSchema: z.object({ list: listSchema.nullable().default(null) }), default: { list: null } }),
} as const;

export const catalogSchema = z.object({
  at: z.number(),
  models: z.array(z.object({ id: z.string(), about: z.string(), added: z.string().nullable(), context: z.number().nullable(), reads: z.array(z.string()), tools: z.boolean(), scores: z.record(z.number()) })),
});
/** What a block that reads or changes the fetched list of what models can do declares. */
export const catalogResources = {
  budgetKeeperCatalog: defineResource({ ref: "budget-keeper/catalog", ...scope, stateSchema: z.object({ catalog: catalogSchema.nullable().default(null) }), default: { catalog: null } }),
} as const;

const usageRecord = z.object({ worker: z.string().default(""), day: z.string().default(""), sources: z.array(z.unknown()).default([]) });
/**
 * Workforce's own usage records, one for each teammate and UTC day and one a day for what none of them did, only ever read here. Its `workerUsage`
 * view answers one sum for a period and a view can't read another view, while a task's cost needs the days
 * apart and the count on the tab needs the month's total. This is `workerUsageCollection` of
 * `@flow-state-dev/workforce`, spelled out because a plugin's server code can't import that package.
 */
export const usageResources = {
  "worker-usage": defineResourceCollection({ pattern: "worker-usage/**", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: usageRecord, llmWritable: false }),
} as const;
const DAY = 86_400_000;
/** What each teammate used on each of the last `days` UTC days, today included, and what the tries and everything else did. */
export async function readDays(ctx: BlockContext, days: number, at: number): Promise<readonly DayUsage[]> {
  const records = (ctx.resources as unknown as Record<string, { list(prefix: string): Promise<{ readonly state: unknown }[]> }>)["worker-usage"]!;
  const found = await Promise.all(Array.from({ length: days }, (_, back) => records.list(`${dayOf(at - back * DAY)}/`)));
  const all = found.flat().map(({ state }): DayUsage => {
    const { worker, day, sources } = usageRecord.parse(state ?? {});
    // The records also hold the end of the key that was used, which no screen here needs.
    return { worker, day, bySource: (sources as (Source & { key?: unknown })[]).map(({ key: _key, ...source }) => source) };
  });
  const first = dayOf(at - (days - 1) * DAY);
  const lately = (spent: Kept["spent"]) => spent.filter((one) => one.day >= first);
  return withTries(all, lately(recordOf(ctx).state.spent), lately(readShown(ctx).spent));
}

/** This run of the server. A comparison doesn't outlive the run that asked the models. */
export const RUN = crypto.randomUUID();

// A block's context isn't typed by the resources it declares, so the casts are here once.
const recordOf = (ctx: BlockContext) => (ctx.resources as unknown as { budgetKeeper: { readonly state: Kept } }).budgetKeeper;
const pricesRef = (ctx: BlockContext) => (ctx.resources as unknown as { budgetKeeperPrices: { readonly state: { list: PriceList | null }; setState(next: { list: PriceList }): Promise<void> } }).budgetKeeperPrices;

export const readShown = (ctx: BlockContext): Shown => shown(cutOff(recordOf(ctx).state, RUN));
export const readList = (ctx: BlockContext): PriceList | null => pricesRef(ctx).state.list;
export const keepList = (ctx: BlockContext, list: PriceList): Promise<void> => pricesRef(ctx).setState({ list });
const catalogRef = (ctx: BlockContext) => (ctx.resources as unknown as { budgetKeeperCatalog: { readonly state: { catalog: Catalog | null }; setState(next: { catalog: Catalog }): Promise<void> } }).budgetKeeperCatalog;
export const readKeptCatalog = (ctx: BlockContext): Catalog | null => catalogRef(ctx).state.catalog;
export const keepCatalog = (ctx: BlockContext, catalog: Catalog): Promise<void> => catalogRef(ctx).setState({ catalog });

/** Change the record as it is now, in one step. A refusal comes back in words and changes nothing. */
export async function keep(ctx: BlockContext, change: (now: Kept) => Kept): Promise<{ shown: Shown; refused?: string }> {
  const once = (now: Kept) => {
    try {
      const next = change(cutOff(now, RUN));
      return { state: next, result: { shown: shown(next) } } as never;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { shown: shown(now), refused: error.message } } as never;
    }
  };
  // On a busy machine the write alone gives up after three tries.
  return (await retryOnConflict(() => updateStateWith(recordOf(ctx) as never, once))) as { shown: Shown; refused?: string };
}
