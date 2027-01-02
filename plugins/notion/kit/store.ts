/** Where the plugin's data lives: one record per user, shared by the screens and the teammates' tools. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { EMPTY, stateSchema, type State } from "./schema";

export const resources = {
  notion: defineResource({ ref: "notion/state", scope: "user", flowIsolation: false, stateSchema, default: EMPTY }),
} as const;

type Ref = { readonly state: State };
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { notion: Ref }).notion;
const parse = (raw: unknown): State => {
  const read = stateSchema.safeParse(raw);
  return read.success ? read.data : EMPTY;
};

export const read = (ctx: BlockContext): State => parse(refOf(ctx).state);

/** Change the record in one step, so two writers never lose each other's change. */
export async function change<T>(ctx: BlockContext, next: (now: State) => { state: State; result: T }): Promise<T> {
  // Workstation and the user can write at once, and the write alone gives up after three tries.
  return (await retryOnConflict(() => updateStateWith(refOf(ctx) as never, (raw) => next(parse(raw)) as never))) as T;
}
