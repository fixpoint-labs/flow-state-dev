/** Where the plan lives: one record per user, shared by the screens and the calls that act it out. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { apply, type Edit, NO_PLAN, type Plan, PROPS, Refused } from "../ui/rules";

const id = z.string().max(80);
const prop = z.enum(PROPS);
const stop = z.object({ kind: z.enum(["never", "later"]), role: id, what: z.string(), task: z.string(), later: id.nullable(), after: id.nullable() });

/** The plan as it is stored. Its type is the rules' `Plan`. */
export const planSchema = z.object({
  id,
  title: z.string(),
  text: z.string(),
  phase: z.enum(["none", "reading", "acting", "unread"]),
  problem: z.string(),
  model: z.string(),
  run: z.string(),
  since: z.number(),
  roles: z.array(z.object({ id, name: z.string(), prop })),
  steps: z.array(z.object({ id, text: z.string(), who: id, tells: z.array(id), named: z.boolean(), change: z.enum(["added", "moved"]).nullable() })),
  scenes: z.array(z.object({ step: id, state: z.enum(["waiting", "done", "failed"]), said: z.string(), stop: stop.nullable(), note: z.string(), page: z.string() })),
  facts: z.array(z.object({ step: id, role: id, what: z.string() })),
  order: z.array(z.object({ first: id, then: id })),
  before: id.nullable(),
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
export async function change(ctx: BlockContext, edit: (now: Plan) => Edit, now = Date.now()): Promise<Changed> {
  const next = (held: Plan) => {
    try {
      const plan = apply(held, edit(held), now);
      return { state: plan, result: { plan } } as never;
    } catch (error) {
      if (!(error instanceof Refused)) throw error;
      return { state: held, result: { plan: held, refused: error.message } } as never;
    }
  };
  // Six steps can be answered at once, and a write alone gives up after three tries.
  return (await retryOnConflict(() => updateStateWith(refOf(ctx) as never, next))) as Changed;
}
