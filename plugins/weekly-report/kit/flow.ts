/**
 * The report's flow. `shelf` and `report` are what the page reads. `make` reads GitHub and writes a week up.
 * Workstation runs the `ready` schedule every hour, and it makes last week's report once that is missing: so a
 * Monday the computer slept through is caught up, and nothing keeps running once the plugin is removed.
 */
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { dueWeek, isMaking, kept, repositoryIn, type Shelf, shift, weekOf, WEEKS_BACK } from "../ui/rules";
import { share } from "./artifact";
import { gather, repositoryNamed, repositoryOf, Unread } from "./github";
import { changeShelf, keepReport, readReport, readShelf, reportSchema, resources, shelfSchema, weekSchema } from "./store";
import { inWords, saidSchema, TASK } from "./writer";

const doneSchema = z.object({ refused: z.string().optional() });
/** `kept`: the report this run made. */
const keptSchema = doneSchema.extend({ kept: z.object({ repository: z.string(), week: weekSchema }).optional() });
/** `week: null`: the one that is due, if any. */
const makeInput = z.object({ week: weekSchema.nullable() });
/** `began` marks whose turn it is. */
const gatheredSchema = z.object({
  began: z.number(),
  report: reportSchema.nullable(),
  given: z.array(z.object({ n: z.number(), title: z.string(), body: z.string() })),
  refused: z.string().optional(),
});

/** Whether the run that `began` then still has the turn. One that took too long leaves nothing behind. */
const hasTurn = (now: Shelf, began: number) => now.making?.at === began;
const end = (ctx: BlockContext, began: number, more: (now: Shelf) => Partial<Shelf>) =>
  changeShelf(ctx, (now) => ({ state: hasTurn(now, began) ? { ...now, making: null, ...more(now) } : now, result: null }));

const read = handler({
  name: "read",
  inputSchema: makeInput,
  outputSchema: gatheredSchema,
  resources,
  execute: async (input, ctx) => {
    const began = Date.now();
    const nothing = (refused?: string) => ({ began, report: null, given: [], ...(refused === undefined ? {} : { refused }) });
    const current = weekOf(began);
    const turn = await changeShelf(ctx, (now): { state: Shelf; result: { repository: string; week: string } | string | undefined } => {
      const week = input.week ?? dueWeek(now, began);
      if (now.repository === null || week === undefined) return { state: now, result: input.week === null ? undefined : "Choose a repository first." };
      if (week !== weekOf(Date.parse(`${week}T12:00`)) || week > current || week < shift(current, -WEEKS_BACK)) return { state: now, result: "There is no report for that week." };
      if (isMaking(now, began)) return { state: now, result: input.week === null ? undefined : "A report is being written already. Try again when it is done." };
      return { state: { ...now, making: { week, at: began }, trouble: null }, result: { repository: now.repository, week } };
    });
    if (turn === undefined || typeof turn === "string") return nothing(turn);
    try {
      return { began, ...(await gather(turn.repository, turn.week, began)) } as never;
    } catch (error) {
      const said = error instanceof Unread ? error.message : "Something went wrong while reading GitHub. Try again.";
      await end(ctx, began, () => ({ trouble: { week: turn.week, said, at: began } }));
      return nothing(said);
    }
  },
});

const write = generator({
  name: "write",
  model: "intent/chat",
  inputSchema: gatheredSchema,
  outputSchema: saidSchema,
  prompt: TASK,
  user: (input) => inWords(input.given),
});
const unwritten = handler({ name: "unwritten", inputSchema: z.unknown(), outputSchema: z.null(), execute: () => null });
const keep = handler({
  name: "keep",
  inputSchema: saidSchema.nullable(),
  outputSchema: keptSchema,
  parentInputSchema: gatheredSchema,
  resources,
  execute: async (said, ctx) => {
    const { began, report, given, refused } = ctx.parent!.input;
    if (report === null) return refused === undefined ? {} : { refused };
    // Take the turn again before anything is kept. It has to be a write: what a run reads can be as old as the run.
    const now = Date.now();
    const mine = await changeShelf(ctx as never, (shelf) => (hasTurn(shelf, began) ? { state: { ...shelf, making: { week: report.week, at: now } }, result: true } : { state: shelf, result: false }));
    if (!mine) return {};
    const lines = said === null ? [] : kept(said, given.map((pull) => ({ n: pull.n, text: `${pull.title}\n${pull.body}` })));
    await keepReport(ctx as never, { ...report, lines, wording: given.length === 0 ? "none" : lines.length === 0 ? "titles" : "model" });
    const { repository, week, at, total } = report;
    await end(ctx as never, now, (shelf) => ({
      // The name as GitHub writes it, should it have been renamed.
      made: [...shelf.made.filter((one) => one.week !== week || one.repository !== repository), { repository, week, at, total }].sort((a, b) => a.at - b.at).slice(-200),
    }));
    return { kept: { repository, week } };
  },
});
/** One call for the whole week. When it fails, the report is the titles. */
const writeUp = sequencer({ name: "writeUp", inputSchema: gatheredSchema })
  .stepIf((input) => input.given.length > 0, write.rescue([{ block: unwritten }]))
  .map((said: unknown) => saidSchema.safeParse(said).data ?? null)
  .step(keep);
/** The report is done and shown before Artifacts gets it, so without that plugin nothing is missing. */
const make = sequencer({ name: "make", inputSchema: makeInput })
  .step(read)
  .step(writeUp)
  .tapIf((done) => done.kept !== undefined, (done) => done.kept!, share.rescue([{ block: unwritten }]) as never)
  .map(({ refused }: z.infer<typeof keptSchema>) => (refused === undefined ? {} : { refused }));

const find = handler({
  name: "find",
  description: "Which GitHub repository the folder Workstation works in came from.",
  inputSchema: z.object({ folder: z.string().max(4_000) }),
  outputSchema: z.object({ repository: z.string().nullable() }),
  execute: async ({ folder }) => ({ repository: (await repositoryOf(folder)) ?? null }),
});
const choose = handler({
  name: "choose",
  inputSchema: z.object({ repository: z.string().max(300) }),
  outputSchema: doneSchema,
  resources,
  execute: async (input, ctx) => {
    const typed = repositoryIn(input.repository);
    if (typed === undefined) return { refused: "Write it as owner/name, or paste its GitHub address." };
    try {
      const { name } = await repositoryNamed(typed);
      await changeShelf(ctx, (now) => ({ state: { ...now, repository: name, trouble: null }, result: null }));
      return {};
    } catch (error) {
      if (error instanceof Unread) return { refused: error.message };
      throw error;
    }
  },
});

const shelf = defineView({
  scope: "user",
  description: "The repository, which weeks have a report, and what is being made.",
  block: handler({ name: "shelf", inputSchema: z.object({}), outputSchema: shelfSchema, resources, execute: (_input, ctx) => readShelf(ctx) as never }),
});
const report = defineView({
  scope: "user",
  description: "The report of one week, or null.",
  block: handler({
    name: "report",
    inputSchema: z.object({ repository: z.string().max(200), week: weekSchema }),
    outputSchema: reportSchema.nullable(),
    resources,
    execute: async ({ repository, week }, ctx) => (await readReport(ctx, repository, week)) as never,
  }),
});

const actions = { make, find, choose, share };
export const createFlow = () =>
  defineFlow({
    kind: "weekly-report",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: { shelf, report },
    schedules: { static: { ready: { cron: "10 * * * *", input: { week: null }, block: make, description: "Makes last week's report once the week is over, and catches up one that was missed." } } },
  })({ id: "weekly-report" });
