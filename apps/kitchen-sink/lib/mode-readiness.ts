/**
 * What every harness mode's check shares: a harness's readiness as its Kitchen
 * Sink mode's availability, whether the mode runs its scripted stand-in, and
 * the worktree-root check. A leaf module: each mode's file imports it, and the
 * gate imports each mode's file, so it can't live in `harness-gate.ts`.
 */
import type { HarnessReadiness } from "@flow-state-dev/core/harness";
import { errorText } from "@flow-state-dev/core/helpers";

import type { ModeAvailability } from "./harness-gate";

/**
 * A harness's readiness (its integration package's check) as its mode's
 * availability: the check's reason and remedy, as written. An unanswered
 * check has no remedy; the picker's Re-check, or a restart, asks again.
 */
export function fromReadiness(readiness: HarnessReadiness): ModeAvailability {
  if (readiness.ready) return { available: true };
  return readiness.remedy === undefined
    ? { available: false, reason: readiness.reason }
    : { available: false, reason: readiness.reason, remedy: readiness.remedy };
}

/** Whether this server runs a harness mode's scripted stand-in instead of its SDK: test mode, unless `KITCHEN_SINK_REAL_HARNESS=1`. */
export function harnessIsScripted(): boolean {
  return process.env.KITCHEN_SINK_TEST_MODE === "1" && process.env.KITCHEN_SINK_REAL_HARNESS !== "1";
}

/** The mode's unavailability when the folder for session worktrees can't be made, else `null`. */
export function worktreeRootProblem(makeRoot: (repository: string) => unknown, repository: string): ModeAvailability | null {
  try {
    makeRoot(repository);
    return null;
  } catch (error) {
    return { available: false, reason: `The folder for session worktrees can't be made: ${errorText(error)}` };
  }
}
