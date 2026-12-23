/** The group's flow: `show` is what the screen reads. Starting a group, showing it something, trying one customer again and talking back each run a model. */
import { defineFlow, defineView, generator, handler, sequencer } from "@flow-state-dev/core";
import { z } from "zod";
import { nameOf, PEOPLE } from "../ui/people";
import { deal, fit, type Group, LONGEST, monthOf, MOST, type Person, type Show, withoutWrongMonths } from "../ui/rules";
import { readyModels } from "./models";
import { change, editSchema, groupSchema, readGroup, replySchema, resources, showSchema } from "./store";
import { CASTING, memory, task, whoYouAre } from "./voices";

/** The group after a change, so the window that made it needn't wait for its next read. */
const changed = z.object({ group: groupSchema, refused: z.string().optional() });

// --- Starting a group ------------------------------------------------------------------------

const startInput = z.object({ product: z.string().min(1).max(LONGEST.product) });
/** With a model for each of the six, in their order. */
const dealt = startInput.extend({ models: z.array(z.string()).length(PEOPLE.length) });
const dealModels = handler({
  name: "dealModels",
  inputSchema: startInput,
  outputSchema: dealt,
  execute: ({ product }) => {
    const models = deal(readyModels(), PEOPLE.length);
    if (models.length === 0) throw new Error("No model is ready to answer.");
    return { product, models };
  },
});
const cast = generator({
  name: "cast",
  model: (input: z.infer<typeof dealt>) => input.models[0]!,
  inputSchema: dealt,
  outputSchema: z.object({ people: z.array(z.object({ id: z.string(), job: z.string(), uses: z.string() })) }),
  prompt: CASTING,
  user: (input) => `The product, as its maker puts it:\n<product>\n${input.product.replace(/[<>]/g, " ")}\n</product>`,
});
const seatThem = handler({
  name: "seatThem",
  inputSchema: z.object({ given: dealt, found: z.object({ people: z.array(z.object({ id: z.string(), job: z.string(), uses: z.string() })) }) }),
  outputSchema: changed,
  resources,
  execute: async ({ given, found }, ctx) =>
    (await change(ctx, {
      do: "start",
      product: given.product,
      people: PEOPLE.map(({ id, name }, i) => {
        const one = found.people.find((person) => person.id.toLowerCase() === id);
        if (one === undefined) throw new Error(`${name} didn't turn up. Try again.`);
        return { id, job: fit(one.job, LONGEST.job), uses: fit(one.uses, LONGEST.uses), model: given.models[i]! };
      }),
    })) as never,
});
const start = sequencer({ name: "start", inputSchema: startInput })
  .step(dealModels)
  .parallel({ given: handler({ name: "given", inputSchema: dealt, outputSchema: dealt, execute: (input) => ({ ...input }) }), found: cast })
  .step(seatThem);

// --- One customer's answer -------------------------------------------------------------------

const turn = z.object({ show: z.string(), who: z.string(), run: z.string() });
type Turn = z.infer<typeof turn>;

/** The customer whose turn it is, and what they are looking at. */
function at(group: Group, { show, who }: { show: string; who: string }): { group: Group; person: Person; shown: Show } {
  const person = group.people.find((one) => one.id === who);
  const shown = group.shows.find((one) => one.id === show);
  if (person === undefined || shown === undefined) throw new Error("That was taken back.");
  return { group, person, shown };
}

const react = generator({
  name: "react",
  model: (input: Turn, ctx) => at(readGroup(ctx as never), input).person.model,
  inputSchema: turn,
  outputSchema: replySchema,
  resources,
  prompt: (input, ctx) => {
    const { group, person, shown } = at(readGroup(ctx as never), input);
    return `${whoYouAre(group, person)}\n\n${memory(group, person, shown)}`;
  },
  user: (input, ctx) => {
    const { person, shown } = at(readGroup(ctx as never), input);
    return task(person, shown);
  },
});
const noReply = handler({ name: "noReply", inputSchema: z.unknown(), outputSchema: z.null(), execute: () => null });
const record = handler({
  name: "record",
  inputSchema: z.object({ turn, reply: replySchema.nullable() }),
  outputSchema: z.object({ ok: z.boolean() }),
  resources,
  execute: async ({ turn: { show, who, run }, reply }, ctx) => {
    const now = readGroup(ctx);
    // Taken back meanwhile: there is nothing to write it on.
    if (!now.shows.some((one) => one.id === show)) return { ok: false };
    const { group, person, shown } = at(now, { show, who });
    const said = reply === null ? "" : withoutWrongMonths(reply.said, [memory(group, person, shown), monthOf(shown.date), shown.name, shown.text, person.job, person.uses].join("\n"), person.waiting === null ? undefined : monthOf(person.waiting.date));
    await change(ctx, { do: "answer", show, who, run, reply: reply === null || said === "" ? null : { ...reply, said } });
    return { ok: said !== "" };
  },
});
/** One customer's model call, kept to itself: when it fails, the other five still answer. */
const answer = sequencer({ name: "answer", inputSchema: turn })
  .parallel({ turn: handler({ name: "turn", inputSchema: turn, outputSchema: turn, execute: (input) => ({ ...input }) }), reply: react.rescue([{ block: noReply }]) })
  .step(record);

// --- Showing them something ------------------------------------------------------------------

const asked = z.object({ refused: z.string().optional(), turns: z.array(turn) });
const put = handler({
  name: "put",
  inputSchema: z.object({ show: showSchema }),
  outputSchema: asked,
  resources,
  execute: async ({ show }, ctx) => {
    const run = crypto.randomUUID();
    const { group, refused } = await change(ctx, { do: "show", show, run });
    return { ...(refused === undefined ? {} : { refused }), turns: refused === undefined ? group.people.map((one) => ({ show: show.id, who: one.id, run })) : [] };
  },
});
const putAgain = handler({
  name: "putAgain",
  inputSchema: turn.omit({ run: true }),
  outputSchema: asked,
  resources,
  execute: async ({ show, who }, ctx) => {
    const run = crypto.randomUUID();
    const { refused } = await change(ctx, { do: "again", show, who, run });
    return refused === undefined ? { turns: [{ show, who, run }] } : { refused, turns: [] };
  },
});
const done = handler({
  name: "done",
  inputSchema: z.object({ asked, answers: z.unknown() }),
  outputSchema: changed,
  resources,
  execute: (input, ctx) => ({ group: readGroup(ctx), ...(input.asked.refused === undefined ? {} : { refused: input.asked.refused }) }) as never,
});
/** Everyone whose turn it is, side by side. */
const everyone = sequencer({ name: "everyone", inputSchema: asked })
  .parallel({
    asked: handler({ name: "asked", inputSchema: asked, outputSchema: asked, execute: (input) => ({ ...input }) }),
    answers: sequencer({ name: "answers", inputSchema: asked }).forEach((input) => input.turns, answer, { maxConcurrency: PEOPLE.length }),
  })
  .step(done);
const showThem = sequencer({ name: "showThem", inputSchema: put.inputSchema }).step(put).step(everyone);
const tryAgain = sequencer({ name: "tryAgain", inputSchema: putAgain.inputSchema }).step(putAgain).step(everyone);

// --- Talking back ----------------------------------------------------------------------------

const talkInput = z.object({ show: z.string(), who: z.string(), message: z.string().trim().min(1).max(LONGEST.talk) });
const talkBack = generator({
  name: "talkBack",
  model: (input: z.infer<typeof talkInput>, ctx) => at(readGroup(ctx as never), input).person.model,
  inputSchema: talkInput,
  outputSchema: z.object({ said: z.string() }),
  resources,
  prompt: (input, ctx) => {
    const { group, person } = at(readGroup(ctx as never), input);
    return `${whoYouAre(group, person)}\n\n${memory(group, person)}\n\nThe people who make the product now talk to you. Answer as yourself, to what they said. A promise isn't a release: until you are shown it, you are still waiting. Don't agree just to be nice.`;
  },
  user: (input, ctx) => {
    const { person, shown } = at(readGroup(ctx as never), input);
    const before = shown.answers.find((one) => one.who === person.id)!.talk.map((one) => `They said: ${one.you}\nYou said: ${one.said}`);
    return [...before, `They say: ${input.message}`].join("\n\n");
  },
});
const keepTalk = handler({
  name: "keepTalk",
  inputSchema: z.object({ given: talkInput, reply: z.object({ said: z.string() }) }),
  outputSchema: changed,
  resources,
  execute: async ({ given, reply }, ctx) => {
    const said = fit(reply.said, LONGEST.said);
    if (said === "") throw new Error(`${nameOf(given.who)} said nothing. Try again.`);
    return (await change(ctx, { do: "talk", show: given.show, who: given.who, talk: { you: given.message, said } })) as never;
  },
});
const talk = sequencer({ name: "talk", inputSchema: talkInput })
  .parallel({ given: handler({ name: "told", inputSchema: talkInput, outputSchema: talkInput, execute: (input) => ({ ...input }) }), reply: talkBack })
  .step(keepTalk);

// --- The rest --------------------------------------------------------------------------------

const edit = handler({
  name: "edit",
  inputSchema: z.object({ edit: editSchema }),
  outputSchema: changed,
  resources,
  execute: async (input, ctx) => (await change(ctx, input.edit)) as never,
});

const show = defineView({
  scope: "user",
  description: "The focus group: its six customers, what each is waiting for, and what they said about each release.",
  block: handler({ name: "show", inputSchema: z.object({}), outputSchema: groupSchema, resources, execute: (_input, ctx) => readGroup(ctx) as never }),
});

const models = defineView({
  scope: "user",
  description: "The models a customer can answer on: the plugin's own, where this server has a key.",
  block: handler({ name: "models", inputSchema: z.object({}), outputSchema: z.array(z.string()), execute: readyModels }),
});

const actions = { start, showThem, tryAgain, talk, edit };
export const createFlow = () =>
  defineFlow({
    kind: "focus-group",
    actions: Object.fromEntries(Object.entries(actions).map(([name, block]) => [name, { inputSchema: block.inputSchema, block }])) as never,
    views: { show, models },
  })({ id: "focus-group" });

/** The group in words, for Moderator. */
export function groupInWords(group: Group): string {
  if (group.product === "") return "There is no focus group yet. The user starts one from Focus Group in the sidebar.";
  const latest = group.shows[group.shows.length - 1];
  return [
    `Six invented customers of: ${group.product}`,
    ...(latest === undefined ? ["They haven't been shown anything yet."] : [`They were last shown the ${latest.kind} “${latest.name}” (${latest.date}).`]),
    ...group.people.map((one) => {
      const said = group.shows.flatMap((shown) => shown.answers.filter((answer) => answer.who === one.id && answer.state === "done").map((answer) => `  ${shown.date}, “${shown.name}” [${answer.feeling}]: “${answer.said}”`)).slice(-3);
      const waits = one.waiting === null ? "waiting for nothing" : `waiting for “${one.waiting.want}” (${one.waiting.topic}), asked ${one.waiting.date}, ${one.waiting.passed.length} releases since without it`;
      return [`${nameOf(one.id)}, ${one.job}, who ${one.uses}: ${waits}${one.left === null ? "" : ", and has walked out over it"}.`, ...said].join("\n");
    }),
    `(Up to ${MOST.shows} shows are kept.)`,
  ].join("\n");
}
