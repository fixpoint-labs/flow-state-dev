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

// BP-030.
/**
 * The instructions of `worker` (the user's stored worker, or `undefined`
 * when they have none), with `file` when the id is a standard worker's.
 *
 * A copy of a standard worker stored before additional instructions existed
 * may carry instructions the user put in place of the file's. That text is
 * read as additional instructions, so nothing the user wrote is dropped,
 * until an edit saves the additional instructions. A copy whose stored
 * instructions match the file's carries none.
 */
export function instructionsOf(worker: WorkerResourceState | undefined, file: WorkerManifest | undefined): WorkerInstructions {
  if (file === undefined) {
    return { instructions: textOrNull(worker?.instructions), additionalInstructions: textOrNull(worker?.additionalInstructions), fixed: false };
  }
  const core = textOrNull(file.body);
  const own = (text: string | null): string | null => (text === null || isFileSnapshot(text, core) ? null : text);
  const saved = own(textOrNull(worker?.additionalInstructions));
  const carried = saved === null ? own(textOrNull(worker?.instructions)) : null;
  return { instructions: core, additionalInstructions: saved ?? carried, fixed: true };
}

// BP-030.
/**
 * Whether `text`, stored on a copy, is its file's text rather than the
 * user's: the file's text as it is now, or a version of it from before the
 * file changed. An older copy stored the file's whole text, and an edit could
 * move it to the additions, where the turn would read it after the core a
 * second time. An older version has the file's first paragraph as its own
 * first paragraph and runs at least half the file's length. Text of the
 * user's own that only opens with the same words stays theirs.
 */
function isFileSnapshot(text: string, core: string | null): boolean {
  if (core === null) return false;
  const stored = text.trim();
  const now = core.trim();
  if (stored === now) return true;
  const firstParagraph = (value: string) => value.split(/\n\s*\n/)[0]!.trim();
  return firstParagraph(stored) === firstParagraph(now) && stored.length * 2 >= now.length;
}

/** The instructions a turn reads: the core ones, then the additional ones under their heading. */
export function composedInstructions({ instructions, additionalInstructions }: WorkerInstructions): string | null {
  if (additionalInstructions === null) return instructions;
  const added = `${ADDITIONAL_INSTRUCTIONS_HEADING}\n\n${additionalInstructions}`;
  return instructions === null ? added : `${instructions}\n\n${added}`;
}
