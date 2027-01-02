// FIX-3540.
/**
 * Whether a worker can keep routines of its own, read off its worker flow and,
 * on a coordinator, its routing. A leaf, so the roster view reads it without
 * the routine blocks.
 */
import { ROUTINES_MARK } from "./keys";
import { RESPOND_ACTION } from "../worker-door";
import { coordinatorRunsOwnTurn } from "../coordinator/coordinator-config";
import { COORDINATOR_FLOW } from "../coordinator/coordinator-keys";

/**
 * Whether a worker on `flow` with `settings` holds the tool that saves a
 * routine and runs the turn that uses it. Its flow's door carries the mark a
 * turn with the routines preset puts there, and every worker on such a flow
 * holds the tools, whatever its own `tools:` line or `mixins:` picks say. A
 * flow built without the mixin, or with its preset turned off, has no mark. A
 * coordinator on a fixed routing (`round-robin`, `everyone`) hands every line
 * to its delegates and never runs that turn, so it keeps none either.
 */
export function managesRoutines(flow: unknown, settings: Readonly<Record<string, unknown>>): boolean {
  const { kind, actions } = (flow ?? {}) as { kind?: unknown; actions?: Record<string, unknown> };
  const door = actions?.[RESPOND_ACTION];
  if (typeof door !== "object" || door === null || (door as Record<symbol, unknown>)[ROUTINES_MARK] !== true) return false;
  return kind !== COORDINATOR_FLOW || coordinatorRunsOwnTurn(settings.routing);
}
