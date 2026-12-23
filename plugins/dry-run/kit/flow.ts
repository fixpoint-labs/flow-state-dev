/** The plan's flow: `show` is what the screens read. Starting a plan, running it fixed and trying again each run models. */
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import { type Edit, HOW, LONGEST, open, type Plan, PROPS, type Ruling, settle } from "../ui/rules";
import { allowed } from "./models";
import { playing, playingRules, READING, reading, RULING, ruling } from "./players";
import { change, planSchema, readPlan, resources } from "./store";

/** The plan after a change, so the window that made it needn't wait for its next read. */
const changed = z.object({ plan: planSchema, refused: z.string().optional() });
/** What a change starts: the run it belongs to, and the steps to play. */
const cue = z.object({ run: z.string(), refused: z.string().optional(), steps: z.array(z.string()) });
type Cue = z.infer<typeof cue>;

const same = <T extends z.ZodTypeAny>(name: string, schema: T) => handler({ name, inputSchema: schema, outputSchema: schema, execute: (input) => input as never });
const nothing = (name: string) => handler({ name, inputSchema: z.unknown(), outputSchema: z.null(), execute: () => null });
const toPlay = (plan: Plan, run: string): Cue => ({ run, steps: plan.run === run ? plan.scenes.filter((scene) => scene.state === "waiting").map((scene) => scene.step) : [] });

// --- One step ------------------------------------------------------------------------------

const turn = z.object({ run: z.string(), step: z.string() });
const need = z.object({ what: z.string(), from: z.string(), have: z.boolean(), waiting: z.string() });
const reply = z.object({ needs: z.array(need), doing: z.string() });
const rulingSchema = z.object({ how: z.enum(HOW), step: z.number(), who: z.string(), what: z.string(), task: z.string(), after: z.number() });

/** The plan and the step's place in it. Throws when another run has taken over. */
function at(plan: Plan, { run, step }: z.infer<typeof turn>): { plan: Plan; index: number } {
  const index = plan.steps.findIndex((one) => one.id === step);
  if (plan.run !== run || index === -1) throw new Error("Another run has started.");
  return { plan, index };
}
const here = (ctx: unknown, input: z.infer<typeof turn>) => at(readPlan(ctx as never), input);

const play = generator({
  name: "play",
  model: (_input: z.infer<typeof turn>, ctx) => readPlan(ctx as never).model,
  inputSchema: turn,
  outputSchema: reply,
  resources,
  prompt: (input, ctx) => {
    const { plan, index } = here(ctx, input);
    return playingRules(plan.steps[index]!.change === "added");
  },
  user: (input, ctx) => {
    const { plan, index } = here(ctx, input);
    return playing(plan, index);
  },
});
const asked = z.object({ turn, reply: reply.nullable() });
const question = z.object({ turn, need });
const rule = generator({
  name: "rule",
  model: (_input: z.infer<typeof question>, ctx) => readPlan(ctx as never).model,
  inputSchema: question,
  outputSchema: rulingSchema,
  resources,
  prompt: RULING,
  user: (input, ctx) => {
    const { plan, index } = here(ctx, input.turn);
    return ruling(plan, index, input.need);
  },
});
const record = handler({
  name: "record",
  inputSchema: z.object({ asked, rulings: z.array(rulingSchema.nullable()) }),
  outputSchema: z.object({ ok: z.boolean() }),
  resources,
  execute: async ({ asked: { turn: given, reply: said }, rulings }, ctx) => {
    const { plan } = await change(ctx, (now): Edit => {
      const index = now.steps.findIndex((one) => one.id === given.step);
      // Without a line, or a ruling it needed, nobody can say how the step went.
      const how = said === null || said.doing.trim() === "" || index === -1 || rulings.some((one) => one === null) ? null : settle(now, index, said, rulings as Ruling[]);
      return { do: "scene", ...given, said: how?.said ?? "", verdict: how?.verdict ?? null };
    });
    return { ok: plan.run === given.run };
  },
});
/** One step, kept to itself: when it fails, the others are still played. */
const scene = sequencer({ name: "scene", inputSchema: turn })
  .parallel({ turn: same("turn", turn), reply: play.rescue([{ block: nothing("noReply") }]) })
  .parallel({
    asked: same("asked", asked),
    // The whole plan is looked up only for what a role asks for.
    rulings: sequencer({ name: "rulings", inputSchema: asked }).forEach(
      (input, ctx) => {
        if (input.reply === null) return [];
        const { plan, index } = here(ctx, input.turn);
        return open(plan, index, input.reply).map((one) => ({ turn: input.turn, need: one }));
      },
      rule.rescue([{ block: nothing("noRuling") }]),
    ),
  })
  .step(record);

const done = handler({
  name: "done",
  inputSchema: z.object({ cue, played: z.unknown() }),
  outputSchema: changed,
  resources,
  execute: (input, ctx) => ({ plan: readPlan(ctx), ...(input.cue.refused === undefined ? {} : { refused: input.cue.refused }) }) as never,
});
/** Every step side by side: what a role knows comes from the plan, not from how another step went. */
const everyone = sequencer({ name: "everyone", inputSchema: cue })
  .parallel({
    cue: same("cue", cue),
    played: sequencer({ name: "played", inputSchema: cue }).forEach((input) => input.steps.map((step) => ({ run: input.run, step })), scene, { maxConcurrency: 6 }),
  })
  .step(done);

// --- Reading a plan ------------------------------------------------------------------------

const startInput = z.object({ id: z.string().min(1).max(60), over: z.string().max(60), text: z.string().max(LONGEST.text * 2), model: z.string().min(1).max(200) });
const readingSchema = z.object({
  title: z.string(),
  roles: z.array(z.object({ name: z.string(), prop: z.enum(PROPS) })),
  steps: z.array(z.object({ text: z.string(), who: z.string(), tells: z.array(z.object({ who: z.string(), words: z.string() })) })),
});
const put = handler({
  name: "put",
  inputSchema: startInput,
  outputSchema: cue,
  resources,
  execute: async (input, ctx) => {
    const run = crypto.randomUUID();
    const model = allowed(input.model);
    if (model === undefined) return { run, steps: [], refused: `Dry Run can't use ${input.model}, and there is no key for a model it can use.` };
    const { refused } = await change(ctx, () => ({ do: "start", ...input, model, run }));
    return { run, steps: [], ...(refused === undefined ? {} : { refused }) };
  },
});
const read = generator({
  name: "read",
  model: (_input: Cue, ctx) => readPlan(ctx as never).model,
  inputSchema: cue,
  outputSchema: readingSchema,
  resources,
  prompt: READING,
  user: (_input, ctx) => reading(readPlan(ctx as never).text),
});
const castThem = handler({
  name: "castThem",
  inputSchema: z.object({ cue, readings: z.array(readingSchema.nullable()) }),
  outputSchema: cue,
  resources,
  execute: async (input, ctx) => {
    if (input.cue.refused !== undefined) return input.cue;
    const { plan } = await change(ctx, () => ({ do: "read", run: input.cue.run, reading: input.readings[0] ?? null }));
    return toPlay(plan, input.cue.run);
  },
});
const start = sequencer({ name: "start", inputSchema: startInput })
  .step(put)
  .parallel({
    cue: same("given", cue),
    readings: sequencer({ name: "readings", inputSchema: cue }).forEach((input) => (input.refused === undefined ? [input] : []), read.rescue([{ block: nothing("noReading") }])),
  })
  .step(castThem)
  .step(everyone);

// --- Running it again ----------------------------------------------------------------------

const cueFor = <T extends z.ZodTypeAny>(name: string, inputSchema: T, edit: (input: z.infer<T>, run: string) => Edit) =>
  handler({
    name,
    inputSchema,
    outputSchema: cue,
    resources,
    execute: async (input, ctx) => {
      const run = crypto.randomUUID();
      const { plan, refused } = await change(ctx, () => edit(input as z.infer<T>, run));
      return refused === undefined ? toPlay(plan, run) : { run, steps: [], refused };
    },
  });
const rerunInput = z.object({ seen: z.number() });
const rerun = sequencer({ name: "rerun", inputSchema: rerunInput })
  .step(cueFor("takeFixes", rerunInput, ({ seen }, run) => ({ do: "rerun", seen, run })))
  .step(everyone);
const again = sequencer({ name: "again", inputSchema: z.object({}) })
  .step(cueFor("playAgain", z.object({}), (_input, run) => ({ do: "again", run })))
  .step(everyone);

const edit = handler({
  name: "edit",
  inputSchema: z.object({ edit: z.discriminatedUnion("do", [z.object({ do: z.literal("cover"), step: z.string(), on: z.boolean() }), z.object({ do: z.literal("clear"), id: z.string() })]) }),
  outputSchema: changed,
  resources,
  execute: async (input, ctx) => (await change(ctx, () => input.edit)) as never,
});

const show = defineView({
  scope: "user",
  description: "The plan being rehearsed: its roles, its steps, how each step went and what stops it.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: planSchema, resources, execute: (_input, ctx) => readPlan(ctx) as never }),
});

const actions = { start, rerun, again, edit };
export const createFlow = () =>
  defineFlow({
    kind: "dry-run",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: { show },
  })({ id: "dry-run" });
