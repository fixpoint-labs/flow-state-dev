/** The flow behind the screens: what they read (`list`, `one`, `content`) and the actions they run. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { around, find, type KindFacts, latest, type Library, listed, moveInto, readable, Refused, remove, rename } from "../ui/rules";
import { sample } from "./sample";
import { answering, artifactSchema, change, contentResources, putSample, read, readContent, resources, save } from "./store";

/** `ok`, or `said`: why not, in words. */
const answer = z.object({ ok: z.boolean(), said: z.string().optional(), id: z.string().optional(), version: z.number().optional() });
const changing = (ctx: BlockContext, next: (now: Library) => Library) =>
  answering(async () => {
    await change(ctx, next);
    return {};
  });
const id = z.string().min(1).max(100);
const text = z.string().max(400).default("");

const listedSchema = z.object({ id: z.string(), title: z.string(), kind: z.string(), sample: z.boolean(), by: z.string(), n: z.number(), at: z.number(), sessions: z.array(z.string()), replies: z.array(z.string()) });

const list = defineView({
  scope: "user",
  description: "Every artifact in short, newest change first.",
  block: handler({
    name: "list",
    inputSchema: z.object({}),
    outputSchema: z.object({ artifacts: z.array(listedSchema) }),
    resources,
    execute: (_input, ctx) => ({ artifacts: read(ctx).artifacts.map(listed).sort((a, b) => b.at - a.at) }) as never,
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
  description: "One version's content. It never changes.",
  block: handler({
    name: "content",
    inputSchema: z.object({ key: id }),
    outputSchema: z.object({ text: z.string().nullable() }),
    resources: contentResources,
    execute: async (input, ctx) => ({ text: (await readContent(ctx, input.key)) ?? null }),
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

export function createFlow(kinds: readonly KindFacts[]) {
  const ids = kinds.map((kind) => kind.id);
  const actions = [
    // Other plugins may call this one: `{ title, kind, content, note, artifact?, by? }`, and
    // with `newest`, the version it started from, a save over somebody's newer one is refused.
    handler({
      name: "save",
      inputSchema: z.object({ artifact: id.optional(), newest: z.number().int().optional(), title: text, kind: z.string().max(60), content: z.string(), note: text, by: text, session: text, reply: text }),
      outputSchema: answer,
      resources: contentResources,
      execute: (input, ctx) => answering(() => save(ctx, ids, input)),
    }),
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
    handler({
      name: "remove",
      inputSchema: z.object({ id }),
      outputSchema: answer,
      resources: contentResources,
      execute: (input, ctx) => changing(ctx, (now) => remove(now, input.id)),
    }),
    handler({
      name: "moveInto",
      inputSchema: z.object({ id, into: id }),
      outputSchema: answer,
      resources: contentResources,
      execute: (input, ctx) => changing(ctx, (now) => moveInto(now, input.id, input.into)),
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
      execute: (_input, ctx) => changing(ctx, (now) => ({ artifacts: now.artifacts.filter((artifact) => !artifact.sample) })),
    }),
  ];
  return defineFlow({
    kind: "artifacts",
    actions: Object.fromEntries(actions.map((block) => [block.name, { inputSchema: block.inputSchema, block }])) as never,
    views: { list, one, content, search },
  })({ id: "artifacts" });
}
