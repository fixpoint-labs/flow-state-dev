/**
 * A worker's instructions as two parts: its core instructions and the user's
 * additional instructions, which a turn reads after the core ones under their
 * own heading.
 *
 * A standard worker's core instructions are its file's and nobody replaces
 * them: the user's copy of it adds to them. A worker of the user's own keeps
 * its stored instructions as its core, which the user may replace.
 */
import { z } from "zod";
import type { WorkerManifest } from "../manifest";
import type { WorkerResourceState } from "./worker-row";

/** The heading the additional instructions sit under, after the core ones. */
const ADDITIONAL_INSTRUCTIONS_HEADING = "## Additional instructions";

/** A worker's instructions, as a turn and the instructions view read them: the view's output schema. */
export const workerInstructionsSchema = z.object({
  /** Its core instructions, or `null` when it has none. */
  instructions: z.string().nullable(),
  /** What the user added after them, or `null`. */
  additionalInstructions: z.string().nullable(),
  /** Whether the core instructions are a standard worker's, which an edit can't replace. */
  fixed: z.boolean()
});

/** A worker's instructions, as a turn and the instructions view read them. */
export type WorkerInstructions = z.infer<typeof workerInstructionsSchema>;

/** Whitespace is not instructions. */
export const textOrNull = (value: string | null | undefined): string | null =>
  typeof value === "string" && value.trim().length > 0 ? value : null;

/**
 * The instructions of `worker` (the user's stored worker, or `undefined`
 * when they have none), with `file` when the id is a standard worker's.
 * A standard worker's core instructions are its file's: its copy's own
 * `instructions` are not read, only its additional instructions.
 */
export function instructionsOf(worker: WorkerResourceState | undefined, file: WorkerManifest | undefined): WorkerInstructions {
  if (file === undefined) {
    return { instructions: textOrNull(worker?.instructions), additionalInstructions: textOrNull(worker?.additionalInstructions), fixed: false };
  }
  return { instructions: textOrNull(file.body), additionalInstructions: textOrNull(worker?.additionalInstructions), fixed: true };
}

/** The instructions a turn reads: the core ones, then the additional ones under their heading. */
export function composedInstructions({ instructions, additionalInstructions }: WorkerInstructions): string | null {
  if (additionalInstructions === null) return instructions;
  const added = `${ADDITIONAL_INSTRUCTIONS_HEADING}\n\n${additionalInstructions}`;
  return instructions === null ? added : `${instructions}\n\n${added}`;
}
