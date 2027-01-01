/** Where the watch is kept: one record per user that the screens read, and each page's text apart from it. */
import { defineResource, defineResourceCollection } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Act, apply, compare, fit, keepEdits, KINDS, lostMost, lostPrices, NOTHING, type Outcome, Refused, tellingLines, countWords, type Watch } from "../ui/rules";
import type { Read } from "./page";

const lines = z.array(z.string());
export const readingSchema = z.object({ headline: z.string(), matters: z.boolean(), why: z.string(), kind: z.enum(KINDS), response: z.string() });
const editSchema = z.object({ before: lines, after: lines, above: z.string(), below: z.string(), cut: z.object({ before: z.number(), after: z.number() }) });
const changeBase = { id: z.string(), page: z.string(), at: z.number(), since: z.number(), edits: z.array(editSchema), more: z.number() };
const smallBase = { at: z.number(), before: z.string(), after: z.string(), why: z.string() };
export const watchSchema = z.object({
  pages: z.array(
    z.object({
      id: z.string(),
      rival: z.string(),
      url: z.string(),
      added: z.number(),
      words: z.number(),
      readAt: z.number(),
      triedAt: z.number(),
      tries: z.number(),
      trouble: z.object({ kind: z.enum(["failed", "gone", "moved"]), said: z.string(), since: z.number() }).nullable(),
      facts: lines,
    }),
  ),
  changes: z.array(
    z.object({
      ...changeBase,
      rival: z.string(),
      url: z.string(),
      reading: readingSchema.nullable(),
      tries: z.number(),
      seen: z.boolean(),
      handover: z
        .object({ state: z.enum(["sending", "sent", "answered", "failed"]), to: z.string(), name: z.string(), request: z.string(), at: z.number(), flow: z.string(), sessionId: z.string(), requestId: z.string(), answer: z.string() })
        .nullable(),
    }),
  ),
  small: z.array(z.object({ ...smallBase, rival: z.string() })),
  about: z.string(),
  timeZone: z.string(),
  paused: z.boolean(),
  checking: z.number(),
  version: z.number(),
});

const outcomeSchema = z.object({ kind: z.literal("read"), words: z.number(), facts: lines, change: z.object(changeBase).nullable(), small: z.array(z.object(smallBase)) });
/** A page's text as last read. `last` is what that reading came to, kept until the record has it. */
const textSchema = z.object({
  lines,
  readAt: z.number(),
  version: z.number(),
  comings: z.record(z.string(), z.number()),
  last: outcomeSchema.nullable(),
  /** A reading that lost most of the text, until the user says whether it is right. */
  doubted: lines.nullable(),
  /** Where the text was read, and where the doubted one was. */
  where: z.string().nullable().default(null),
  doubtedWhere: z.string().nullable().default(null),
  /** The headings of the text, and of the doubted one while there is one. */
  headings: lines.default([]),
});
type Text = z.infer<typeof textSchema>;

/** One record per user, and the text of each page in it. */
export const resources = {
  rivalWatch: defineResource({ ref: "rival-watch/pages", scope: "user", flowIsolation: false, stateSchema: watchSchema, default: NOTHING as z.infer<typeof watchSchema> }),
  rivalWatchText: defineResourceCollection({ scope: "user", flowIsolation: false, pattern: "rival-watch/texts/*", stateSchema: textSchema }),
} as const;

interface Ref<T> {
  readonly state: T;
}
// The context a block gets isn't typed by the resources it declares, so the cast is here once.
const held = (ctx: BlockContext) =>
  ctx.resources as unknown as {
    rivalWatch: Ref<Watch>;
    rivalWatchText: { getOptional(key: string): Promise<Ref<Text> | undefined>; create(key: string, state: Text, options: { replace: true }): Promise<unknown>; delete(key: string): Promise<unknown> };
  };

/** Change `ref` in one step. A check, a handover and the user can write at once, and the write alone gives up after three tries. */
const update = <T, R>(ref: Ref<T>, next: (now: T) => { state: T; result: R }): Promise<R> => retryOnConflict(() => updateStateWith(ref as never, next as never)) as Promise<R>;

/** The record as it is now. */
export const readWatch = (ctx: BlockContext): Watch => held(ctx).rivalWatch.state;

/** What an action answers: the record after it, so the window that made it needn't wait for its next read. */
export const changedSchema = z.object({ watch: watchSchema, refused: z.string().optional() });
export interface Changed {
  readonly watch: Watch;
  readonly refused?: string;
}
/** Do `act` to the record as it is now, in one step. A refusal comes back in words. */
export async function change(ctx: BlockContext, act: Act, now = Date.now()): Promise<Changed> {
  return update(held(ctx).rivalWatch, (watch): { state: Watch; result: Changed } => {
    try {
      const after = apply(watch, act, now);
      return { state: after, result: { watch: after } };
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: watch, result: { watch, refused: error.message } };
    }
  });
}

/** Keep `page`'s first text. */
export const startText = (ctx: BlockContext, page: string, read: Read, now: number) =>
  held(ctx).rivalWatchText.create(page, { lines: read.lines, readAt: now, version: 1, comings: {}, last: null, doubted: null, where: read.where, doubtedWhere: null, headings: read.headings }, { replace: true });
export const dropText = (ctx: BlockContext, page: string) => held(ctx).rivalWatchText.delete(page);

/** What a new reading of `text` comes to, and the text to keep. */
function settle(text: Text, page: string, { lines: read, where, heading, headings }: Omit<Read, "where"> & { where: string | null }, now: number): { text: Text; outcome: Outcome } {
  const found = compare(text.lines, read, text.comings, [...text.headings, ...headings]);
  const version = text.version + 1;
  const kept = keepEdits(found.edits);
  const last = {
    kind: "read" as const,
    words: countWords(read),
    facts: tellingLines(read, heading, headings),
    change: kept.edits.length === 0 ? null : { id: `${page}-${version}`, page, at: now, since: text.readAt, ...kept },
    small: found.small.slice(0, 12).map((one) => ({ ...one, at: now })),
  };
  return { text: { lines: [...read], readAt: now, version, comings: { ...found.comings }, last: last as Text["last"], doubted: null, where, doubtedWhere: null, headings }, outcome: last };
}

/**
 * Keep a new reading of `page` and say what it came to. The comparison and the new text land in one
 * step, so of two checks at once only one finds the change.
 */
export async function keepReading(ctx: BlockContext, page: string, read: Read | "doubted", now: number): Promise<Outcome | undefined> {
  const ref = await held(ctx).rivalWatchText.getOptional(page);
  if (ref === undefined) return undefined;
  return update(ref, (text): { state: Text; result: Outcome | undefined } => {
    if (read === "doubted") {
      if (text.doubted === null) return { state: text, result: undefined };
      const { text: next, outcome } = settle(text, page, { lines: text.doubted, where: text.doubtedWhere, heading: undefined, headings: text.headings }, now);
      return { state: next, result: outcome };
    }
    const moved = text.where !== null && text.where !== read.where;
    const short = lostMost(text.lines, read.lines);
    if (moved || short || lostPrices(text.lines, read.lines)) {
      const outcome: Outcome = moved
        ? { kind: "trouble", trouble: { kind: "moved", said: `This address now leads to another page: ${fit(read.where, 120)}.` } }
        : { kind: "trouble", trouble: { kind: "gone", said: short ? "Most of this page's text is gone. It may be an error page, or they may have cut it." : "This page's text has no prices any more. A script may fill them in now, which can't be read here, or they may have taken them off." } };
      return { state: { ...text, doubted: read.lines, doubtedWhere: read.where, headings: [...new Set([...text.headings, ...read.headings])].slice(-400) }, result: outcome };
    }
    const { text: next, outcome } = settle(text, page, read, now);
    return { state: next, result: outcome };
  });
}

/** A change found by a check that was cut off before the record had it. */
export async function leftBehind(ctx: BlockContext, page: string): Promise<Outcome | undefined> {
  const last = (await held(ctx).rivalWatchText.getOptional(page))?.state.last;
  const change = last?.change;
  return last == null || change == null || readWatch(ctx).changes.some((one) => one.id === change.id) ? undefined : last;
}
