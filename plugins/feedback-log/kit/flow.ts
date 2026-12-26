/** The flow behind the screens: what they read, and the few ways they change it. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { added, customerPage, type Edit, EMPTY, everything, LONGEST, MOST, shown, sourcePage, themePage } from "../ui/rules";
import { letters, releasePage } from "../ui/release-rules";
import { sample } from "../ui/sample";
import { readInput, readSource } from "./reader";
import { checkInput, checkRelease, draftInput, draftReplies } from "./releases";
import { change, day, edit, entriesOf, entrySchema, id, inWords, linkSchema, readLog, requestState, resources, textsOf, themeSchema } from "./store";

const ids = z.array(id).min(1).max(MOST.requests);
const words = z.string().max(400);
const editInput = z.discriminatedUnion("do", [
  z.object({ do: z.literal("accept"), requests: ids }),
  z.object({ do: z.literal("skip"), requests: ids }),
  z.object({ do: z.literal("move"), requests: ids, theme: id, title: words.optional() }),
  z.object({ do: z.literal("editTheme"), id, title: words, about: words }),
  z.object({ do: z.literal("removeTheme"), id }),
  z.object({ do: z.literal("mergeTheme"), id, into: id }),
  z.object({ do: z.literal("splitTheme"), id }),
  z.object({ do: z.literal("link"), id, link: linkSchema }),
  z.object({ do: z.literal("ship"), id, on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable() }),
  z.object({ do: z.literal("release"), id, themes: z.array(id).min(1).max(MOST.themes), on: day, out: z.boolean() }),
  z.object({ do: z.literal("removeRelease"), id }),
  z.object({ do: z.literal("tell"), themes: z.array(id).min(1).max(MOST.themes), customer: id, told: z.boolean() }),
  z.object({ do: z.literal("reply"), customer: id, text: z.string().max(LONGEST.reply) }),
  z.object({ do: z.literal("renameCustomer"), id, name: words, before: z.object({ was: z.array(words), company: z.boolean() }).optional() }),
  z.object({ do: z.literal("mergeCustomer"), id, into: id }),
  z.object({ do: z.literal("splitCustomer"), id }),
  z.object({ do: z.literal("keepApart"), id, from: id }),
  z.object({ do: z.literal("said"), request: id, customer: words }),
  z.object({ do: z.literal("removeSource"), id }),
  z.object({
    do: z.literal("restore"),
    requests: z.array(z.object({ id, theme: id.nullable(), state: requestState, left: z.object({ theme: id.nullable(), state: requestState }) })).max(MOST.requests),
    themes: z.array(themeSchema).max(MOST.themes),
    made: z.object({ id, title: words }).optional(),
  }),
]);
const outcome = z.object({ refused: z.string().optional(), undo: z.unknown().optional() });

const editLog = handler({
  name: "edit",
  inputSchema: editInput,
  outputSchema: outcome,
  resources,
  execute: async (input, ctx) => {
    const done = await edit(ctx, input as Edit);
    if (input.do === "removeSource" && done.refused === undefined) await textsOf(ctx).delete(input.id);
    return done;
  },
});
const addInput = z.object({ id, title: z.string().max(400), kind: z.enum(["paste", "csv", "reply"]), entries: z.array(entrySchema.extend({ text: z.string().max(MOST.text), customer: words, person: words, email: words })).max(20_000) });
const add = handler({
  name: "add",
  inputSchema: addInput,
  outputSchema: z.object({ refused: z.string().optional() }),
  resources,
  execute: async ({ entries, ...source }, ctx) =>
    inWords(async () => {
      const kept = await change(ctx, (now) => {
        const done = added(now, source, entries, Date.now());
        return { log: done.log, result: done.entries };
      });
      await textsOf(ctx).create(source.id, { entries: kept }, { replace: true });
      return {};
    }),
});
const loadSample = handler({
  name: "loadSample",
  inputSchema: z.object({}),
  outputSchema: z.object({ refused: z.string().optional() }),
  resources,
  execute: async (_input, ctx) => {
    const { log, texts } = sample(Date.now());
    // Never over real feedback.
    const loaded = await change(ctx, (now) => (now.sources.length > 0 || now.themes.length > 0 || now.releases.length > 0 ? { log: now, result: false } : { log: { ...log, version: now.version }, result: true }));
    if (!loaded) return { refused: "There is feedback here already." };
    for (const [source, entries] of Object.entries(texts)) await textsOf(ctx).create(source, { entries }, { replace: true });
    return {};
  },
});
const clearSample = handler({
  name: "clearSample",
  inputSchema: z.object({}),
  outputSchema: z.object({ refused: z.string().optional() }),
  resources,
  execute: async (_input, ctx) => {
    const gone = await change(ctx, (now) => (now.sample ? { log: { ...EMPTY, version: now.version }, result: now.sources.map((one) => one.id) } : { log: now, result: [] }));
    for (const source of gone) await textsOf(ctx).delete(source);
    return {};
  },
});

/** The shapes are the rules' own types, which the screens share, so the views don't spell them out again. */
const onePage = z.object({ page: z.unknown() });
const view = <I extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: z.ZodTypeAny, answer: (input: z.infer<I>, ctx: BlockContext) => unknown) =>
  defineView({ scope: "user", description, block: handler({ name, inputSchema, outputSchema, resources, execute: (input, ctx) => answer(input as z.infer<I>, ctx) as never }) });

export const createFlow = () =>
  defineFlow({
    kind: "feedback-log",
    actions: {
      add: { inputSchema: addInput, block: add },
      read: { inputSchema: readInput, block: readSource },
      check: { inputSchema: checkInput, block: checkRelease },
      draft: { inputSchema: draftInput, block: draftReplies },
      edit: { inputSchema: editInput, block: editLog },
      loadSample: { inputSchema: z.object({}), block: loadSample },
      clearSample: { inputSchema: z.object({}), block: clearSample },
    },
    views: {
      show: view("show", "Themes with their counts, what waits for review, customers and sources.", z.object({}), z.record(z.string(), z.unknown()), (_input, ctx) => shown(readLog(ctx), Date.now())),
      waiting: view("waiting", "How many requests wait for the user.", z.object({}), z.number(), (_input, ctx) => shown(readLog(ctx), Date.now()).review.count),
      theme: view("theme", "One theme with its quotes.", z.object({ id }), onePage, (input, ctx) => ({ page: themePage(readLog(ctx), input.id, Date.now()) })),
      customer: view("customer", "One customer with what they asked for.", z.object({ id }), onePage, (input, ctx) => ({ page: customerPage(readLog(ctx), input.id) })),
      source: view("source", "One source's text, with its requests.", z.object({ id }), onePage, async (input, ctx) => ({ page: sourcePage(readLog(ctx), input.id, await entriesOf(ctx, input.id), Date.now()) })),
      release: view("release", "One release: what it answers, what it only mentions, and what it leaves out.", z.object({ id }), onePage, (input, ctx) => ({ page: releasePage(readLog(ctx), input.id) })),
      letters: view("letters", "Customers to tell that something shipped, with a reply for each.", z.object({}), onePage, (_input, ctx) => {
        const log = readLog(ctx);
        return { page: { letters: letters(log), version: log.version } };
      }),
      everything: view("everything", "Every accepted request, for a file.", z.object({}), z.object({ requests: z.array(z.unknown()) }), (_input, ctx) => ({ requests: everything(readLog(ctx)) })),
    },
  })({ id: "feedback-log" });
