/**
 * The "Overall Instructions" prompt section the patterns' default
 * generators share.
 */
import type { InstructionsSlot } from "@flow-state-dev/core";

/** Resolve an instructions slot into its `## Overall Instructions` prompt block, or `""` when it resolves empty. */
export async function overallInstructions(
  slot: InstructionsSlot<any> | undefined,
  input: unknown,
  ctx: unknown,
): Promise<string> {
  const resolved = typeof slot === "function" ? await slot(input, ctx) : slot;
  return resolved ? `\n## Overall Instructions\n${resolved}\n` : "";
}
