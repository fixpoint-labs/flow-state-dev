// FIX-3540.
/**
 * Whether a worker can keep routines of its own, read off its worker flow. A
 * leaf, so the roster view reads it without the routine blocks.
 */
import { ROUTINES_MARK } from "./keys";
import { RESPOND_ACTION } from "../worker-door";

/**
 * Whether the workers on `flow` hold the tool that saves a routine: its door
 * carries the mark a turn with the routines preset puts there. Every worker on
 * such a flow holds the tools, whatever its own `tools:` line or `mixins:`
 * picks say, so a worker's settings don't decide it. A flow built without the
 * mixin, or with its preset turned off, has no mark.
 */
export function managesRoutines(flow: unknown): boolean {
  const door = (flow as { actions?: Record<string, unknown> } | undefined)?.actions?.[RESPOND_ACTION];
  return typeof door === "object" && door !== null && (door as Record<symbol, unknown>)[ROUTINES_MARK] === true;
}
