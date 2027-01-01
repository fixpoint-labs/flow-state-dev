/** Where Voice Print keeps things: the voice every writing teammate reads, and the drafts only the screens do. One of each per user. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type Drafts, LONGEST, MOST, NO_DRAFTS, NO_VOICE, Refused, type Voice } from "../ui/rules";

const proof = z.object({ from: z.enum(["edit", "writing"]), draft: z.string().max(80), title: z.string().max(80), edit: z.number(), before: z.string().max(LONGEST.quote), after: z.string().max(LONGEST.quote) });
export const ruleSchema = z.object({ id: z.string().min(1).max(40), text: z.string().max(LONGEST.rule), learned: z.string().max(LONGEST.rule).nullable().default(null), on: z.boolean(), typed: z.boolean().optional(), proofs: z.array(proof).max(MOST.proofs) });
export const voiceSchema = z.object({ rules: z.array(ruleSchema), dropped: z.array(z.string()), writers: z.array(z.string()), cleared: z.number(), version: z.number() });
export const draftSchema = z.object({
  id: z.string(),
  title: z.string(),
  ask: z.string(),
  by: z.string(),
  turn: z.object({ flow: z.string(), request: z.string() }).nullable().default(null),
  state: z.enum(["writing", "ready", "done"]),
  problem: z.string().nullable().default(null),
  rules: z.number().nullable().default(null),
  original: z.string(),
  final: z.string(),
  edits: z.number(),
  learning: z.enum(["no", "waiting", "reading", "read"]),
  readingSince: z.number(),
});
const draftsSchema = z.object({ drafts: z.array(draftSchema), version: z.number() });

/** What a teammate's turn loads: never the drafts' text. */
export const voiceResources = {
  voicePrint: defineResource({ ref: "voice-print/voice", scope: "user", flowIsolation: false, stateSchema: voiceSchema, default: NO_VOICE as z.infer<typeof voiceSchema> }),
} as const;
export const resources = {
  ...voiceResources,
  voicePrintDrafts: defineResource({ ref: "voice-print/drafts", scope: "user", flowIsolation: false, stateSchema: draftsSchema, default: NO_DRAFTS as z.infer<typeof draftsSchema> }),
} as const;

type Refs = { voicePrint: { readonly state: Voice }; voicePrintDrafts: { readonly state: Drafts } };
const refs = (ctx: BlockContext) => ctx.resources as unknown as Refs;
/** The rules and who follows them, as this turn loaded them. */
export const readVoice = (ctx: BlockContext): Voice => refs(ctx).voicePrint.state;
/** The drafts, as this turn loaded them. */
export const readDrafts = (ctx: BlockContext): Drafts => refs(ctx).voicePrintDrafts.state;

/** Change one record in one step, so two windows never lose each other's change, however busy it gets. A refusal is thrown, and nothing is stored. */
const change = <T extends object>(ref: unknown, next: (now: T) => T): Promise<T> =>
  retryOnConflict(
    () =>
      updateStateWith(ref as never, (now: T) => {
        const state = next(now);
        return { state, result: state } as never;
      }) as Promise<T>,
  );
/** Change the rules. Answers with what is stored now; a `Refused` is thrown, and nothing is stored. */
export const changeVoice = (ctx: BlockContext, next: (now: Voice) => Voice) => change(refs(ctx).voicePrint, next);
/** Change the drafts, in the same way. */
export const changeDrafts = (ctx: BlockContext, next: (now: Drafts) => Drafts) => change(refs(ctx).voicePrintDrafts, next);

/** Run `make`; a refusal comes back in words instead of failing the request. */
export async function told<T extends object>(make: () => Promise<T>): Promise<T | { refused: string }> {
  try {
    return await make();
  } catch (error) {
    if (!(error instanceof Refused)) throw error;
    return { refused: error.message };
  }
}
