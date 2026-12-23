/** The shapes Draft Review stores and is sent. Their types are the rules' own, which `satisfies` holds them to. */
import { z } from "zod";
import { type Edit, MOST, type Review } from "../ui/rules";

export const id = z.string().regex(/^[\w-]{1,80}$/);
const change = z.object({ id: z.string(), before: z.string(), after: z.string(), on: z.array(z.string()), says: z.array(z.string()), mixed: z.boolean().default(false), yours: z.boolean(), out: z.boolean(), kept: z.boolean() });
const block = z.object({ id: z.string(), parts: z.array(z.union([z.string(), change])), gap: z.string(), next: z.string().nullable().default(null) });
const span = z.object({ block: z.string().max(80), from: z.number().int().min(0), last: z.string().max(80), to: z.number().int().min(0) });
const outcome = z.enum(["changed", "unchanged", "needs_info", "missing"]);
const comment = z.object({
  id: z.string(),
  version: z.number(),
  span: span.nullable().default(null),
  quote: z.string(),
  talk: z.array(z.object({ by: z.enum(["you", "reviser"]), text: z.string() })),
  state: z.enum(["draft", "sent", "answered", "accepted"]),
  outcome: outcome.nullable().default(null),
});
export const sourceSchema = z.object({ kind: z.string().min(1).max(40), id: z.string().min(1).max(200) });
const source = sourceSchema.nullable().default(null);
export const reviewSchema = z.object({
  id: z.string(),
  title: z.string(),
  by: z.string(),
  source,
  brief: z.string(),
  versions: z.array(z.object({ n: z.number(), at: z.number(), blocks: z.array(block) })),
  comments: z.array(comment),
  waiting: z.object({ round: z.string(), request: z.string(), since: z.number() }).nullable().default(null),
  trouble: z.string().nullable().default(null),
  approved: z.object({ n: z.number(), at: z.number() }).nullable().default(null),
  at: z.number(),
  rev: z.number(),
}) satisfies z.ZodType<Review, z.ZodTypeDef, unknown>;
const line = z.object({
  id: z.string(),
  title: z.string(),
  by: z.string(),
  source,
  version: z.number(),
  approved: z.number().nullable().default(null),
  waiting: z.boolean(),
  trouble: z.boolean(),
  drafts: z.number(),
  answers: z.number(),
  unasked: z.number(),
  at: z.number(),
  rev: z.number(),
});
export const listSchema = z.object({ reviews: z.array(line) });

export const openInput = z.object({
  id: id.optional(),
  title: z.string().max(400).optional(),
  text: z.string().max(1_000_000),
  by: z.string().max(200).optional(),
  brief: z.string().max(200_000).optional(),
  source: sourceSchema.optional(),
});
/** More comments or changes than one document can hold. */
const MANY = 20_000;
const words = z.string().max(MOST.comment * 2);
export const editSchema = z.discriminatedUnion("do", [
  z.object({ do: z.literal("comment"), id, version: z.number(), span: span.nullable(), text: words }),
  z.object({ do: z.literal("reword"), id, text: words }),
  z.object({ do: z.literal("discard"), id }),
  z.object({ do: z.literal("accept"), ids: z.array(id).max(MANY), on: z.boolean() }),
  z.object({ do: z.literal("reply"), id, text: words }),
  z.object({ do: z.literal("undo"), changes: z.array(id).min(1).max(MANY), on: z.boolean() }),
  z.object({ do: z.literal("keep"), change: id, on: z.boolean() }),
  z.object({ do: z.literal("rewrite"), version: z.number(), block: z.string().max(80), from: z.string().max(MOST.text * 2), text: z.string().max(MOST.text * 2) }),
  z.object({ do: z.literal("approve"), version: z.number(), text: z.string().max(MOST.text * 2) }),
  z.object({ do: z.literal("again") }),
  z.object({ do: z.literal("stopped"), round: id, why: z.string().max(400).nullable() }),
]) satisfies z.ZodType<Edit, z.ZodTypeDef, unknown>;
