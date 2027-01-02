/** The flow behind the screens: `sheet` is what they read; `check` looks at what is new in a document, and the rest is what the user does about it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { addSource, keep, removeSource, type Sheet } from "../ui/facts";
import { Refused } from "../ui/text";
import { check, checkInput } from "./check";
import { change, forScreens, readSheet, resources, sheetSchema } from "./store";

const id = z.string().min(1).max(100);
/** The sheet after it, so the window that made it needn't wait for its next read, or why not, in words. */
const answer = z.object({ sheet: sheetSchema.optional(), refused: z.string().optional() });
const changing = async (ctx: BlockContext, document: string, next: (now: Sheet) => Sheet) => {
  try {
    return { sheet: forScreens(await change(ctx, document, next)) } as never;
  } catch (error) {
    if (error instanceof Refused) return { refused: error.message };
    throw error;
  }
};

const actions = [
  handler({ name: "keep", inputSchema: z.object({ document: id, fact: id, note: z.string().max(1_000).nullable() }), outputSchema: answer, resources, execute: (input, ctx) => changing(ctx, input.document, (now) => keep(now, input.fact, input.note)) }),
  handler({ name: "addSource", inputSchema: z.object({ document: id, id, name: z.string().max(200), text: z.string().max(200_000) }), outputSchema: answer, resources, execute: (input, ctx) => changing(ctx, input.document, (now) => addSource(now, input)) }),
  handler({ name: "removeSource", inputSchema: z.object({ document: id, id }), outputSchema: answer, resources, execute: (input, ctx) => changing(ctx, input.document, (now) => removeSource(now, input.id)) }),
];

const sheet = defineView({
  scope: "user",
  description: "The facts of one document, with what each rests on.",
  block: handler({ name: "sheet", inputSchema: z.object({ document: id }), outputSchema: sheetSchema, resources, execute: async (input, ctx) => forScreens(await readSheet(ctx, input.document)) as never }),
});

export const createFlow = () =>
  defineFlow({ kind: "fact-stamp", actions: { check: { inputSchema: checkInput, block: check }, ...Object.fromEntries(actions.map((block) => [block.name, { inputSchema: block.inputSchema, block }])) } as never, views: { sheet } })({ id: "fact-stamp" });
