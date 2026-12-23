/** The plugin's flow. `shelf` and `report` are what the screens read; `draft` words a week; `act` and `hold` are what the user does. */
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import { type Act, apply, before, begin, MOST, Refused, SECTIONS, unfinished, WEEKS_BACK, weeksBetween } from "../ui/rules";
import { changeReport, changeShelf, factSchema, keptOf, lineSchema, outcomeSchema, readReport, readShelf, reportSchema, resources, shelfSchema, tiedSchema, trimHeld, weekSchema } from "./store";
import { inWords, saidSchema, TASK, writingModel } from "./writer";

const id = z.string().min(1).max(300);
/** The report after a change, so the window that made it needn't wait for its next read. */
const changedSchema = z.object({ report: reportSchema.nullable(), refused: z.string().optional() });

/** What the page found on record for the week. The history is the user's own and only the page can read all of it. */
const weekInput = z.object({ week: weekSchema, from: z.number(), until: z.number(), facts: z.array(factSchema).max(MOST.facts) });

const word = generator({
  name: "word",
  model: () => writingModel(),
  inputSchema: weekInput,
  outputSchema: saidSchema,
  prompt: TASK,
  user: (input) => inWords(input.facts),
});
const unworded = handler({ name: "unworded", inputSchema: z.unknown(), outputSchema: z.null(), execute: () => null });
const start = handler({
  name: "start",
  inputSchema: saidSchema.nullable(),
  outputSchema: changedSchema,
  parentInputSchema: weekInput,
  resources,
  execute: async (said, ctx) => {
    const { week, from, until, facts } = ctx.parent!.input;
    const now = Date.now();
    // Weeks are counted where the user is, which can be a day off from here.
    if (weeksBetween(week, new Date(now).toISOString().slice(0, 10)) > WEEKS_BACK + 1 || from > until || until > now + 60_000) return { report: null, refused: "That week is too long ago to draft." };
    const shelf = readShelf(ctx as never);
    if (shelf.reports.some((one) => one.status === "approved" && one.week > week)) return { report: await readReport(ctx as never, week), refused: "A later week is already approved." } as never;
    if (unfinished(keptOf(shelf), week) !== undefined) return { report: await readReport(ctx as never, week), refused: "Another week’s report is still a draft. Approve or discard that one first." } as never;
    const last = before(keptOf(shelf), week);
    const previous = last === undefined ? null : await readReport(ctx as never, last.week);
    const words = said === null ? null : said.lines.flatMap((one) => (facts[Number(one.id) - 1] === undefined ? [] : [{ ...one, key: facts[Number(one.id) - 1]!.key }]));
    let mine = false;
    const report = await changeReport(ctx as never, week, (old) => {
      // Another window drafted it meanwhile, and may have been edited: that one stays.
      mine = old === null || old.status === "none";
      return mine ? begin({ week, from, until, facts, said: words, last: previous, old }, now) : null;
    });
    if (mine) {
      const taken = new Set(report!.lines.map((line) => line.id));
      await changeShelf(ctx as never, (now) => ({ state: { ...now, held: now.held.map((one) => (taken.has(one.fact.key) ? { ...one, week } : one)) }, result: null }));
    }
    return { report: report ?? (await readReport(ctx as never, week)) } as never;
  },
});
/** One call for the whole week. When it fails, or there is nothing to word, the lines use the record's own titles. */
const draft = sequencer({ name: "draft", inputSchema: weekInput })
  .stepIf((input) => input.facts.length > 0, word.rescue([{ block: unworded }]))
  .map((said: unknown) => (saidSchema.safeParse(said).success ? (said as z.infer<typeof saidSchema>) : null))
  .step(start);

const text = z.string().max(2000);
const actSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("write"), line: id, text }),
  z.object({ do: z.literal("own"), id, section: z.enum(SECTIONS), text }),
  z.object({ do: z.literal("bring"), fact: factSchema }),
  z.object({ do: z.literal("remove"), line: id }),
  z.object({ do: z.literal("restore"), line: lineSchema, at: z.number().int().min(0) }),
  z.object({ do: z.literal("outcome"), past: id, outcome: outcomeSchema }),
  z.object({ do: z.literal("why"), past: id, text }),
  z.object({ do: z.literal("again"), past: id, on: z.boolean() }),
  z.object({ do: z.literal("checked"), line: id }),
  z.object({ do: z.literal("promise"), id, text, task: tiedSchema, first: weekSchema }),
  z.object({ do: z.literal("reword"), promise: id, text }),
  z.object({ do: z.literal("unpromise"), promise: id }),
  z.object({ do: z.literal("approve"), until: z.number(), settled: z.array(z.object({ id, outcome: outcomeSchema, fact: factSchema.nullable() })).max(MOST.promises) }),
  z.object({ do: z.literal("reopen") }),
  z.object({ do: z.literal("discard") }),
]) satisfies z.ZodType<Act>;
const act = handler({
  name: "act",
  inputSchema: z.object({ week: weekSchema, act: actSchema }),
  outputSchema: changedSchema,
  resources,
  execute: async ({ week, act }, ctx) => {
    // The report after this one was built on what this one promised.
    if (act.do === "reopen" && readShelf(ctx).reports.some((one) => one.status !== "none" && one.week > week)) return { report: await readReport(ctx, week), refused: "The next report already follows this one up, so it stays as it was approved." } as never;
    let refused: string | undefined;
    const report = await changeReport(ctx, week, (now) => {
      refused = undefined;
      if (now === null) return null;
      try {
        return apply(now, act, Date.now());
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        refused = error.message;
        return now;
      }
    });
    // A reply is held again once no report has it.
    if (refused === undefined && (act.do === "discard" || act.do === "remove" || act.do === "bring" || act.do === "restore")) {
      const has = new Set(report?.lines.map((line) => line.id));
      await changeShelf(ctx, (now) => ({ state: { ...now, held: now.held.map((one) => (has.has(one.fact.key) ? { ...one, week } : one.week === week ? { ...one, week: null } : one)) }, result: null }));
    }
    return { report, ...(refused === undefined ? {} : { refused }) } as never;
  },
});

/** Keep a reply for the report, or let it go again. It goes straight into this week's draft when there is one with space. */
const hold = handler({
  name: "hold",
  inputSchema: z.object({ week: weekSchema, fact: factSchema.extend({ kind: z.literal("reply") }), on: z.boolean() }),
  outputSchema: z.object({ shelf: shelfSchema }),
  resources,
  execute: async ({ week, fact, on }, ctx) => {
    const key = fact.key;
    let into: string | null = null;
    if (readShelf(ctx).reports.some((one) => one.week === week && one.status === "draft")) {
      const report = await changeReport(ctx, week, (now) => {
        try {
          if (now === null) return null;
          return on ? apply(now, { do: "bring", fact }, Date.now()) : now.lines.some((line) => line.id === key) ? apply(now, { do: "remove", line: key }, Date.now()) : now;
        } catch (error) {
          // Full, or approved a moment ago: it waits among what was left out.
          if (error instanceof Refused) return now;
          throw error;
        }
      });
      into = report?.lines.some((line) => line.id === key) === true ? week : null;
    }
    const shelf = await changeShelf(ctx, (now) => {
      const rest = now.held.filter((one) => one.fact.key !== key);
      const state = { ...now, held: on ? trimHeld([...rest, { fact, week: into }]) : rest };
      return { state, result: state };
    });
    return { shelf };
  },
});

const shelf = defineView({
  scope: "user",
  description: "Which weeks have a report, and the replies kept for the next one.",
  block: handler({ name: "shelf", inputSchema: z.object({}), outputSchema: shelfSchema, resources, execute: (_input, ctx) => readShelf(ctx) }),
});
const report = defineView({
  scope: "user",
  description: "The report of one week, or null.",
  block: handler({ name: "report", inputSchema: z.object({ week: weekSchema }), outputSchema: reportSchema.nullable(), resources, execute: async ({ week }, ctx) => (await readReport(ctx, week)) as never }),
});

const actions = { draft, act, hold };
export const createFlow = () =>
  defineFlow({
    kind: "weekly-report",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: { shelf, report },
  })({ id: "weekly-report" });
