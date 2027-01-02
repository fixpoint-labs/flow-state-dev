/** UX Studio's flow: what its screens read, and the actions they run. */
import { randomBytes } from "node:crypto";
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { apply, chatOf, type Change, MOST, roundOf } from "../ui/rules";
import { findBrowser } from "./chrome";
import { forget, pictureIn, takeBack, workingPage } from "./files";
import { running } from "./running";
import { loadSample, samplePage, samplePicture } from "./sample";
import { brainstormSchema, filedSchema, id, imagesSchema, listSchema, sourceSchema, startSchema } from "./schema";
import { change, drop, listResources, needOne, readList, readOne, resources, told } from "./store";
import { addPictures, ask, begin, buildToFile, give } from "./studio";

const refused = z.string().optional();
const answer = z.object({ one: brainstormSchema.optional(), refused });
const fileSchema = z.object({ title: z.string(), goal: z.string(), key: z.string() });
const note = z.string().max(MOST.note).default("");

const start = handler({
  name: "start",
  inputSchema: z.object({ wish: z.string().max(MOST.wish).default(""), source: startSchema }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => told(async () => ({ one: await begin(ctx, { ...input, by: "user" }) })) as never,
});
const picture = handler({
  name: "addPictures",
  inputSchema: z.object({ id, source: sourceSchema }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => told(async () => ({ one: await addPictures(ctx, input.id, input.source) })) as never,
});
/** Pictures sent in the conversation, for the coding agent that draws. */
const given = handler({
  name: "give",
  inputSchema: z.object({ id, source: imagesSchema }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => told(async () => ({ one: await give(ctx, input.id, input.source) })) as never,
});
/** Its conversation is about to be opened. Answers its name, the same one every time. */
const talk = handler({
  name: "talk",
  inputSchema: z.object({ id }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => told(async () => ({ one: await change(ctx, input.id, { do: "talk", session: chatOf(input.id, randomBytes(16).toString("hex")) }) })) as never,
});
/** Changes that need no work: a name, a tick, a set looked at, one put away, a task filed. */
const edit = handler({
  name: "edit",
  inputSchema: z.object({
    id,
    change: z.discriminatedUnion("do", [
      z.object({ do: z.literal("rename"), title: z.string().max(400) }),
      z.object({ do: z.literal("choose"), idea: id, on: z.boolean() }),
      z.object({ do: z.literal("seen"), rounds: z.number().int().min(0) }),
      z.object({ do: z.literal("archive"), on: z.boolean() }),
      z.object({ do: z.literal("filed"), key: z.string().max(120), task: filedSchema }),
      z.object({ do: z.literal("buildAgain"), id, was: z.number() }),
      z.object({ do: z.literal("buildFailed"), id, was: z.number(), why: z.string().max(600) }),
    ]),
  }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) => told(async () => ({ one: await change(ctx, input.id, input.change.do === "buildAgain" ? { ...input.change, at: Date.now() } : input.change) })) as never,
});
const askForSet = handler({
  name: "ask",
  inputSchema: z.object({ id, note, from: id.nullable().default(null), works: z.boolean().default(false), coder: z.string().max(200) }),
  outputSchema: answer.extend({ file: fileSchema.optional() }),
  resources,
  execute: ({ id, ...by }, ctx) => told(() => ask(ctx, id, by)) as never,
});
/** A set whose task can't be filed, or whose task is gone. */
const giveUp = handler({
  name: "giveUp",
  inputSchema: z.object({ id, key: z.string().max(120), why: z.string().max(600) }),
  outputSchema: answer,
  resources,
  execute: (input, ctx) =>
    told(async () => {
      const one = await change(ctx, input.id, { do: "came", key: input.key, ideas: [], failed: input.why, at: Date.now() });
      if (one.rounds.some((round) => round.key === input.key)) await takeBack(ctx, input.id, input.key);
      return { one };
    }) as never,
});
/** Put a build on the record. The teammate files its task, once the page asked it to. */
const build = handler({
  name: "build",
  inputSchema: z.object({ id, ideas: z.array(id).min(1).max(20), note, coder: z.string().max(200) }),
  outputSchema: answer.extend({ build: z.string().optional() }),
  resources,
  execute: ({ id, ...what }, ctx) =>
    told(async () => {
      const build = `d-${randomBytes(6).toString("hex")}`;
      const by: Change = { do: "build", build: { id: build, at: Date.now(), ...what } };
      // Its files first: without them there is nothing to put on the record.
      const next = apply(await needOne(ctx, id), by);
      await buildToFile(ctx, next, next.builds.at(-1)!);
      return { one: await change(ctx, id, by), build };
    }) as never,
});
const remove = handler({
  name: "remove",
  inputSchema: z.object({ id }),
  outputSchema: z.object({ refused }),
  resources,
  execute: (input, ctx) =>
    told(async () => {
      await drop(ctx, input.id);
      await forget(ctx, input.id);
      return {};
    }),
});
const sample = handler({
  name: "sample",
  inputSchema: z.object({}),
  outputSchema: answer,
  resources,
  execute: (_input, ctx) => told(async () => ({ one: await loadSample(ctx) })) as never,
});

const list = defineView({
  scope: "user",
  description: "Every brainstorm, in a line each.",
  block: handler({ name: "list", inputSchema: z.object({}), outputSchema: listSchema, resources: listResources, execute: (_input, ctx) => ({ brainstorms: readList(ctx) }) as never }),
});
const one = defineView({
  scope: "user",
  description: "One brainstorm: its pictures' names, its sets of ideas and what is being built.",
  block: handler({ name: "one", inputSchema: z.object({ id }), outputSchema: z.object({ one: brainstormSchema.nullable() }), resources, execute: async (input, ctx) => ({ one: (await readOne(ctx, input.id)) ?? null }) as never }),
});
const image = defineView({
  scope: "user",
  description: "One picture of a brainstorm: a screen's, or an idea's.",
  block: handler({
    name: "image",
    inputSchema: z.object({ id, of: id }),
    outputSchema: z.object({ data: z.string().nullable() }),
    resources,
    execute: async (input, ctx) => {
      const one = await needOne(ctx, input.id);
      if (one.sample) return { data: await samplePicture(input.of) };
      if ([...one.screens, ...one.given].some((screen) => screen.id === input.of)) return { data: await pictureIn(ctx, `${one.id}/${input.of}`, "screen") };
      const round = roundOf(one, input.of);
      return { data: round === undefined ? null : await pictureIn(ctx, `${one.id}/${round.key}`, input.of) };
    },
  }),
});
const page = defineView({
  scope: "user",
  description: "The page of an idea that works, in one file. It runs only in the box of `ui/frame.ts`.",
  block: handler({
    name: "page",
    inputSchema: z.object({ id, of: id }),
    outputSchema: z.object({ html: z.string().nullable() }),
    resources,
    execute: async (input, ctx) => {
      const one = await needOne(ctx, input.id);
      if (one.sample) return { html: await samplePage(input.of) };
      const round = roundOf(one, input.of);
      return { html: round === undefined ? null : await workingPage(ctx, `${one.id}/${round.key}`, input.of) };
    },
  }),
});
const apps = defineView({
  scope: "user",
  description: "The web apps running on this computer now, and whether there is a browser to photograph them with.",
  block: handler({ name: "apps", inputSchema: z.object({}), outputSchema: z.object({ browser: z.boolean(), apps: z.array(z.object({ url: z.string(), title: z.string() })) }), execute: async () => ({ browser: findBrowser() !== undefined, apps: await running() }) }),
});
const waiting = defineView({
  scope: "user",
  description: "How many brainstorms have ideas the user hasn't seen.",
  block: handler({ name: "waiting", inputSchema: z.object({}), outputSchema: z.number(), resources: listResources, execute: (_input, ctx) => readList(ctx).filter((line) => line.unseen && !line.archived).length }),
});

export const createFlow = () =>
  defineFlow({
    kind: "ux-studio",
    actions: Object.fromEntries([start, picture, given, talk, edit, askForSet, giveUp, build, remove, sample].map((block) => [block.name, { inputSchema: block.inputSchema, block }])) as never,
    views: { list, one, image, page, apps, waiting },
  })({ id: "ux-studio" });
