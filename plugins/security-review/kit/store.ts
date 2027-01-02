/** Where the register lives: the findings, and a fingerprint of every file a review has read. One of each per user and folder. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Choices, guardOf, isIn, NO_REGISTER, Refused, type Register, type Seen, SEVERITIES, type Work } from "../ui/rules";
import { type Areas, areasOf } from "./areas";
import { keyFiles, lineOf, type Listed, listSource, projectFolder, sourceOf } from "./files";

const id = z.string().min(1).max(60);
export const severity = z.enum(SEVERITIES as ["high", "medium", "low"]);
export const probe = z.object({ path: z.string().max(300), param: z.string().max(60) });
export const is = z.enum(["real", "not", "accepted", "fixed", "open"]);
const quote = z.object({ path: z.string(), quote: z.string() }).nullable().default(null);
export const sent = z.object({ request: z.string(), answer: z.string(), result: z.enum(["yes", "no", "unclear"]), says: z.string(), chosen: z.boolean().optional() }).nullable().default(null);
const read = z.object({ result: z.enum(["open", "fixed", "unsure"]), says: z.string(), guard: quote }).nullable().default(null);
const entry = z.discriminatedUnion("do", [
  z.object({ do: z.literal("decided"), at: z.number(), is, why: z.string(), hash: z.string() }),
  z.object({ do: z.literal("tested"), at: z.number(), hash: z.string(), changed: z.boolean(), sent, read }),
  z.object({ do: z.literal("again"), at: z.number(), hash: z.string() }),
  z.object({ do: z.literal("handed"), at: z.number(), task: z.string() }),
]);
const finding = z.object({
  id,
  n: z.number(),
  check: z.string(),
  title: z.string(),
  severity,
  why: z.string(),
  steps: z.array(z.string()),
  fix: z.string(),
  path: z.string(),
  quote: z.string(),
  hash: z.string(),
  mark: z.string(),
  at: z.number(),
  by: z.string(),
  second: z.object({ by: z.string(), says: z.enum(["holds", "wrong", "unsure"]), why: z.string(), guard: quote }).nullable().default(null),
  probe: probe.nullable().default(null),
  route: probe.nullable().default(null),
  log: z.array(entry),
});
const review = z.object({
  run: id,
  at: z.number(),
  ended: z.number().nullable().default(null),
  reader: z.string(),
  second: z.string(),
  files: z.number(),
  done: z.number(),
  failed: z.array(z.object({ path: z.string(), why: z.string() })),
  dropped: z.number(),
  full: z.number(),
  found: z.number(),
  note: z.string().default(""),
  left: z.array(z.string()).default([]),
  compare: z
    .object({
      mine: z.array(z.string()),
      theirs: z.array(z.string()),
      said: z.array(z.object({ id: z.string(), by: z.string(), says: z.enum(["holds", "wrong", "unsure"]), why: z.string() })),
      missed: z.tuple([z.number(), z.number()]),
    })
    .nullable()
    .default(null),
});
export const registerSchema = z.object({
  review: review.nullable().default(null),
  reviews: z.array(review.extend({ failed: z.number() })).default([]),
  findings: z.array(finding),
  next: z.number(),
  app: z.string().nullable().default(null),
  areas: z.record(z.boolean()).default({}),
  version: z.number(),
});
const filesSchema = z.object({ files: z.record(z.object({ hash: z.string(), at: z.number(), /** Read with special instructions. */ told: z.boolean().optional() })) });
type Files = z.infer<typeof filesSchema>;

export const resources = {
  securityReview: defineResource({ ref: "security-review/reviews", scope: "user", flowIsolation: false, stateSchema: registerSchema, default: NO_REGISTER as z.infer<typeof registerSchema> }),
  securityReviewFiles: defineResource({ ref: "security-review/files", scope: "user", flowIsolation: false, stateSchema: filesSchema, default: { files: {} } as Files }),
} as const;

const refs = (ctx: BlockContext) => ctx.resources as unknown as { securityReview: { readonly state: Register }; securityReviewFiles: { readonly state: Files } };
export const readRegister = (ctx: BlockContext): Register => refs(ctx).securityReview.state;
export const readFiles = (ctx: BlockContext): Files["files"] => refs(ctx).securityReviewFiles.state.files;
/** One step on a record as it is now. Several files are read at once, and a write alone gives up after three tries. */
const step = async <S, T>(ref: { readonly state: S }, next: (now: S) => { state: S; result: T }): Promise<T> => (await retryOnConflict(() => updateStateWith(ref as never, next as never))) as T;

/** Do `work` on the register as it is now. A refusal comes back in words. */
export const change = (ctx: BlockContext, work: Work): Promise<{ register: Register; refused?: string }> =>
  step<Register, { register: Register; refused?: string }>(refs(ctx).securityReview, (now) => {
    try {
      const register = apply(now, work, Date.now());
      return { state: register, result: { register } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: now, result: { register: now, refused: error.message } };
    }
  });
/** The register as it is now, whatever this long-running request read before. */
export const freshRegister = (ctx: BlockContext): Promise<Register> => step(refs(ctx).securityReview, (now: Register) => ({ state: now, result: now }));
/** Put on record that these files were read as they were then, and whether with special instructions. */
export const markRead = (ctx: BlockContext, read: Readonly<Record<string, string>>, told: boolean): Promise<null> =>
  step(refs(ctx).securityReviewFiles, (now: Files) => ({ state: { files: { ...now.files, ...Object.fromEntries(Object.entries(read).map(([path, hash]) => [path, { hash, at: Date.now(), ...(told ? { told } : {}) }])) } }, result: null }));
/** Take files off that record, so they are due: these, or all of them. */
export const forgetFiles = (ctx: BlockContext, paths?: readonly string[]): Promise<null> =>
{
  const gone = new Set(paths);
  return step(refs(ctx).securityReviewFiles, (now: Files) => ({ state: { files: paths === undefined ? {} : Object.fromEntries(Object.entries(now.files).filter(([path]) => !gone.has(path))) }, result: null }));
};

/** What stands in for the fingerprint of a key file, which is never opened. */
export const HERE = "here";
export const GONE = "gone";
export const seenSchema = z.record(z.object({ line: z.number().nullable().default(null), hash: z.string(), guard: z.boolean().nullable().default(null), out: z.boolean().optional() }));
/** What the project's files say now about each finding. */
export async function look(ctx: BlockContext, register: Register): Promise<Record<string, Seen>> {
  if (register.findings.length === 0) return {};
  const root = projectFolder(ctx);
  // Which folders there are changes seldom, and this is asked every few seconds.
  const within = await scopeOf(ctx, root, 60_000);
  const text = (path: string) => sourceOf(root, path).catch(() => ({ text: "", hash: "" }));
  const one = async (item: Register["findings"][number]): Promise<Seen> => {
    if (item.quote === "") return { line: null, hash: (await keyFiles(root)).includes(item.path) ? HERE : GONE, guard: null };
    const file = await text(item.path);
    const guard = guardOf(item);
    return { line: lineOf(file.text, item.quote), hash: file.hash, guard: guard === null ? null : lineOf((await text(guard.path)).text, guard.quote) !== null };
  };
  return Object.fromEntries(await Promise.all(register.findings.map(async (item) => [item.id, { ...(await one(item)), ...(within.has(item.path, register.areas) ? {} : { out: true }) }] as const)));
}

export interface Scope extends Areas {
  readonly listed: Listed;
  /** Whether a path is in an area that is tested, as the user has it ticked. */
  readonly has: (path: string, choices?: Choices) => boolean;
}
export async function scopeOf(ctx: BlockContext, root: string, age?: number): Promise<Scope> {
  const listed = await listSource(root, age);
  const areas = areasOf(listed);
  const now = readRegister(ctx).areas;
  const has = (path: string, choices: Choices = now) => {
    const area = areas.of(path);
    return area === undefined || isIn(area, choices);
  };
  return { ...areas, listed, has };
}
