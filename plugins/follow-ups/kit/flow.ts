/** The flow behind the screens: `read` has a model read some notes, `act` is everything the user does, `show` and `note` are what the screens draw. */
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Act, clean, dueItems, isDay, LONGEST, oldLines, type Reading, Refused, waiting, weigh } from "../ui/rules";
import { sampleBook, sampleTexts } from "../ui/sample";
import { notesInWords, readingSchema, TASK } from "./reader";
import { bookSchema, change, changedSchema, dropTexts, keepText, readBook, resources, textOf } from "./store";

const id = z.string().regex(/^[\w-]{1,60}$/);
const day = z.string().refine(isDay, "Not a date.");

// --- Reading some notes --------------------------------------------------------------------------

/** The text of `note`, and which of its lines stood in notes read before it. */
async function lines(ctx: BlockContext, note: string): Promise<{ text: string; old: boolean[] }> {
  const { notes } = readBook(ctx);
  const [text, ...earlier] = await Promise.all([note, ...notes.filter((one) => one.id !== note && one.state === "read").map((one) => one.id)].map((one) => textOf(ctx, one)));
  if (text === undefined) throw new Error("The text of these notes is gone.");
  return { text, old: oldLines(text, earlier.filter((one) => one !== undefined)) };
}

export const ADDED_BEFORE = "You added these notes before. Nothing in them is new.";
export const begun = z.object({ id: z.string(), at: z.number(), refused: z.string().optional() });
const started = (note: string, { book, refused }: Awaited<ReturnType<typeof change>>) => ({ id: note, at: book.notes.find((one) => one.id === note)?.at ?? 0, ...(refused === undefined ? {} : { refused }) });

const readInput = z.object({ id, title: z.string().max(400), day, me: z.string().max(400), text: z.string().max(LONGEST.text) });
/** Keep some notes and put them on the list as being read. */
export async function open(ctx: BlockContext, { text: pasted, ...input }: z.infer<typeof readInput>): Promise<z.infer<typeof begun>> {
  const text = clean(pasted);
  if (text.trim() === "") return { id: input.id, at: 0, refused: "Paste some notes first." };
  const { notes, sample } = readBook(ctx);
  if (!sample && notes.length > 0) {
    const earlier = await Promise.all(notes.map((one) => textOf(ctx, one.id)));
    if (oldLines(text, earlier.filter((one) => one !== undefined)).every((old) => old) || earlier.some((one) => one?.trim() === text.trim())) return { id: input.id, at: 0, refused: ADDED_BEFORE };
  }
  // The text first: notes on the list always have one.
  if (!notes.some((one) => one.id === input.id)) await keepText(ctx, input.id, text);
  const done = await change(ctx, { do: "read", ...input });
  if (done.refused !== undefined) await dropTexts(ctx, done.book.notes.some((one) => one.id === input.id) ? [] : [input.id]);
  else if (sample) await dropTexts(ctx, notes.map((one) => one.id));
  return started(input.id, done);
}
const begin = handler({ name: "begin", inputSchema: readInput, outputSchema: begun, resources, execute: (input, ctx) => open(ctx, input) });
const beginAgain = handler({ name: "beginAgain", inputSchema: z.object({ id }), outputSchema: begun, resources, execute: async (input, ctx) => started(input.id, await change(ctx, { do: "again", id: input.id })) });

const asRead = z.object({ words: z.string() });
const lay = handler({
  name: "lay",
  inputSchema: begun,
  outputSchema: asRead,
  resources,
  execute: async (input, ctx) => {
    const book = readBook(ctx);
    const { text, old } = await lines(ctx, input.id);
    return { words: notesInWords(book, book.notes.find((one) => one.id === input.id)!.day, text, old) };
  },
});
const read = generator({
  name: "read-notes",
  inputSchema: asRead,
  outputSchema: readingSchema,
  itemVisibility: { client: false, history: false },
  model: "intent/chat",
  prompt: TASK,
  user: (input: z.infer<typeof asRead>) => input.words,
});
const land = handler({
  name: "land",
  inputSchema: readingSchema,
  outputSchema: z.object({ ok: z.boolean() }),
  parentInputSchema: begun,
  resources,
  execute: async (reading, ctx) => {
    const { id: note, at } = ctx.parent!.input as z.infer<typeof begun>;
    const { text, old } = await lines(ctx, note);
    const { refused } = await change(ctx, (now) => {
      const found = now.notes.find((one) => one.id === note);
      if (found === undefined) throw new Refused("Those notes were deleted.");
      return { do: "found", id: note, at, weighed: weigh(now, found, text, old, reading as Reading) };
    });
    if (refused !== undefined) await change(ctx, { do: "failed", id: note, at });
    return { ok: refused === undefined };
  },
});
const failed = handler({
  name: "failed",
  inputSchema: z.unknown(),
  outputSchema: z.object({ ok: z.boolean() }),
  parentInputSchema: begun,
  resources,
  execute: async (_input, ctx) => {
    const { id: note, at } = ctx.parent!.input as z.infer<typeof begun>;
    await change(ctx, { do: "failed", id: note, at });
    return { ok: false };
  },
});
/** A model reads the notes that were begun, and what it found lands on the list as proposals. */
export const readOne = sequencer({ name: "readOne", inputSchema: begun })
  .step(lay)
  .step(read)
  .step(land)
  .rescue([{ block: failed }]);
const answer = handler({
  name: "answer",
  inputSchema: begun,
  outputSchema: changedSchema,
  resources,
  execute: (input, ctx) => ({ book: readBook(ctx), ...(input.refused === undefined ? {} : { refused: input.refused }) }) as never,
});
const readNotes = sequencer({ name: "read", inputSchema: readInput })
  .step(begin)
  .tapIf((one) => one.refused === undefined, readOne)
  .step(answer);
const readAgain = sequencer({ name: "again", inputSchema: beginAgain.inputSchema })
  .step(beginAgain)
  .tapIf((one) => one.refused === undefined, readOne)
  .step(answer);

// --- What the user does --------------------------------------------------------------------------

const some = z.string().max(400);
const who = some.nullable();
const actSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("forget"), id }),
  z.object({ do: z.literal("add"), who, what: some, due: day.nullable(), day }),
  z.object({ do: z.literal("edit"), id, who: who.optional(), what: some.optional(), due: day.nullable().optional() }),
  z.object({ do: z.literal("confirm"), ids: z.array(id).max(600) }),
  z.object({ do: z.literal("skip"), id }),
  z.object({ do: z.literal("accept"), change: id, as: z.enum(["done", "dropped"]).optional() }),
  z.object({ do: z.literal("dismiss"), change: id }),
  z.object({ do: z.literal("close"), id, as: z.enum(["done", "dropped"]), day }),
  z.object({ do: z.literal("reopen"), id }),
  z.object({ do: z.literal("undo"), of: z.number() }),
  z.object({ do: z.literal("prune") }),
  z.object({ do: z.literal("nudged"), ids: z.array(id).max(600), day }),
  z.object({ do: z.literal("rename"), from: some, to: some }),
  z.object({ do: z.literal("clear") }),
]);
const act = handler({
  name: "act",
  inputSchema: z.object({ act: actSchema }),
  outputSchema: changedSchema,
  resources,
  execute: async (input, ctx) => {
    const before = readBook(ctx).notes.map((one) => one.id);
    const done = await change(ctx, input.act as Act);
    const after = new Set(done.book.notes.map((one) => one.id));
    if (done.refused === undefined) await dropTexts(ctx, before.filter((one) => !after.has(one)));
    return done as never;
  },
});
const loadSample = handler({
  name: "loadSample",
  inputSchema: z.object({ today: day }),
  outputSchema: changedSchema,
  resources,
  execute: async ({ today }, ctx) => {
    const done = await change(ctx, { do: "sample", book: sampleBook(today) });
    if (done.refused === undefined) await Promise.all(Object.entries(sampleTexts(today)).map(([note, text]) => keepText(ctx, note, text)));
    return done as never;
  },
});

const show = defineView({
  scope: "user",
  description: "The promises, what later notes say about them, and the notes they came from, without their text.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: bookSchema, resources, execute: (_input, ctx) => readBook(ctx) as never }),
});
const count = defineView({
  scope: "user",
  description: "How many things from the user's notes wait for a yes. None for the sample.",
  block: handler({
    name: "needsYouCount",
    inputSchema: z.object({}),
    outputSchema: z.number(),
    resources,
    execute: (_input, ctx) => {
      const book = readBook(ctx);
      const { changes, fresh } = waiting(book);
      return book.sample ? 0 : changes.length + fresh.length;
    },
  }),
});
const needsYou = defineView({
  scope: "user",
  description: "The open promises with a date, each from its day on, for My Work. None from the sample.",
  block: handler({
    name: "needsYou",
    inputSchema: z.object({}),
    outputSchema: z.array(z.object({ id: z.string(), title: z.string(), why: z.string(), item: z.string(), from: z.string() })),
    resources,
    execute: (_input, ctx) => dueItems(readBook(ctx)),
  }),
});
const note = defineView({
  scope: "user",
  description: "The full text of one meeting's notes.",
  block: handler({ name: "note", inputSchema: z.object({ id }), outputSchema: z.object({ text: z.string().nullable() }), resources, execute: async (input, ctx) => ({ text: (await textOf(ctx, input.id)) ?? null }) }),
});

const actions = { read: readNotes, again: readAgain, act, loadSample };
export const createFlow = () =>
  defineFlow({
    kind: "follow-ups",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: { show, needsYou, needsYouCount: count, note },
  })({ id: "follow-ups" });
