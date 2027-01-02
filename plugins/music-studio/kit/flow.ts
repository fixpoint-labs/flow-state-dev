/** Music Studio's flow: what its screens read, and the actions they run. Only these make takes that cost money, and only the user runs them. */
import { randomBytes } from "node:crypto";
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { BLANK, chatOf, isModel, type Line, lineOf, MODELS, MOST } from "../ui/rules";
import { hasKey } from "./makers";
import { SAMPLE, SAMPLE_BRIEF, SAMPLE_TITLE } from "./sample";
import { id, listSchema, modelSchema, planSchema, songSchema } from "./schema";
import { change, drop, dropSound, listResources, needOne, readList, readOne, resources, told } from "./store";
import { begin, make, makeSketch, mend, settled, stopTake } from "./studio";

const refused = z.string().optional();
const answer = z.object({ one: songSchema.optional(), refused });

const start = handler({
  name: "start",
  inputSchema: z.object({ brief: z.string().max(MOST.brief), /** Begin with a plan to fill in by hand. */ blank: z.boolean().default(false) }),
  outputSchema: answer,
  resources,
  execute: ({ brief, blank }, ctx) => told(async () => ({ one: await begin(ctx, { brief: brief.trim(), by: "user", ...(blank ? { plan: BLANK } : {}) }) })) as never,
});
/** Its conversation is about to be opened. Answers its name, the same one every time. */
const talk = handler({
  name: "talk",
  inputSchema: z.object({ id }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => told(async () => ({ one: await change(ctx, input.id, { do: "talk", session: chatOf(input.id, randomBytes(16).toString("hex")) }) })) as never,
});
const edit = handler({
  name: "edit",
  inputSchema: z.object({
    id,
    change: z.discriminatedUnion("do", [
      z.object({ do: z.literal("rename"), title: z.string().max(400) }),
      z.object({ do: z.literal("plan"), plan: planSchema, edition: z.number().int() }),
      z.object({ do: z.literal("undo"), edition: z.number().int() }),
      z.object({ do: z.literal("heard"), take: id }),
      z.object({ do: z.literal("best"), take: id.nullable() }),
      z.object({ do: z.literal("drop"), take: id }),
    ]),
  }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) =>
    told(async () => {
      if (input.change.do === "drop") await mend(ctx, await needOne(ctx, input.id));
      const one = await change(ctx, input.id, input.change);
      if (input.change.do === "drop") await dropSound(ctx, input.change.take);
      return { one: settled(one) };
    }) as never,
});
const makeTake = handler({
  name: "make",
  // Any model the plugin doesn't know is refused here, whatever the caller sent.
  inputSchema: z.object({ id, model: modelSchema, part: z.string().max(20).nullable().default(null), follows: z.boolean().default(false), price: z.number().min(0) }),
  outputSchema: answer,
  resources,
  execute: ({ id, ...what }, ctx) => told(async () => ({ one: await make(ctx, id, what) })) as never,
});
/** The user changed the plan by hand: sketch it, unless a sketch of it is there. */
const sketch = handler({
  name: "sketch",
  inputSchema: z.object({ id }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => told(async () => ({ one: await makeSketch(ctx, input.id, true) })) as never,
});
const stop = handler({
  name: "stop",
  inputSchema: z.object({ id, take: id }),
  outputSchema: z.object({ refused }),
  resources,
  execute: (input, ctx) =>
    told(async () => {
      stopTake(await needOne(ctx, input.id), input.take);
      return {};
    }),
});
const remove = handler({
  name: "remove",
  inputSchema: z.object({ id }),
  outputSchema: z.object({ refused }),
  resources,
  execute: (input, ctx) =>
    told(async () => {
      const song = await readOne(ctx, input.id);
      if (song === undefined) return {};
      for (const take of song.takes) stopTake(song, take.id);
      await drop(ctx, song);
      return {};
    }),
});
const sample = handler({
  name: "sample",
  inputSchema: z.object({}),
  outputSchema: answer,
  resources,
  execute: (_input, ctx) =>
    told(async () => {
      const there = readList(ctx).find((line) => line.sample);
      if (there !== undefined) return { one: await needOne(ctx, there.id) };
      const song = await begin(ctx, { brief: SAMPLE_BRIEF, title: SAMPLE_TITLE, plan: SAMPLE, by: "user", sample: true });
      return { one: await makeSketch(ctx, song.id) };
    }) as never,
});

/** A line written before 1.1.0 doesn't say what its song looks like, so that is read from the song. */
const whole = async (ctx: BlockContext, line: Line): Promise<Line> => {
  const song = line.shape === undefined ? await readOne(ctx, line.id) : undefined;
  return song === undefined ? line : lineOf(song);
};
const list = defineView({
  scope: "user",
  description: "Every song, in a line each.",
  block: handler({ name: "list", inputSchema: z.object({}), outputSchema: listSchema, resources, execute: async (_input, ctx) => ({ songs: await Promise.all(readList(ctx).map((line) => whole(ctx, line))) }) as never }),
});
const one = defineView({
  scope: "user",
  description: "One song: its plan and its takes.",
  block: handler({
    name: "one",
    inputSchema: z.object({ id }),
    outputSchema: z.object({ one: songSchema.nullable() }),
    resources,
    execute: async (input, ctx) => {
      const song = await readOne(ctx, input.id);
      return { one: song === undefined ? null : settled(song) } as never;
    },
  }),
});
const models = defineView({
  scope: "user",
  description: "Which music models have their key on this computer.",
  block: handler({ name: "models", inputSchema: z.object({}), outputSchema: z.object({ ready: z.array(z.string()) }), execute: () => ({ ready: Object.keys(MODELS).filter((model) => isModel(model) && hasKey(model)) }) }),
});
const waiting = defineView({
  scope: "user",
  description: "How many songs have a take the user hasn't played.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources: listResources, execute: (_input, ctx) => readList(ctx).filter((line) => line.unheard > 0 && !line.sample).length }),
});

export const createFlow = () =>
  defineFlow({
    kind: "music-studio",
    actions: Object.fromEntries([start, talk, edit, makeTake, sketch, stop, remove, sample].map((block) => [block.name, { inputSchema: block.inputSchema, block }])) as never,
    views: { list, one, models, waiting },
  })({ id: "music-studio" });
