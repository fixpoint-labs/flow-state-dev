/** Where the wall lives: one record per user for what hangs on it, and one per version for its code. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Edit, NO_WALL, Refused, type Wall } from "../ui/rules";

const id = z.string().regex(/^[\w-]{1,60}$/);
const by = z.enum(["essential", "guided", "detailed"]);
/** Who worded it from a conversation. Empty: the user. */
const writer = z.enum(["essential", "guided", "detailed", ""]);
const brief = z.object({ id, text: z.string(), needs: z.array(z.string()), details: z.string(), size: z.enum(["desktop", "phone"]), writer });
const mark = z.enum(["yes", "no", ""]);
const conversation = z.string().min(1).max(200);

/** The wall as it is stored. Its type is the rules' `Wall`. */
export const wallSchema = z.object({
  ideas: z.array(brief),
  versions: z.array(
    z.object({
      id,
      idea: id,
      number: z.number(),
      by,
      ask: z.string(),
      writer,
      error: z.string(),
      from: z.array(id),
      conversation: z.string(),
      state: z.enum(["building", "trying", "ready", "failed"]),
      take: z.number(),
      broke: z.string(),
      title: z.string(),
      note: z.string(),
      why: z.string(),
      since: z.number(),
      marks: z.array(mark),
      picked: z.boolean(),
      reason: z.string(),
      handed: z.string(),
      down: z.boolean(),
    }),
  ),
  rev: z.number(),
});

/** The edits a screen may send. Finishing a version is a builder's alone. */
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("start"), idea: brief, versions: z.array(z.object({ id, by, ask: z.string(), writer, error: z.string(), from: z.array(id).max(2), conversation })).min(1).max(3) }),
  z.object({ do: z.literal("retry"), id, conversation }),
  z.object({ do: z.literal("fail"), conversation, why: z.string() }),
  z.object({ do: z.literal("tried"), id, take: z.number().int().min(1), broke: z.string(), conversation }),
  z.object({ do: z.literal("mark"), id, need: z.number().int().min(0), as: mark }),
  z.object({ do: z.literal("pick"), id, on: z.boolean(), reason: z.string() }),
  z.object({ do: z.literal("hand"), id, to: z.string().min(1).max(80) }),
  z.object({ do: z.literal("down"), id, on: z.boolean() }),
  z.object({ do: z.literal("remove"), idea: id }),
]);

/** What a block that reads or changes the wall declares. */
export const resources = {
  prototypeWall: defineResource({ ref: "prototype-wall/wall", scope: "user", flowIsolation: false, stateSchema: wallSchema, default: NO_WALL as z.infer<typeof wallSchema> }),
} as const;
/** The same, with the versions' code. Read one version at a time. */
export const codeResources = {
  ...resources,
  prototypeCode: defineResourceCollection({ pattern: "prototype-wall/code/*", scope: "user", flowIsolation: false, prefetchMode: "lazy", stateSchema: z.object({ html: z.string() }) }),
} as const;

type Code = { readonly state: { readonly html: string } };
type Codes = {
  getOptional(key: string): Promise<Code | undefined>;
  upsert(key: string, state: { html: string }): Promise<unknown>;
  delete(key: string): Promise<void>;
};
// The context a tool gets isn't typed by the resources it declares, so the casts are here once.
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { prototypeWall: { readonly state: Wall } }).prototypeWall;
const codesOf = (ctx: BlockContext) => (ctx.resources as unknown as { prototypeCode: Codes }).prototypeCode;

/** The wall as it is now. */
export const readWall = (ctx: BlockContext): Wall => refOf(ctx).state;
/** A version's code, or nothing. */
export const readCode = async (ctx: BlockContext, version: string): Promise<string | undefined> => (await codesOf(ctx).getOptional(version))?.state.html;
export const writeCode = (ctx: BlockContext, version: string, html: string): Promise<unknown> => codesOf(ctx).upsert(version, { html });

/** Make the edits `plan` asks for on the wall as it is now, in one step, all or none. A refusal comes back in words. */
export async function editWall(ctx: BlockContext, plan: (now: Wall) => readonly Edit[]): Promise<{ wall: Wall; refused?: string }> {
  // Three builders pin at the same moment, and the write alone gives up after three tries. That would lose a finished prototype.
  return (await retryOnConflict(() =>
    updateStateWith(refOf(ctx) as never, (now: Wall) => {
      try {
        const wall = apply(now, plan(now), Date.now());
        return { state: wall, result: { wall } } as never;
      } catch (error) {
        if (!(error instanceof Refused)) throw error;
        return { state: now, result: { wall: now, refused: error.message } } as never;
      }
    }),
  )) as { wall: Wall; refused?: string };
}

/** Delete the code of the versions `before` had and `after` doesn't. */
export async function dropCode(ctx: BlockContext, before: Wall, after: Wall): Promise<void> {
  const left = new Set(after.versions.map((one) => one.id));
  for (const { id: gone, take } of before.versions) if (!left.has(gone) && take > 0) await codesOf(ctx).delete(gone);
}
