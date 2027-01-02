/** The stored state's shape. The rules over it are in `ui/rules.ts`, shared with the screens. */
import { z } from "zod";
import { AREA_KEYS, CAUSES, EMPTY, RULES, type State } from "../ui/rules";

const id = z.string().max(300);
const words = (most: number) => z.string().max(most);
const area = z.enum(AREA_KEYS as [(typeof AREA_KEYS)[number], ...typeof AREA_KEYS]);
export const areaOrOther = z.union([area, z.literal("other")]);
const rule = z.enum(Object.keys(RULES) as [keyof typeof RULES, ...(keyof typeof RULES)[]]);

export const signalSchema = z.object({ key: id, rule, area, at: z.number(), sessionId: id, worker: id, turn: id, taskId: id, title: words(200), detail: words(400) });
export const filedSchema = z.object({ taskId: id, sessionId: id, worker: id, at: z.number(), title: words(200), goal: words(400), after: words(400), said: words(400), status: words(40) });
export const evidenceSchema = z.object({ ref: z.string().max(10), at: z.number(), who: words(120), text: words(900) });
const stepSchema = z.object({ at: z.number(), who: z.string(), quote: z.string(), says: z.string(), wrong: z.boolean() });
export const causeSchema = z.enum(Object.keys(CAUSES) as [keyof typeof CAUSES, ...(keyof typeof CAUSES)[]]);
export const findingSchema = z.object({ summary: z.string(), steps: z.array(stepSchema), cause: causeSchema, why: z.string(), sure: z.enum(["high", "medium", "low"]), rule: z.string(), change: z.string(), files: z.array(z.string()).default([]) });
export const caseSchema = z.object({
  id, at: z.number(), area: areaOrOther, note: z.string(), sessionId: id, worker: id, turn: id, taskId: id, title: z.string(),
  state: z.enum(["looking", "found", "failed"]), since: z.number(), problem: z.string(), finding: findingSchema.nullable(), settled: z.boolean(),
  by: z.enum(["look", "analyst"]).default("look"),
  handed: z.array(z.object({ kind: z.enum(["issue", "fix"]), at: z.number(), to: id, sessionId: id, taskId: id })).default([]),
});
export const lineSchema = z.object({ id, at: z.number(), who: words(120), text: words(900) });
export const talkSchema = z.object({ sessionId: id, worker: id, title: words(200), at: z.number(), next: z.number(), lines: z.array(lineSchema.extend({ n: z.number() })) });
const fixSchema = z.object({ id, at: z.number(), caseId: id, area: areaOrOther, worker: id, text: z.string() });
export const reviewSchema = z.object({ needed: z.enum(["yes", "no", "unsure"]), why: z.string() });

export const stateSchema = z.object({
  signals: z.array(signalSchema).default([]),
  dismissed: z.array(z.string()).default([]),
  filed: z.array(filedSchema).default([]),
  reviews: z.record(reviewSchema).default({}),
  cases: z.array(caseSchema).default([]),
  fixes: z.array(fixSchema).default([]),
  read: z.record(z.number()).default({}),
  lookedAt: z.number().default(0),
  seenAt: z.number().default(0),
  sample: z.boolean().default(false),
});
export const parseState = (value: unknown): State => {
  const whole = stateSchema.safeParse(value);
  if (whole.success) return whole.data as State;
  // What can't be read is left out by itself: the next write puts this back, so all the rest must be in it.
  const { shape } = stateSchema;
  const kept = Object.entries((value ?? {}) as Record<string, unknown>).flatMap(([key, held]): [string, unknown][] => {
    const part = (shape as Record<string, z.ZodTypeAny>)[key];
    if (part === undefined) return [];
    const readable = (one: unknown, as: unknown) => part.safeParse(as).success && one !== undefined;
    const rest = Array.isArray(held) ? held.filter((one) => readable(one, [one])) : typeof held === "object" && held !== null ? Object.fromEntries(Object.entries(held).filter(([name, one]) => readable(one, { [name]: one }))) : held;
    return part.safeParse(rest).success ? [[key, rest]] : [];
  });
  const read = stateSchema.safeParse(Object.fromEntries(kept));
  return read.success ? (read.data as State) : EMPTY;
};
