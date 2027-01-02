/** The flow behind the screens: what they read, the ways they change it, filing and mapping on a schedule, and the tools other programs get. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { around, type Capture, findCaptures, findNotes, headOf, HOW_OFTEN, isDrawing, isFiling, isOwn, isYours, looksLeft, lookedMore, LONGEST, MOST, type Note, oneLine, pairOf, Refused, revised, sameTitle, tagsOf } from "../ui/rules";
import { sample } from "../ui/sample";
import { file, fileInput } from "./filing";
import { draw, drawInput, joinNotes, release } from "./map";
import { conversationSchema, outside } from "./outside";
import { captureOf, captureSchema, capturesOf, changeCapture, changeChart, changeDesk, chartSchema, changeNote, clearSamples, deskSchema, dropCapture, dropHeard, dropNote, headSchema, heardOf, id, inWords, keep, keyOf, kindSchema, mateSchema, noteOf, noteSchema, notesOf, putCapture, putNote, readChart, readDesk, readOverview, resources, settle, typeSchema } from "./store";

const refusable = z.object({ refused: z.string().optional(), id: z.string().optional() });
type Outcome = z.infer<typeof refusable>;
/** Its captures shown at most, newest first. The rest are counted. */
const SHOWN = { waiting: 200, aside: 100 } as const;

const keepInput = z.object({ id, text: z.string().max(LONGEST.text), kind: kindSchema.optional(), by: z.enum(["you", "reply"]), name: z.string().max(400).default("You"), situation: z.string().max(LONGEST.situation).optional() });
const keepOne = handler({
  name: "keep",
  inputSchema: keepInput,
  outputSchema: refusable,
  resources,
  execute: (input, ctx) => inWords<Outcome>(async () => ({ id: (await keep(ctx, input)).capture.id })),
});

const noteInput = { title: z.string().max(400), type: typeSchema, about: z.string().max(2_000), tags: z.array(z.string().max(200)).max(50), body: z.string().max(LONGEST.body) };
const editInput = z.discriminatedUnion("do", [
  z.object({ do: z.literal("removeCapture"), id }),
  z.object({ do: z.literal("setAside"), id }),
  z.object({ do: z.literal("putBack"), id }),
  z.object({ do: z.literal("newNote"), id, ...noteInput }),
  z.object({ do: z.literal("saveNote"), id, version: z.number(), ...noteInput }),
  z.object({ do: z.literal("restoreNote"), id, version: z.number() }),
  z.object({ do: z.literal("mergeNote"), id, into: id }),
  z.object({ do: z.literal("confirmNote"), id }),
  z.object({ do: z.literal("keepApart"), id, other: id }),
  z.object({ do: z.literal("removeNote"), id }),
  z.object({ do: z.literal("handWork"), id, who: id, session: id, taskId: id.optional() }),
  z.object({ do: z.literal("setWork"), id, state: z.enum(["open", "done"]) }),
  z.object({ do: z.literal("removeWork"), id }),
  z.object({ do: z.literal("fileBy"), auto: z.enum(HOW_OFTEN) }),
  z.object({ do: z.literal("listen"), on: z.boolean() }),
  z.object({ do: z.literal("tell"), on: z.boolean() }),
  z.object({ do: z.literal("talk"), session: id, gone: id.nullable() }),
  z.object({ do: z.literal("knowTeam"), team: z.array(mateSchema).max(200) }),
]);
type Edit = z.infer<typeof editInput>;

/** Refuses a title another note than `own` has. No two notes go by one, because filing and links find them by it. */
async function named(ctx: BlockContext, own: string, title: string) {
  if ((await notesOf(ctx)).some((one) => one.id !== own && !one.sample && sameTitle(one.title, title))) throw new Refused(`There is a note called “${title}” already.`);
}
/** What a note says, tidied, or a refusal. */
async function worded(ctx: BlockContext, own: string, given: { title: string; about: string; tags: string[]; body: string; type: Note["type"] }) {
  const title = oneLine(given.title, LONGEST.title);
  if (title === "") throw new Refused("Give the note a title.");
  await named(ctx, own, title);
  return { title, type: given.type, about: oneLine(given.about, LONGEST.about), tags: tagsOf(given.tags), body: given.body.trim() };
}
async function edit(ctx: BlockContext, input: Edit): Promise<Outcome> {
  const now = Date.now();
  const work = (next: (one: ReturnType<typeof readDesk>["work"][number]) => ReturnType<typeof readDesk>["work"][number] | null) =>
    changeDesk(ctx, (desk) => ({ state: { ...desk, work: desk.work.flatMap((one) => (one.id === (input as { id: string }).id ? (next(one) ?? []) : one)) }, result: {} }));
  switch (input.do) {
    case "removeCapture":
      await dropCapture(ctx, input.id);
      return {};
    case "setAside":
      await changeCapture(ctx, input.id, (one) => ({ ...one, state: "aside", why: "You set it aside." }));
      return {};
    case "putBack": {
      const capture = await captureOf(ctx, input.id);
      if (capture === undefined) throw new Refused("That capture isn’t here any more.");
      for (const note of capture.notes) if ((await noteOf(ctx, note)) !== undefined) await changeNote(ctx, note, (one) => ({ ...one, sources: one.sources.filter((source) => source !== input.id) }));
      await changeCapture(ctx, input.id, (one) => ({ ...one, state: "waiting", notes: [], why: "", ...(isOwn(one) ? {} : { turn: undefined }) }));
      return {};
    }
    case "newNote": {
      const says = await worded(ctx, input.id, input);
      if ((await notesOf(ctx)).length >= MOST.notes) throw new Refused(`The hub holds ${MOST.notes.toLocaleString("en")} notes. Delete some first.`);
      if ((await noteOf(ctx, input.id)) === undefined) await putNote(ctx, { id: input.id, ...says, links: [], sources: [], made: now, changed: now, by: "you", version: 1, past: [], confirmed: false, sample: false });
      await clearSamples(ctx);
      return { id: input.id };
    }
    case "saveNote": {
      const says = await worded(ctx, input.id, input);
      await changeNote(ctx, input.id, (one) => {
        if (one.version !== input.version) throw new Refused("The Librarian changed this note while you were writing. Copy your text, then open the note again.");
        return revised(one, says, "you", now);
      });
      return {};
    }
    case "restoreNote": {
      const before = (await noteOf(ctx, input.id))?.past.find((each) => each.version === input.version);
      if (before !== undefined) await named(ctx, input.id, before.title);
      await changeNote(ctx, input.id, (one) => {
        const past = one.past.find((each) => each.version === input.version);
        if (past === undefined) throw new Refused("That version isn’t kept any more.");
        return revised(one, { title: past.title, body: past.body }, "you", now);
      });
      return {};
    }
    case "mergeNote": {
      await joinNotes(ctx, input.id, input.into, "you");
      return { id: input.into };
    }
    case "confirmNote":
      await changeNote(ctx, input.id, (one) => ({ ...one, confirmed: true }));
      // Its topic was named with the team's words in sight, so it is placed again among the user's.
      await changeChart(ctx, (chart) => ({ ...chart, placed: Object.fromEntries(Object.entries(chart.placed).filter(([key]) => key !== input.id)) }));
      return {};
    case "keepApart": {
      const pair = pairOf(input.id, input.other);
      await changeChart(ctx, (chart) => ({ ...chart, apart: [...new Set([...chart.apart, pair])].slice(-500), twins: chart.twins.filter((one) => pairOf(one.a, one.b) !== pair) }));
      return {};
    }
    case "removeNote": {
      const note = await noteOf(ctx, input.id);
      if (note !== undefined) {
        await release(ctx, note);
        await dropNote(ctx, note.id);
      }
      return {};
    }
    case "handWork":
      if (input.taskId === undefined && !readDesk(ctx).work.some((one) => one.id === input.id && one.state !== "handed")) throw new Refused("That is handed over already, or isn’t here any more.");
      // First where its task will be, then, once it is filed, which it is. It can have ended by then.
      return work((one) => {
        if (input.taskId === undefined) return { ...one, who: input.who, session: input.session, task: null, state: "handed" };
        return one.session !== input.session || one.state === "open" ? one : { ...one, task: { sessionId: input.session, taskId: input.taskId } };
      });
    case "setWork":
      return work((one) => ({ ...one, state: input.state, task: input.state === "open" ? null : one.task }));
    case "removeWork":
      return work(() => null);
    case "fileBy":
      // The first filing by schedule comes with its next look, not a day later.
      return changeDesk(ctx, (desk) => ({ state: { ...desk, auto: input.auto, ran: desk.auto === "off" ? 0 : desk.ran }, result: {} }));
    case "listen":
      // What was heard and not looked at goes too: off means that nothing is kept of it.
      if (!input.on) for (const one of await heardOf(ctx)) await dropHeard(ctx, one.id);
      return changeDesk(ctx, (desk) => ({ state: { ...desk, listen: input.on }, result: {} }));
    case "tell":
      return changeDesk(ctx, (desk) => ({ state: { ...desk, tell: input.on }, result: {} }));
    case "talk":
      // The first page to open it wins, so that two of them end up in one conversation.
      return changeDesk(ctx, (desk) => {
        const chat = desk.chat === input.gone ? input.session : desk.chat!;
        return { state: { ...desk, chat }, result: { id: chat } };
      });
    case "knowTeam":
      return changeDesk(ctx, (desk) => ({ state: { ...desk, team: input.team }, result: {} }));
  }
}
/** Changes that leave the notes, the map and what the team is told as they are. */
const UNSEEN: readonly string[] = ["handWork", "setWork", "removeWork", "fileBy", "listen", "talk", "knowTeam"];
const editHub = handler({
  name: "edit",
  inputSchema: editInput,
  outputSchema: refusable,
  resources,
  execute: (input, ctx) =>
    inWords(async () => {
      const done = await edit(ctx, input as Edit);
      if (!UNSEEN.includes(input.do)) await settle(ctx);
      return done;
    }),
});

const day = z.number().int().positive();
const importInput = z.object({
  notes: z.array(z.object({ ...noteInput, changed: day.optional() })).max(500),
  captures: z.array(z.object({ id, text: z.string().max(LONGEST.text), kind: kindSchema, situation: z.string().max(LONGEST.situation), at: day })).max(1_000),
});
const importAll = handler({
  name: "import",
  inputSchema: importInput,
  outputSchema: z.object({ notes: z.number(), captures: z.number(), skipped: z.number() }),
  resources,
  execute: async (input, ctx) => {
    await clearSamples(ctx);
    const have = await notesOf(ctx);
    const titles = have.map((one) => one.title);
    const captures = await capturesOf(ctx);
    let notes = 0;
    let kept = 0;
    for (const one of input.notes) {
      const title = oneLine(one.title, LONGEST.title);
      // A note of that name stays as it is: a file is never worth more than what is here.
      if (title === "" || titles.some((known) => sameTitle(known, title)) || titles.length >= MOST.notes) continue;
      const at = one.changed ?? Date.now();
      await putNote(ctx, { id: `n-${crypto.randomUUID()}`, title, type: one.type, about: oneLine(one.about, LONGEST.about), tags: tagsOf(one.tags), body: one.body.trim(), links: [], sources: [], made: at, changed: at, by: "you", version: 1, past: [], confirmed: false, sample: false });
      titles.push(title);
      notes += 1;
    }
    for (const one of input.captures) {
      const key = keyOf("i", one.id);
      if (captures.some((known) => known.id === key || known.text === one.text) || captures.length + kept >= MOST.captures) continue;
      await putCapture(ctx, { id: key, kind: one.kind, text: one.text, situation: one.situation, conversation: "", topic: "", by: "outside", name: "Imported", at: one.at, occurred: null, state: "waiting", notes: [], why: "", sample: false });
      kept += 1;
    }
    await settle(ctx);
    return { notes, captures: kept, skipped: input.notes.length + input.captures.length - notes - kept };
  },
});

const loadSample = handler({
  name: "loadSample",
  inputSchema: z.object({}),
  outputSchema: refusable,
  resources,
  execute: async (_input, ctx) => {
    const [captures, notes] = await Promise.all([capturesOf(ctx), notesOf(ctx)]);
    // Never over what is real.
    if (captures.length + notes.length > 0) return { refused: "There is something in the hub already." };
    const its = sample(Date.now());
    await Promise.all([...its.captures.map((one) => putCapture(ctx, one)), ...its.notes.map((one) => putNote(ctx, one))]);
    await changeDesk(ctx, (desk) => ({ state: { ...desk, work: [...its.work], last: its.last }, result: null }));
    await changeChart(ctx, (now) => ({ ...now, topics: [...its.chart.topics], links: [...its.chart.links] }));
    return {};
  },
});
const clearSample = handler({ name: "clearSample", inputSchema: z.object({}), outputSchema: refusable, resources, execute: async (_input, ctx) => (await clearSamples(ctx), {}) });

// --- What the screens read ---------------------------------------------------------------------

const nothing = z.object({});
const view = <I extends z.ZodTypeAny, O extends z.ZodTypeAny>(name: string, description: string, inputSchema: I, outputSchema: O, answer: (input: z.infer<I>, ctx: BlockContext) => unknown) =>
  defineView({ scope: "user", description, block: handler({ name, inputSchema, outputSchema, resources, execute: (input, ctx) => answer(input as z.infer<I>, ctx) as never }) });
const newest = <T extends Capture>(all: readonly T[]) => [...all].sort((a, b) => b.at - a.at);
const openWork = (ctx: BlockContext) => readDesk(ctx).work.filter((one) => !one.sample && (one.state === "open" || one.state === "failed"));

const views = {
  show: view(
    "show",
    "The inbox, every note in short, and what is to be done.",
    nothing,
    z.object({ overview: z.string(), left: z.number(), heard: z.number(), unheard: z.boolean(), drawing: z.boolean(), twins: z.number(), desk: deskSchema.omit({ team: true }), team: z.array(mateSchema), filing: z.boolean(), waiting: z.array(captureSchema), waits: z.number(), aside: z.array(captureSchema), notes: z.array(headSchema), sample: z.boolean() }),
    async (_input, ctx) => {
      const [captures, notes, heard] = await Promise.all([capturesOf(ctx), notesOf(ctx), heardOf(ctx)]);
      const { team, ...desk } = readDesk(ctx);
      const chart = readChart(ctx);
      const now = Date.now();
      const waiting = newest(captures.filter((one) => one.state === "waiting"));
      return {
        desk: { ...desk, looked: lookedMore(desk.looked, now, 0, 0) },
        overview: readOverview(ctx),
        left: looksLeft(desk, now),
        heard: heard.length,
        // One that is being looked at right now was taken just before.
        unheard: heard.some((one) => one.tries > 1 || (one.tries > 0 && now - one.taken > 2 * 60_000)),
        drawing: isDrawing(chart, now),
        twins: chart.twins.length,
        team,
        filing: isFiling(readDesk(ctx), now),
        waiting: waiting.slice(0, SHOWN.waiting),
        waits: waiting.length,
        aside: newest(captures.filter((one) => one.state === "aside")).slice(0, SHOWN.aside),
        notes: notes.map((one) => headOf(one, isYours(one))).sort((a, b) => b.changed - a.changed),
        sample: captures.some((one) => one.sample) || notes.some((one) => one.sample),
      };
    },
  ),
  note: view("note", "One note with the captures it was made from, or null.", z.object({ id }), z.object({ note: noteSchema.nullable(), sources: z.array(captureSchema), related: z.array(z.object({ id, why: z.string() })) }), async (input, ctx) => {
    const note = await noteOf(ctx, input.id);
    const sources = await Promise.all((note?.sources ?? []).map((source) => captureOf(ctx, source)));
    return { note: note ?? null, related: note === undefined ? [] : around(note.id, await notesOf(ctx), readChart(ctx).links), sources: newest(sources.filter((one): one is Capture => one !== undefined)) };
  }),
  find: view("find", "The notes and captures that hold some words, best first.", z.object({ words: z.string().max(400) }), z.object({ notes: z.array(z.string()), captures: z.array(captureSchema) }), async ({ words }, ctx) => {
    const [captures, notes] = await Promise.all([capturesOf(ctx), notesOf(ctx)]);
    return { notes: findNotes(notes, words).slice(0, 50).map((one) => one.id), captures: findCaptures(captures, words).slice(0, 20) };
  }),
  map: view("map", "How the notes hang together: topics, links with why, and notes that look like one.", nothing, chartSchema.omit({ placed: true, apart: true, drawing: true }), (_input, ctx) => {
    const { at, topics, links, twins, trouble } = readChart(ctx);
    return { at, topics, links, twins, trouble };
  }),
  kept: view("kept", "Which replies are in the hub, for the button on each.", nothing, z.object({ replies: z.record(z.string(), z.array(z.string())) }), async (_input, ctx) => ({
    replies: Object.fromEntries((await capturesOf(ctx)).filter((one) => one.by === "reply").map((one) => [one.id, [...one.notes]])),
  })),
  everything: view("everything", "Every note whole, for a file.", nothing, z.object({ notes: z.array(noteSchema.omit({ past: true, confirmed: true })) }), async (_input, ctx) => ({ notes: (await notesOf(ctx)).filter((one) => !one.sample).map(({ past: _past, confirmed: _confirmed, ...one }) => one) })),
  needsYou: view("needsYou", "What filing found to do and nobody has yet, for My Work.", nothing, z.array(z.object({ id: z.string(), title: z.string(), why: z.string(), item: z.string() })), (_input, ctx) =>
    openWork(ctx).map((one) => ({ id: `${one.id}-${one.state}`, title: one.title, why: one.state === "failed" ? "The teammate you gave it to couldn’t finish it." : "Found in what you kept. Hand it over, or mark it done.", item: "work" })),
  ),
  needsYouCount: view("needsYouCount", "How much of that there is.", nothing, z.number(), (_input, ctx) => openWork(ctx).length),
};

/** The screens' own, which no other program sees. */
const own = (block: { inputSchema: z.ZodTypeAny }) => ({ inputSchema: block.inputSchema, block, mcp: { enabled: false } });
export const createFlow = () =>
  defineFlow({
    kind: "knowledge-hub",
    mcp: { enabled: true },
    session: { stateSchema: conversationSchema },
    actions: { ...outside, keep: own(keepOne), file: { ...own(file as never), inputSchema: fileInput, block: file }, map: { ...own(draw as never), inputSchema: drawInput, block: draw }, edit: own(editHub), import: own(importAll), loadSample: own(loadSample), clearSample: own(clearSample) } as never,
    views,
    schedules: {
      static: {
        file: { cron: "20 * * * *", input: { by: "schedule" }, block: file, description: "Looks at what was heard, and files the inbox as often as the user chose." },
        map: { cron: "50 * * * *", input: { by: "schedule" }, block: draw, description: "Places new and changed notes on the map, once a day at most." },
      },
    },
  })({ id: "knowledge-hub" });
