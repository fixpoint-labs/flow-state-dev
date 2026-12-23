/** The plugin's flow: the views its screens read, and the actions they run. */
import { defineFlow, defineView, handler } from "@flow-state-dev/core";
import { z } from "zod";
import { begin, Refused, type Game } from "../ui/rules";
import { sample } from "./sample";
import { addGame, dropCode, dropGame, editGame, editSchema, gameSchema, id, listGames, readCode, readGame, resources, writeCode } from "./store";

const answer = z.object({ game: gameSchema.nullable(), refused: z.string().optional() });

const start = handler({
  name: "start",
  inputSchema: z.object({ id, idea: z.string(), version: z.object({ id, conversation: id }) }),
  outputSchema: answer,
  resources,
  execute: async (input, ctx) => added(ctx, () => begin(input.id, input.idea, input.version, Date.now())),
});
const loadSample = handler({
  name: "loadSample",
  inputSchema: z.object({}),
  outputSchema: answer,
  resources,
  execute: async (_input, ctx) => {
    const { game, codes } = sample(Date.now());
    const there = await readGame(ctx, game.id);
    if (there !== undefined) return { game: there } as never;
    for (const [key, code] of Object.entries(codes)) await writeCode(ctx, key, code);
    return added(ctx, () => game);
  },
});
async function added(ctx: Parameters<typeof addGame>[0], make: () => Game): Promise<never> {
  try {
    const game = make();
    await addGame(ctx, game);
    return { game } as never;
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { game: null, refused: error.message } as never;
  }
}
const edit = handler({
  name: "edit",
  inputSchema: z.object({ game: id, edits: z.array(editSchema).min(1).max(8) }),
  // The game after the edit, so the window that made it needn't wait for its next read.
  outputSchema: answer,
  resources,
  execute: async (input, ctx) => {
    const before = await readGame(ctx, input.game);
    const done = await editGame(ctx, input.game, () => input.edits);
    if (before !== undefined && done.game !== null && done.refused === undefined && input.edits.some((one) => one.do === "drop")) await dropCode(ctx, before, done.game.versions);
    return done as never;
  },
});
const remove = handler({
  name: "remove",
  inputSchema: z.object({ game: id }),
  outputSchema: z.object({ ok: z.boolean() }),
  resources,
  execute: async (input, ctx) => {
    await dropGame(ctx, input.game);
    return { ok: true };
  },
});

const games = defineView({
  scope: "user",
  description: "The user's games, in a few words each.",
  block: handler({
    name: "games",
    inputSchema: z.object({}),
    outputSchema: z.object({ games: z.array(z.object({ id: z.string(), title: z.string(), sample: z.boolean(), versions: z.number(), building: z.boolean(), plays: z.number(), at: z.number() })) }),
    resources,
    execute: async (_input, ctx) => ({ games: [...(await listGames(ctx))] }),
  }),
});
const game = defineView({
  scope: "user",
  description: "One game: its versions, notes and plays, without the code.",
  block: handler({
    name: "game",
    inputSchema: z.object({ id: z.string() }),
    // The server's clock, which says how long a build has run.
    outputSchema: z.object({ game: gameSchema.nullable(), now: z.number() }),
    resources,
    execute: async (input, ctx) => ({ game: (await readGame(ctx, input.id)) ?? null, now: Date.now() }) as never,
  }),
});
const code = defineView({
  scope: "user",
  description: "One build's code. It never changes.",
  block: handler({
    name: "code",
    inputSchema: z.object({ id: z.string() }),
    outputSchema: z.object({ code: z.string().nullable() }),
    resources,
    execute: async (input, ctx) => ({ code: (await readCode(ctx, input.id)) ?? null }),
  }),
});

export const createFlow = () =>
  defineFlow({
    kind: "game-design",
    actions: {
      start: { inputSchema: start.inputSchema, block: start },
      loadSample: { inputSchema: loadSample.inputSchema, block: loadSample },
      edit: { inputSchema: edit.inputSchema, block: edit },
      remove: { inputSchema: remove.inputSchema, block: remove },
    } as never,
    views: { games, game, code },
  })({ id: "game-design" });
