/** Reading the stored plan, and changing it by the rules. */
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { apply, type Edit, type Plan, Refused } from "../ui/rules";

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
