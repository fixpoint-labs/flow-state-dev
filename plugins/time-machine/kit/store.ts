/** The one thing the plugin stores: what each user tied a failure to. The past itself is read from their conversations. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { type LinkEdit, type Links, NO_LINKS, tie } from "./links";

const key = z.string().min(1).max(200);
export const linksSchema = z.object({ links: z.array(z.object({ failure: key, said: key })), version: z.number() });
/** `said: null` unties the failure. */
export const linkSchema = z.object({ failure: key, said: key.nullable() });

export const resources = {
  timeMachine: defineResource({ ref: "time-machine/links", scope: "user", flowIsolation: false, stateSchema: linksSchema, default: NO_LINKS as z.infer<typeof linksSchema> }),
} as const;

const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { timeMachine: { readonly state: Links } }).timeMachine;
export const readLinks = (ctx: BlockContext): Links => refOf(ctx).state;

/** Tie or untie in one step, so two windows never lose each other's link. */
export const editLink = async (ctx: BlockContext, edit: LinkEdit): Promise<Links> =>
  // The write alone gives up after three tries.
  (await retryOnConflict(() =>
    updateStateWith(refOf(ctx) as never, ((now: Links) => {
      const state = tie(now, edit);
      return { state, result: state };
    }) as never),
  )) as Links;
