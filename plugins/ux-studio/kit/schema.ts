/** The shapes UX Studio stores and is sent. Their types are the rules' own, which `satisfies` holds them to. */
import { z } from "zod";
import type { Brainstorm, Line } from "../ui/rules";

export const id = z.string().regex(/^[\w-]{1,80}$/);
export const sizeSchema = z.enum(["desktop", "phone"]);
const screen = z.object({ id, label: z.string(), at: z.number(), size: sizeSchema, width: z.number(), height: z.number(), url: z.string().nullable(), copied: z.boolean(), fresh: z.boolean().default(false) });
const idea = z.object({ id, screen: id, title: z.string(), why: z.string(), changes: z.array(z.string()), effort: z.enum(["small", "medium", "large"]), width: z.number(), height: z.number(), noPicture: z.string().nullable(), broke: z.string().nullable().default(null) });
export const filedSchema = z.object({ sessionId: z.string().min(1).max(200), taskId: z.string().min(1).max(200) });
const round = z.object({
  n: z.number(),
  at: z.number(),
  note: z.string(),
  from: z.string().nullable(),
  works: z.boolean().default(false),
  screens: z.array(id),
  key: z.string(),
  coder: z.string().nullable(),
  task: filedSchema.nullable(),
  ideas: z.array(idea),
  failed: z.string().nullable(),
  endedAt: z.number().nullable(),
});
const build = z.object({ id, at: z.number(), ideas: z.array(id), note: z.string(), coder: z.string(), failed: z.string().nullable() });
export const brainstormSchema = z.object({
  id,
  title: z.string(),
  wish: z.string(),
  by: z.enum(["user", "teammate"]),
  at: z.number(),
  rev: z.number(),
  screens: z.array(screen),
  given: z.array(screen).default([]),
  chat: z.string().nullable().default(null),
  rounds: z.array(round),
  builds: z.array(build),
  chosen: z.array(id),
  seen: z.number(),
  archived: z.boolean().default(false),
  sample: z.boolean(),
}) satisfies z.ZodType<Brainstorm, z.ZodTypeDef, unknown>;
const line = z.object({
  id,
  title: z.string(),
  at: z.number(),
  rev: z.number(),
  by: z.enum(["user", "teammate"]),
  screen: z.string().nullable(),
  size: sizeSchema,
  ideas: z.number(),
  rounds: z.number(),
  builds: z.number(),
  drawing: z.boolean(),
  unseen: z.boolean(),
  archived: z.boolean().optional(),
  sample: z.boolean(),
}) satisfies z.ZodType<Line, z.ZodTypeDef, unknown>;
export const listSchema = z.object({ brainstorms: z.array(line) });

/** Images the user gave, as base64 PNG, JPEG or WebP. */
export const imagesSchema = z.object({ from: z.literal("images"), images: z.array(z.object({ name: z.string().max(200), base64: z.string().max(9_000_000), width: z.number().int().min(1).max(10_000), height: z.number().int().min(1).max(20_000) })).min(1).max(4) });
/** What a brainstorm looks at: the running app, or images. */
export const sourceSchema = z.discriminatedUnion("from", [z.object({ from: z.literal("app"), address: z.string().min(1).max(2_000), size: sizeSchema }), imagesSchema]);
export type Source = z.infer<typeof sourceSchema>;
/** What a brainstorm begins from. `new`: nothing, as its screen doesn't exist yet. */
export const startSchema = z.union([sourceSchema, z.object({ from: z.literal("new"), size: sizeSchema })]);
export type Start = z.infer<typeof startSchema>;
