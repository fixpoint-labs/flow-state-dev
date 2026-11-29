/**
 * The note for a turn whose level its harness doesn't hold: the place set a
 * level the harness can't keep to with its own limits, so the harness didn't
 * run. Said the same way by the harness manager, for a task, and by a harness
 * session's turn.
 */
import type { HarnessAccess } from "@flow-state-dev/core/harness";

// FIX-2997.
/** Why a `subject`'s turn ran no harness: its place's `level`, which `harnessLabel` doesn't list. */
export function notHeldNote(subject: "task" | "session", level: HarnessAccess, harnessLabel: string | undefined): string {
  return (
    `This ${subject}'s place runs its coding harness ${level}, and ${harnessLabel ?? "the harness"} can't hold a ${level} run with its own limits, ` +
    `so it didn't run. Run the ${subject} on a harness that can, or on a place with another level.`
  );
}
