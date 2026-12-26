/**
 * The watch's flow. `show` and `row` are what the screens read. Teammates runs the `morning` schedule
 * every hour, and it reads the pages whose morning check is due: so a morning the computer slept through
 * is caught up, each user's own time zone counts, and nothing keeps running once the plugin is removed.
 */
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import { mapLimit } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Act, addressOf, freshRival, headlineOf, isChecking, isDue, isNews, LONGEST, type Page, Refused, tellingLines, countWords, unread } from "../ui/rules";
import { readPage, Unreadable } from "./page";
import { changeInWords, fitted, readingModel, TASK } from "./reader";
import { change, changedSchema, dropText, keepReading, leftBehind, readingSchema, readWatch, resources, startText, watchSchema } from "./store";

const id = z.string().min(1).max(80);

// --- Reading what changed ----------------------------------------------------------------------

const one = z.object({ id });
const read = generator({
  name: "read",
  model: () => readingModel(),
  inputSchema: one,
  outputSchema: readingSchema,
  resources,
  prompt: TASK,
  user: (input, ctx) => {
    const watch = readWatch(ctx as never);
    const found = watch.changes.find((entry) => entry.id === input.id);
    if (found === undefined) throw new Error("That change isn't here any more.");
    return changeInWords(watch, found);
  },
});
const noReading = handler({ name: "noReading", inputSchema: z.unknown(), outputSchema: z.null(), execute: () => null });
const keep = handler({
  name: "keep",
  inputSchema: readingSchema.nullable(),
  outputSchema: z.object({ ok: z.boolean() }),
  parentInputSchema: one,
  resources,
  execute: async (said, ctx) => {
    const { id } = ctx.parent!.input;
    const about = readWatch(ctx).changes.find((entry) => entry.id === id);
    const reading = said === null || said.headline.trim() === "" || about === undefined ? null : fitted(said, about);
    const { refused } = await change(ctx, { do: "reading", id, reading });
    return { ok: reading !== null && refused === undefined };
  },
});
/** One change put to the model. When that fails the change still shows, in the page's own words. */
const readOne = sequencer({ name: "readOne", inputSchema: one })
  .step(read.rescue([{ block: noReading }]))
  .step(keep);

// --- Checking the pages ------------------------------------------------------------------------

/** What to have read. `checking`: this run holds the check, and ends it once all is read. */
const found = z.object({ ids: z.array(z.string()), refused: z.string().optional(), checking: z.boolean().optional() });
const lookInput = z.object({ which: z.enum(["all", "due"]) });

async function look(ctx: BlockContext, pages: readonly Page[]): Promise<void> {
  await mapLimit([...pages], 5, async (page) => {
    try {
      const missed = await leftBehind(ctx, page.id);
      if (missed !== undefined) await change(ctx, { do: "outcome", page: page.id, outcome: missed });
      const outcome = await keepReading(ctx, page.id, await readPage(page.url), Date.now());
      if (outcome !== undefined) await change(ctx, { do: "outcome", page: page.id, outcome });
    } catch (error) {
      // One page never fails the others. For a page stopped meanwhile this does nothing.
      const said = error instanceof Unreadable ? error.message : "Something went wrong while reading this page.";
      await change(ctx, { do: "outcome", page: page.id, outcome: { kind: "trouble", trouble: { kind: "failed", said } } });
    }
  });
}
const lookBlock = handler({
  name: "look",
  inputSchema: lookInput,
  outputSchema: found,
  resources,
  execute: async ({ which }, ctx) => {
    const now = Date.now();
    const watch = readWatch(ctx);
    if (which === "due" && watch.paused) return { ids: [] };
    const pages = which === "all" ? watch.pages : watch.pages.filter((page) => isDue(page, now, watch.timeZone));
    if (pages.length === 0) return { ids: isChecking(watch, now) ? [] : unread(watch).map((entry) => entry.id) };
    const { refused } = await change(ctx, { do: "checking", on: true }, now);
    if (refused !== undefined) return { ids: [], refused };
    await look(ctx, pages);
    return { ids: unread(readWatch(ctx)).map((entry) => entry.id), checking: true };
  },
});
const acceptBlock = handler({
  name: "takeIt",
  inputSchema: z.object({ page: id }),
  outputSchema: found,
  resources,
  execute: async ({ page }, ctx) => {
    const outcome = await keepReading(ctx, page, "doubted", Date.now());
    if (outcome === undefined) return { ids: [], refused: "That page has been read again since." };
    await change(ctx, { do: "outcome", page, outcome });
    return { ids: unread(readWatch(ctx)).filter((entry) => entry.page === page).map((entry) => entry.id) };
  },
});
const againBlock = handler({
  name: "putAgain",
  inputSchema: one,
  outputSchema: found,
  resources,
  execute: async (input, ctx) => {
    const { refused } = await change(ctx, { do: "again", id: input.id });
    return refused === undefined ? { ids: [input.id] } : { ids: [], refused };
  },
});
const done = handler({
  name: "done",
  inputSchema: found,
  outputSchema: changedSchema,
  resources,
  execute: async (input, ctx) => {
    if (input.checking === true) await change(ctx, { do: "checking", on: false });
    return { watch: readWatch(ctx), ...(input.refused === undefined ? {} : { refused: input.refused }) } as never;
  },
});
/** Everything `found` names, read by the model side by side. */
const readThem = sequencer({ name: "readThem", inputSchema: found })
  .tap(sequencer({ name: "each", inputSchema: found }).forEach((input) => input.ids.map((entry) => ({ id: entry })), readOne, { maxConcurrency: 4 }))
  .step(done);
const check = sequencer({ name: "check", inputSchema: lookInput }).step(lookBlock).step(readThem);
const accept = sequencer({ name: "accept", inputSchema: acceptBlock.inputSchema }).step(acceptBlock).step(readThem);
const again = sequencer({ name: "again", inputSchema: one }).step(againBlock).step(readThem);

// --- What the user does ------------------------------------------------------------------------

const watchPage = handler({
  name: "watch",
  inputSchema: z.object({ url: z.string().max(2000), rival: z.string().max(200), timeZone: z.string().max(80) }),
  outputSchema: changedSchema,
  resources,
  execute: async (input, ctx) => {
    const refuse = (refused: string) => ({ watch: readWatch(ctx), refused }) as never;
    try {
      const url = addressOf(input.url);
      const rival = input.rival.replace(/\s+/g, " ").trim() || freshRival(url);
      if (rival.length > LONGEST.rival) return refuse(`Keep the name to ${LONGEST.rival} characters.`);
      if (readWatch(ctx).pages.some((page) => page.url === url)) return refuse("You already watch that page.");
      const read = await readPage(url);
      const now = Date.now();
      const page: Page = { id: `p${crypto.randomUUID().slice(0, 8)}`, rival, url, added: now, words: countWords(read.lines), readAt: now, triedAt: now, tries: 0, trouble: null, facts: tellingLines(read.lines, read.heading, read.headings) };
      // The text first: a page on the list always has something to be compared with.
      await startText(ctx, page.id, read, now);
      const changed = await change(ctx, { do: "watch", page, timeZone: input.timeZone }, now);
      if (changed.refused !== undefined) await dropText(ctx, page.id);
      return changed as never;
    } catch (error) {
      if (error instanceof Refused || error instanceof Unreadable) return refuse(error.message);
      throw error;
    }
  },
});
const stop = handler({
  name: "stop",
  inputSchema: z.object({ page: id }),
  outputSchema: changedSchema,
  resources,
  execute: async ({ page }, ctx) => {
    const changed = await change(ctx, { do: "stop", page });
    await dropText(ctx, page);
    return changed as never;
  },
});

/** The acts the screen does as they are. */
const actSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("forget"), rival: z.string().max(200) }),
  z.object({ do: z.literal("settings"), about: z.string().max(2000).optional(), paused: z.boolean().optional(), timeZone: z.string().max(80).optional() }),
  z.object({ do: z.literal("seen"), id }),
  z.object({ do: z.literal("handing"), id, to: z.string().min(1).max(200), name: z.string().min(1).max(200), request: z.string().max(4000) }),
  z.object({ do: z.literal("handed"), id, at: z.number(), flow: z.string().max(200), sessionId: z.string().max(200), requestId: z.string().max(200) }),
  z.object({ do: z.literal("answered"), id, requestId: z.string().max(200), answer: z.string().max(200_000).nullable() }),
  z.object({ do: z.literal("notHanded"), id, at: z.number() }),
]);
const act = handler({ name: "act", inputSchema: z.object({ act: actSchema }), outputSchema: changedSchema, resources, execute: async (input, ctx) => (await change(ctx, input.act as Act)) as never });

const show = defineView({
  scope: "user",
  description: "The watched pages, what changed on them, and what was done about it.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: watchSchema, resources, execute: (_input, ctx) => readWatch(ctx) as never }),
});
const waiting = defineView({
  scope: "user",
  description: "How much waits for the user: changes not seen yet, and pages only the user can confirm.",
  block: handler({
    name: "waiting",
    inputSchema: z.object({}),
    outputSchema: z.number(),
    resources,
    execute: (_input, ctx) => {
      const { pages, changes } = readWatch(ctx);
      return changes.filter((entry) => isNews(entry) && !entry.seen).length + pages.filter((page) => page.trouble !== null && page.trouble.kind !== "failed").length;
    },
  }),
});
const row = defineView({
  scope: "user",
  description: "The newest news in one line, for the sidebar.",
  block: handler({
    name: "row",
    inputSchema: z.object({}),
    outputSchema: z.object({ pages: z.number(), fresh: z.number(), newest: z.string().nullable() }),
    resources,
    execute: (_input, ctx) => {
      const { pages, changes } = readWatch(ctx);
      const news = changes.filter(isNews);
      return { pages: pages.length, fresh: news.filter((entry) => !entry.seen).length, newest: news[0] === undefined ? null : headlineOf(news[0]) };
    },
  }),
});

const actions = { watch: watchPage, stop, check, accept, again, act };
export const createFlow = () =>
  defineFlow({
    kind: "rival-watch",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: { show, row, waiting },
    schedules: { static: { morning: { cron: "0 * * * *", input: { which: "due" }, block: check, description: "Reads the watched pages once a morning, and catches up a morning that was missed." } } },
  })({ id: "rival-watch" });
