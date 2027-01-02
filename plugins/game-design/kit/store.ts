/** Where games live: one record per game, and one per build for its code. Both belong to one user. */
import { defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Edit, type Game, MOST, Refused, type Summary, summaryOf } from "../ui/rules";

export const id = z.string().regex(/^[\w-]{1,60}$/);
const values = z.record(z.array(z.number()).max(MOST.list));
const sectionSchema = z.object({ id, title: z.string(), text: z.string(), ahead: z.boolean(), gone: z.boolean() });
const dialSchema = z.object({
  key: z.string(),
  name: z.string(),
  unit: z.string(),
  min: z.number(),
  max: z.number(),
  step: z.number(),
  values: z.array(z.number()),
  labels: z.array(z.string()),
  round: z.boolean(),
});
const changes = z.object({ values, sections: z.array(sectionSchema).nullable() });
const played = { version: id, seconds: z.number().min(0).max(86_400), won: z.boolean(), score: z.number().nullable(), values };
const noted = { id, version: id, text: z.string(), values, seconds: z.number().min(0).nullable() };

/** A game as it is stored. Checked against the rules' `Game`, so the two can't drift apart. */
export const gameSchema = z.object({
  id,
  title: z.string(),
  idea: z.string(),
  sample: z.boolean(),
  versions: z.array(
    z.object({
      id,
      number: z.number(),
      from: id.nullable(),
      ask: z.string(),
      state: z.enum(["building", "ready", "failed"]),
      title: z.string(),
      code: z.string(),
      controls: z.string(),
      sections: z.array(sectionSchema),
      dials: z.array(dialSchema),
      changes,
      brief: changes,
      byHand: z.array(z.string()),
      trouble: z.string(),
      why: z.string(),
      conversation: z.string(),
      since: z.number(),
    }),
  ),
  notes: z.array(z.object({ ...noted, at: z.number() })),
  plays: z.array(z.object({ ...played, at: z.number() })),
  chat: z.string().optional(),
  open: id.optional(),
  at: z.number(),
  rev: z.number(),
}) satisfies z.ZodType<Game>;
export const secret = z.string().regex(/^[a-f0-9]{16,40}$/);
/** The edits a screen may send. Finishing a build is the maker's alone. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("tune"), version: id, values: z.record(z.array(z.number()).max(MOST.list).nullable()) }),
  z.object({ do: z.literal("write"), version: id, sections: z.array(sectionSchema).max(MOST.sections).nullable() }),
  z.object({ do: z.literal("rule"), version: id, id, next: sectionSchema.nullable(), was: z.string().max(2_000).nullable() }),
  z.object({ do: z.literal("save"), version: id, id, title: z.string() }),
  z.object({ do: z.literal("build"), id, from: id, ask: z.string() }),
  z.object({ do: z.literal("retry"), id }),
  z.object({ do: z.literal("talk"), secret }),
  z.object({ do: z.literal("look"), version: id }),
  z.object({ do: z.literal("drop"), id }),
  z.object({ do: z.literal("note"), ...noted }),
  z.object({ do: z.literal("unnote"), id }),
  z.object({ do: z.literal("play"), ...played }),
  z.object({ do: z.literal("trouble"), version: id, text: z.string().max(400) }),
  z.object({ do: z.literal("rename"), title: z.string(), version: id, name: z.string() }),
  z.object({ do: z.literal("unreached"), id }),
  z.object({ do: z.literal("stopped"), id }),
]) satisfies z.ZodType<Edit>;

/** What every block that reads or changes a game declares. Read one game, or one build's code, at a time. */
export const resources = {
  gameDesigns: defineResourceCollection({ pattern: "game-design/games/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: gameSchema }),
  gameDesignCode: defineResourceCollection({ pattern: "game-design/code/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: z.object({ code: z.string() }) }),
} as const;

interface Kept<T> {
  getOptional(key: string): Promise<{ readonly state: T } | undefined>;
  create(key: string, state: T): Promise<unknown>;
  upsert(key: string, state: Partial<T>): Promise<unknown>;
  delete(key: string): Promise<void>;
  list(): Promise<readonly { readonly state: T }[]>;
}
// The context a tool gets isn't typed by the resources it declares, so the cast is here once.
const kept = (ctx: BlockContext) => ctx.resources as unknown as { gameDesigns: Kept<Game>; gameDesignCode: Kept<{ code: string }> };

export const readGame = async (ctx: BlockContext, game: string): Promise<Game | undefined> => (await kept(ctx).gameDesigns.getOptional(game))?.state;
/** Every game in a few words each, the last touched first. */
export const listGames = async (ctx: BlockContext): Promise<readonly Summary[]> => (await kept(ctx).gameDesigns.list()).map(({ state }) => summaryOf(state, Date.now())).sort((a, b) => b.at - a.at);
export const readGames = async (ctx: BlockContext): Promise<readonly Game[]> => (await kept(ctx).gameDesigns.list()).map(({ state }) => state);
export const readCode = async (ctx: BlockContext, code: string): Promise<string | undefined> => (await kept(ctx).gameDesignCode.getOptional(code))?.state.code;
export const deleteCode = (ctx: BlockContext, code: string): Promise<void> => kept(ctx).gameDesignCode.delete(code);
export const writeCode = (ctx: BlockContext, code: string, text: string): Promise<unknown> => kept(ctx).gameDesignCode.upsert(code, { code: text });

export async function addGame(ctx: BlockContext, game: Game): Promise<void> {
  if ((await kept(ctx).gameDesigns.list()).length >= MOST.games) throw new Refused(`There is space for ${MOST.games} games. Delete one first.`);
  await kept(ctx).gameDesigns.create(game.id, game);
}

/** Make the edits `plan` asks for on the game as it is now, in one step, all or none. A refusal comes back in words. */
export async function editGame(ctx: BlockContext, game: string, plan: (now: Game) => readonly Edit[]): Promise<{ game: Game | null; refused?: string }> {
  // A build can land while the user tunes, and the write alone gives up after three tries.
  return retryOnConflict(async () => {
    const ref = await kept(ctx).gameDesigns.getOptional(game);
    if (ref === undefined) return { game: null, refused: "That game isn't there any more." };
    return (await updateStateWith(ref as never, (now: Game) => {
      try {
        const next = apply(now, plan(now), Date.now());
        return { state: next, result: { game: next } } as never;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { state: now, result: { game: now, refused: error.message } } as never;
      }
    })) as { game: Game; refused?: string };
  });
}

/** Delete the code none of `versions` plays any more. */
export async function dropCode(ctx: BlockContext, had: Game, versions: Game["versions"]): Promise<void> {
  const left = new Set(versions.map((one) => one.code));
  for (const code of new Set(had.versions.map((one) => one.code))) if (code !== "" && !left.has(code)) await kept(ctx).gameDesignCode.delete(code);
}
export async function dropGame(ctx: BlockContext, id: string): Promise<void> {
  const game = await readGame(ctx, id);
  if (game === undefined) return;
  await kept(ctx).gameDesigns.delete(id);
  await dropCode(ctx, game, []);
}
