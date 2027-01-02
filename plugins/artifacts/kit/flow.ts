/** The flow behind the screens: what they read (`list`, `one`, `content`, `templates`) and the actions they run. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { around, find, type KindFacts, latest, LIMITS, type Library, listed, makeIn, moveInto, MOST_CHANGES, readable, Refused, remove, rename, talkAbout, without } from "../ui/rules";
import { sample } from "./sample";
import { createTalkActions, dropTalk, joinTalk, readTalk, talkResources, talkSchema } from "./comments";
import { changeTemplate, worded } from "../ui/templates";
import { answering, artifactSchema, change, changeData, contentResources, makingSchema, putSample, read, readContent, readData, resources, save } from "./store";
import { changeTemplates, draftTemplate, readTemplates, removeTemplate, saveTemplate, templateResources, templateSchema } from "./templates";

/** `ok`, or `said`: why not, in words. `code` is "gone" when the artifact was deleted. */
const answer = z.object({ ok: z.boolean(), said: z.string().optional(), code: z.literal("gone").optional(), id: z.string().optional(), version: z.number().optional() });
const changing = (ctx: BlockContext, next: (now: Library) => Library) =>
  answering(async () => {
    await change(ctx, next);
    return {};
  });
const id = z.string().min(1).max(100);
const text = z.string().max(400).default("");

const listedSchema = z.object({ id: z.string(), title: z.string(), kind: z.string(), sample: z.boolean(), by: z.string(), n: z.number(), at: z.number(), key: z.string(), sessions: z.array(z.string()), replies: z.array(z.string()), chat: z.string().optional() });

const list = defineView({
  scope: "user",
  description: "Every artifact in short, newest change first, and the conversations where something is still to be made.",
  block: handler({
    name: "list",
    inputSchema: z.object({}),
    outputSchema: z.object({ artifacts: z.array(listedSchema), making: z.array(makingSchema) }),
    resources,
    execute: (_input, ctx) => ({ artifacts: read(ctx).artifacts.map(listed).sort((a, b) => b.at - a.at), making: read(ctx).making ?? [] }) as never,
  }),
});
const one = defineView({
  scope: "user",
  description: "One artifact with its versions, or null when it was deleted.",
  block: handler({
    name: "one",
    inputSchema: z.object({ id }),
    outputSchema: z.object({ artifact: artifactSchema.nullable() }),
    resources,
    execute: (input, ctx) => ({ artifact: read(ctx).artifacts.find((artifact) => artifact.id === input.id) ?? null }) as never,
  }),
});
const content = defineView({
  scope: "user",
  description: "The content of one version, or of a template. It never changes.",
  block: handler({
    name: "content",
    inputSchema: z.object({ key: id }),
    outputSchema: z.object({ text: z.string().nullable() }),
    resources: contentResources,
    execute: async (input, ctx) => ({ text: (await readContent(ctx, input.key)) ?? null }),
  }),
});

const data = defineView({
  scope: "user",
  description: "What the app of one artifact kept, as text by key. Nothing for an app that kept nothing.",
  block: handler({
    name: "data",
    inputSchema: z.object({ artifact: id }),
    outputSchema: z.object({ data: z.record(z.string()) }),
    resources: contentResources,
    execute: async (input, ctx) => ({ data: await readData(ctx, input.artifact) }),
  }),
});

/** What an app did to its storage. The limit is the whole record's, and is held where it is written. */
const dataChange = z.discriminatedUnion("op", [
  z.object({ op: z.literal("set"), key: z.string().max(LIMITS.data), value: z.string().max(LIMITS.data) }),
  z.object({ op: z.literal("remove"), key: z.string().max(LIMITS.data) }),
  z.object({ op: z.literal("clear") }),
]);

const comments = defineView({
  scope: "user",
  description: "The comments on one document, Maker's answers, and the changes they made.",
  block: handler({
    name: "comments",
    inputSchema: z.object({ id }),
    outputSchema: talkSchema,
    resources: talkResources,
    execute: async (input, ctx) => (await readTalk(ctx, input.id)) as never,
  }),
});

const templates = defineView({
  scope: "user",
  description: "Every template, newest first.",
  block: handler({
    name: "templates",
    inputSchema: z.object({}),
    outputSchema: z.object({ templates: z.array(templateSchema) }),
    resources: templateResources,
    execute: (_input, ctx) => ({ templates: readTemplates(ctx) }) as never,
  }),
});

const search = defineView({
  scope: "user",
  description: "The artifacts whose newest version holds the words, each with the text around the first place.",
  block: handler({
    name: "search",
    inputSchema: z.object({ words: z.string().trim().min(1).max(200) }),
    outputSchema: z.object({ places: z.record(z.string()) }),
    resources: contentResources,
    execute: async (input, ctx) => {
      const places: Record<string, string> = {};
      // One at a time, so a full library never stands in memory at once.
      for (const artifact of read(ctx).artifacts) {
        const place = around(readable(artifact.kind, (await readContent(ctx, latest(artifact).key)) ?? ""), input.words);
        if (place !== undefined) places[artifact.id] = place;
      }
      return { places };
    },
  }),
});

const words = { name: text, use: z.string().max(1_000), guide: z.string().max(20_000), model: z.string().max(200) };

export function createFlow(kinds: readonly KindFacts[]) {
  const ids = kinds.map((kind) => kind.id);
  // Other plugins may call this one: `{ title, kind, content, note, artifact?, by?, model? }`, and
  // with `newest`, the version it started from, a save over somebody's newer one is refused.
  const saving = handler({
      name: "save",
      inputSchema: z.object({ artifact: id.optional(), newest: z.number().int().optional(), title: text, kind: z.string().max(60), content: z.string(), note: text, by: text, session: text, reply: text, model: text }),
      outputSchema: answer,
      resources: contentResources,
      execute: (input, ctx) => answering(() => save(ctx, ids, input)),
    });
  const entry = (block: { inputSchema?: unknown }) => ({ inputSchema: block.inputSchema, block });
  const actions = [
    saving,
    handler({
      name: "restore",
      inputSchema: z.object({ id, version: z.number() }),
      outputSchema: answer,
      resources: contentResources,
      execute: (input, ctx) =>
        answering(async () => {
          const artifact = find(read(ctx), input.id);
          const old = artifact.versions.find((version) => version.n === input.version);
          const was = old === undefined ? undefined : await readContent(ctx, old.key);
          if (was === undefined) throw new Refused("That version isn't kept any more.");
          if (old === latest(artifact)) throw new Refused("That is the newest version already.");
          return save(ctx, [...ids, artifact.kind], { artifact: artifact.id, title: "", kind: artifact.kind, content: was, note: `Version ${input.version} again`, by: "", session: "", reply: "" });
        }),
    }),
    handler({
      name: "rename",
      inputSchema: z.object({ id, title: z.string().max(400) }),
      outputSchema: answer,
      resources: contentResources,
      execute: (input, ctx) => changing(ctx, (now) => rename(now, input.id, input.title)),
    }),
    // A conversation with Maker the page just opened: about an artifact, or about something to be made in it.
    handler({
      name: "talk",
      inputSchema: z.object({ session: id, artifact: id.optional(), text, kind: z.string().max(60).default(""), template: z.string().max(100).default(""), own: z.boolean().default(false) }),
      outputSchema: answer.extend({ session: z.string().optional() }),
      resources: contentResources,
      execute: ({ artifact, ...making }, ctx) =>
        answering(async () => {
          const after = await change(ctx, (now) => (artifact === undefined ? makeIn(now, { ...making, at: Date.now() }) : talkAbout(now, artifact, making.session)));
          // Another window may have opened one first, and there is one for each artifact.
          return { session: artifact === undefined ? making.session : find(after, artifact).chat! };
        }),
    }),
    handler({
      name: "dropTalk",
      inputSchema: z.object({ session: id }),
      outputSchema: answer,
      resources: contentResources,
      execute: (input, ctx) => changing(ctx, (now) => without(now, input.session)),
    }),
    handler({
      name: "remove",
      inputSchema: z.object({ id }),
      outputSchema: answer,
      resources: talkResources,
      execute: (input, ctx) =>
        answering(async () => {
          await change(ctx, (now) => remove(now, input.id));
          await dropTalk(ctx, input.id);
          return {};
        }),
    }),
    handler({
      name: "moveInto",
      inputSchema: z.object({ id, into: id }),
      outputSchema: answer,
      resources: talkResources,
      execute: (input, ctx) =>
        answering(async () => {
          await change(ctx, (now) => moveInto(now, input.id, input.into));
          await joinTalk(ctx, input.id, input.into);
          return {};
        }),
    }),
    handler({
      name: "changeData",
      inputSchema: z.object({ artifact: id, changes: z.array(dataChange).max(MOST_CHANGES) }),
      outputSchema: answer,
      resources: contentResources,
      execute: (input, ctx) =>
        answering(async () => {
          await changeData(ctx, input.artifact, input.changes);
          return {};
        }),
    }),
    handler({
      name: "clearData",
      inputSchema: z.object({ artifact: id }),
      outputSchema: answer,
      resources: contentResources,
      execute: (input, ctx) =>
        answering(async () => {
          await changeData(ctx, input.artifact, [{ op: "clear" }]);
          return {};
        }),
    }),
    handler({
      name: "loadSample",
      inputSchema: z.object({}),
      outputSchema: answer,
      resources: contentResources,
      execute: (_input, ctx) => answering(async () => {
          await putSample(ctx, sample(Date.now()));
          return {};
        }),
    }),
    handler({
      name: "clearSample",
      inputSchema: z.object({}),
      outputSchema: answer,
      resources: contentResources,
      execute: (_input, ctx) => changing(ctx, (now) => ({ ...now, artifacts: now.artifacts.filter((artifact) => !artifact.sample) })),
    }),
    handler({
      name: "saveTemplate",
      inputSchema: z.object({ artifact: id, version: z.number(), ...words }),
      outputSchema: answer,
      resources: templateResources,
      execute: (input, ctx) => answering(() => saveTemplate(ctx, input, input)),
    }),
    handler({
      name: "changeTemplate",
      inputSchema: z.object({ id, ...words }),
      outputSchema: answer,
      resources: templateResources,
      execute: (input, ctx) =>
        answering(async () => {
          const next = worded(input);
          await changeTemplates(ctx, (now) => changeTemplate(now, input.id, next));
          return {};
        }),
    }),
    handler({
      name: "removeTemplate",
      inputSchema: z.object({ id }),
      outputSchema: answer,
      resources: templateResources,
      execute: (input, ctx) =>
        answering(async () => {
          await removeTemplate(ctx, input.id);
          return {};
        }),
    }),
    draftTemplate,
    ...createTalkActions(ids),
  ];
  return defineFlow({
    kind: "artifacts",
    actions: Object.fromEntries(actions.map((block) => [block.name, entry(block)])) as never,
    // What another plugin's server can have done, with no page open: core's `dispatcher({ flowKind: "artifacts", action: "save" })`.
    internal: { actions: { save: entry(saving) } } as never,
    views: { list, one, content, data, comments, search, templates },
  })({ id: "artifacts" });
}
