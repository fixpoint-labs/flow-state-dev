/** Where the facts live: one sheet per document, for its user. */
import { defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { EMPTY, type Sheet } from "../ui/facts";

export const source = z.object({ how: z.enum(["file", "web", "you", "added"]), title: z.string(), at: z.string() });
const passage = z.object({ source, words: z.string() }).nullable().default(null);
const fact = z.object({
  id: z.string(),
  says: z.string(),
  sentence: z.string(),
  kind: z.enum(["backed", "disputed", "none"]),
  why: z.string(),
  passage,
  other: passage,
  wording: z.string().nullable().default(null),
  kept: z.object({ note: z.string() }).nullable().default(null),
});
export const sheetSchema = z.object({
  n: z.number(),
  facts: z.array(fact),
  plain: z.array(z.string()),
  tried: z.array(z.string()),
  added: z.array(z.object({ id: z.string(), name: z.string(), text: z.string() })),
  judge: z.object({ model: z.string(), same: z.boolean() }).nullable().default(null),
  checking: z.object({ by: z.string(), at: z.number() }).nullable().default(null),
  trouble: z.string().nullable().default(null),
});

export const resources = {
  factSheets: defineResourceCollection({ pattern: "fact-stamp/sheets/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: sheetSchema }),
} as const;

type Ref = { readonly state: Sheet };
type Sheets = { getOptional(key: string): Promise<Ref | undefined>; getOrCreate(key: string, initial: Sheet): Promise<Ref> };
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const sheetsOf = (ctx: BlockContext) => (ctx.resources as unknown as { factSheets: Sheets }).factSheets;

export const readSheet = async (ctx: BlockContext, document: string): Promise<Sheet> => (await sheetsOf(ctx).getOptional(document))?.state ?? EMPTY;
/** Change a document's sheet by `next`, in one step, and answer with the sheet after it. */
export async function change(ctx: BlockContext, document: string, next: (now: Sheet) => Sheet): Promise<Sheet> {
  const ref = await sheetsOf(ctx).getOrCreate(document, EMPTY);
  // Two windows can write at once, and the write alone gives up after three tries.
  return (await retryOnConflict(() =>
    updateStateWith(ref as never, (now: unknown) => {
      const state = next(now as Sheet);
      return { state, result: state } as never;
    }),
  )) as Sheet;
}
/** The sheet for a screen, which reads it every two seconds: without the text of the sources. */
export const forScreens = (sheet: Sheet): Sheet => ({ ...sheet, added: sheet.added.map((one) => ({ ...one, text: "" })) });
