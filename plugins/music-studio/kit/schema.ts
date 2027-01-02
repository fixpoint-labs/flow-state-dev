/** The shape of what is stored and sent. The rules over it are `ui/rules.ts`. */
import { z } from "zod";
import { MODELS, type ModelId, MOST } from "../ui/rules";

export const id = z.string().regex(/^[\w-]{1,80}$/);
export const modelSchema = z.enum(Object.keys(MODELS) as [ModelId, ...ModelId[]]);
/** Long enough for any text the rules then refuse in words. */
const text = z.string().max(5_000);
export const sectionSchema = z.object({ id: z.string().max(20), name: text, bars: z.number(), chords: text, feel: text, energy: z.number(), lyrics: text });
export const planSchema = z.object({ style: text, avoid: text, vocals: text, tempo: z.number(), beats: z.number(), key: z.string().max(40), sections: z.array(sectionSchema).max(60) });
export const takeSchema = z.object({
  id,
  n: z.number().int(),
  at: z.number(),
  model: modelSchema,
  part: z.string().nullable(),
  follows: z.boolean(),
  state: z.enum(["making", "ready", "failed"]),
  why: z.string(),
  seconds: z.number(),
  cost: z.number(),
  mediaType: z.string(),
  timed: z.boolean(),
  heard: z.boolean(),
  draft: z.boolean().default(false),
  plan: planSchema,
});
export const songSchema = z.object({
  id,
  title: z.string(),
  brief: z.string().max(MOST.brief),
  by: z.enum(["user", "teammate"]),
  at: z.number(),
  rev: z.number().int(),
  edition: z.number().int(),
  chat: z.string().nullable(),
  plan: planSchema.nullable(),
  past: z.array(planSchema),
  takes: z.array(takeSchema),
  best: z.string().nullable(),
  sample: z.boolean(),
});
export const lineSchema = z.object({ id, title: z.string(), at: z.number(), rev: z.number(), seconds: z.number(), takes: z.number(), making: z.boolean(), unheard: z.number(), sample: z.boolean(), shape: z.array(z.tuple([z.number(), z.number()])).optional(), play: z.string().nullable().optional() });
export const listSchema = z.object({ songs: z.array(lineSchema).default([]) });
