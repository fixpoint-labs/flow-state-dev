/** Where the plugin's data lives: one record per user, shared by the screens, the relay's tools and the check for new messages. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { EMPTY, stateSchema, type State } from "./schema";

export const resources = {
  vercelBoard: defineResource({ ref: "vercel-board/state", scope: "user", flowIsolation: false, stateSchema, default: EMPTY }),
} as const;

type Ref = { readonly state: State };
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { vercelBoard: Ref }).vercelBoard;
const parse = (raw: unknown): State => {
  const read = stateSchema.safeParse(raw);
  return read.success ? read.data : EMPTY;
};

export const read = (ctx: BlockContext): State => parse(refOf(ctx).state);

/** Change the record in one step, so two writers never lose each other's change. */
export async function change(ctx: BlockContext, next: (now: State) => Partial<State>): Promise<void> {
  await retryOnConflict(() => updateStateWith(refOf(ctx) as never, (raw) => ({ state: { ...parse(raw), ...next(parse(raw)) }, result: undefined }) as never));
}
