/** Where the monitor's record lives: one per user, written by the hooks and the page's actions. */
import { defineResource } from "@flow-state-dev/core";
import { retryOnConflict, updateStateWith } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { EMPTY, type State } from "../ui/rules";
import { parseState, stateSchema } from "./schema";

export const resources = {
  taskMonitor: defineResource({ ref: "task-monitor/record", scope: "user", flowIsolation: false, stateSchema, default: EMPTY as never }),
} as const;

type Ref = { readonly state: unknown };
const refOf = (ctx: BlockContext) => (ctx.resources as unknown as { taskMonitor: Ref }).taskMonitor;

export const read = (ctx: BlockContext): State => parseState(refOf(ctx).state);

/** Change the record in one step, so two writers never lose each other's change. */
export async function change<T>(ctx: BlockContext, next: (now: State) => { state: State; result: T }): Promise<T> {
  // Every teammate's turn and the user can write at once, and the write alone gives up after three tries.
  return (await retryOnConflict(() => updateStateWith(refOf(ctx) as never, (raw) => next(parseState(raw)) as never))) as T;
}
