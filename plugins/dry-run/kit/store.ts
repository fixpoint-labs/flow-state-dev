/** Where the plan lives: one record per user, shared by the screens and the calls that check it. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Edit, NO_PLAN, type Plan, Refused } from "../ui/rules";

const id = z.string().max(80);
const step = z.object({ id, text: z.string(), who: z.string(), change: z.enum(["added", "moved"]).nullable().default(null) });
const gap = z.object({
  id,
  step: id,
  kind: z.enum(["stops", "confirm"]),
  who: z.string(),
  what: z.string(),
  task: z.string(),
  why: z.string(),
  later: id.nullable().default(null),
  after: id.nullable().default(null),
  state: z.enum(["open", "planned", "settled", "dismissed"]),
  fix: z.object({ step: id, before: id.nullable().default(null) }).nullable().default(null),
});

/** The plan as it is stored. Its type is the rules' `Plan`. */
export const planSchema = z.object({
  id,
  title: z.string(),
  text: z.string(),
  phase: z.enum(["none", "reading", "checking", "checked", "unread"]),
  problem: z.string(),
  model: z.string(),
  run: z.string(),
  since: z.number(),
  background: z.array(z.string()),
  steps: z.array(step),
  gaps: z.array(gap),
  changed: z.boolean(),
  version: z.number(),
});

/** What a block that reads or changes the plan declares. */
export const resources = {
  dryRun: defineResource({ scope: "user", flowIsolation: false, stateSchema: planSchema, default: NO_PLAN as z.infer<typeof planSchema> }),
} as const;

// A block's context isn't typed by the resources it declares, so the cast is here once.
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { dryRun: { readonly state: Plan } }).dryRun;
export const readPlan = (ctx: BlockContext): Plan => refOf(ctx).state;

export interface Changed {
  readonly plan: Plan;
  readonly refused?: string;
}
/** Make `edit` on the plan as it is now, in one step. A refusal comes back in words. */
export async function change(ctx: BlockContext, edit: Edit, now = Date.now()): Promise<Changed> {
  const next = (held: Plan) => {
    try {
      const plan = apply(held, edit, now);
      return { state: plan, result: { plan } } as never;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: held, result: { plan: held, refused: error.message } } as never;
    }
  };
  // A write alone gives up after three tries.
  return (await retryOnConflict(() => updateStateWith(refOf(ctx) as never, next))) as Changed;
}
