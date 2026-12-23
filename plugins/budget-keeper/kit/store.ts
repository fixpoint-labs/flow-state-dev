/** What Budget Keeper keeps: one record per user, and the price list last fetched, apart because it is long and rarely changes. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { EMPTY, type Kept, type PriceList, Refused, type Shown, shown } from "../ui/rules";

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
  answers: z.object({ from: z.string(), to: z.string() }).nullable().default(null),
  used: z.object({ from: tokens.nullable().default(null), to: tokens.nullable().default(null) }),
  counted: z.string().nullable().default(null),
  failed: z.string().nullable().default(null),
  pick: choice.nullable().default(null),
});
const keptSchema = z.object({
  budget: z.number().nullable().default(null),
  own: z.record(price),
  tries: z.array(trySchema),
  spent: z.array(tokens.extend({ day: z.string(), model: z.string() })),
  switches: z.array(switched),
  version: z.number(),
});
export const shownSchema = keptSchema.extend({
  tries: z.array(trySchema.omit({ counted: true }).extend({ first: side.nullable(), answers: z.tuple([z.string(), z.string()]).nullable(), used: trySchema.shape.used.nullable() })),
});
export const listSchema = z.object({ on: z.string(), prices: z.record(price) });

/** The changes a screen may send. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("budget"), usd: z.number().nullable() }),
  z.object({ do: z.literal("price"), model: id, price: price.nullable() }),
  z.object({ do: z.literal("pick"), id, pick: choice }),
  z.object({ do: z.literal("drop"), id }),
  z.object({ do: z.literal("switched"), change: move }),
  z.object({ do: z.literal("unswitched"), undone: switched }),
]);

const scope = { scope: "user", flowIsolation: false } as const;
/** What a block that reads or changes the record declares. */
export const resources = {
  budgetKeeper: defineResource({ ...scope, stateSchema: keptSchema, default: EMPTY as z.infer<typeof keptSchema> }),
} as const;
/** What a block that reads or changes the fetched prices declares. */
export const priceResources = {
  budgetKeeperPrices: defineResource({ ...scope, stateSchema: z.object({ list: listSchema.nullable().default(null) }), default: { list: null } }),
} as const;

// A block's context isn't typed by the resources it declares, so the casts are here once.
const recordOf = (ctx: BlockContext) => (ctx.resources as unknown as { budgetKeeper: { readonly state: Kept } }).budgetKeeper;
const pricesRef = (ctx: BlockContext) => (ctx.resources as unknown as { budgetKeeperPrices: { readonly state: { list: PriceList | null }; setState(next: { list: PriceList }): Promise<void> } }).budgetKeeperPrices;

export const readShown = (ctx: BlockContext): Shown => shown(recordOf(ctx).state);
export const readList = (ctx: BlockContext): PriceList | null => pricesRef(ctx).state.list;
export const keepList = (ctx: BlockContext, list: PriceList): Promise<void> => pricesRef(ctx).setState({ list });

/** Change the record as it is now, in one step. A refusal comes back in words and changes nothing. */
export async function keep(ctx: BlockContext, change: (now: Kept) => Kept): Promise<{ shown: Shown; refused?: string }> {
  const once = (now: Kept) => {
    try {
      const next = change(now);
      return { state: next, result: { shown: shown(next) } } as never;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { shown: shown(now), refused: error.message } } as never;
    }
  };
  // On a busy machine the write alone gives up after three tries.
  return (await retryOnConflict(() => updateStateWith(recordOf(ctx) as never, once))) as { shown: Shown; refused?: string };
}
