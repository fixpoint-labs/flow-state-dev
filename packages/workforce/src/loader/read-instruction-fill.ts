/**
 * Instruction fills: short lines a kit or a plugin adds to a slot a worker's
 * `WORKER.md` declares (`instructionSlots:`), each shown to the worker under
 * the slot's title with who gave it.
 *
 * A fill comes from a kit's `contributes`, from the app's `fill`, or from a
 * file at `workforce/{org,teams/<team>}/workers/<worker>/slots/<slot>.md`,
 * whose path names the worker and the slot. The slot merge, not the fill,
 * says who gave it.
 *
 * Pure: no `node:fs`.
 */
import type { SlotFile } from "@flow-state-dev/core";
import { z } from "zod";
import { validateSegment } from "./segments";
import { placeOf } from "./tree-path";

/** The most a fill may say, in characters, once trimmed: no plugin floods a worker's instructions. */
export const INSTRUCTION_FILL_MAX = 250;

/** A fill's text as a worker reads it: trimmed, with each run of whitespace (newlines too) one space, so a fill stays one line. */
const fillText = z
  .string()
  .transform((text) => text.replace(/\s+/g, " ").trim())
  .pipe(
    z
      .string()
      .min(1, "a fill's text is empty")
      .max(INSTRUCTION_FILL_MAX, `a fill's text is at most ${INSTRUCTION_FILL_MAX} characters`),
  );

/** One fill of a worker's instruction slot: the worker by id, the slot by name, and what it adds. */
export const instructionFillSchema = z
  .object({
    /** The worker's id: `<team>.<worker>`, or `<worker>` for an org worker. */
    worker: z.string().min(1),
    /** A slot the worker's `instructionSlots:` declares. */
    slot: z.string().min(1),
    /** At most {@link INSTRUCTION_FILL_MAX} characters, one line. */
    text: fillText,
  })
  .strict();

/** One fill of a worker's instruction slot. */
export type InstructionFill = z.infer<typeof instructionFillSchema>;

/**
 * Read one `slots/<slot>.md` into its fill: the worker and the slot from its
 * path, the file's text as the fill's.
 *
 * @throws When the path's team, worker or slot is not a valid segment.
 */
export function readInstructionFill(file: SlotFile): InstructionFill {
  const place = placeOf(file);
  const worker = place.worker!;
  if (place.team !== undefined) validateSegment(place.team, "Team");
  validateSegment(worker, "Worker");
  const slot = place.rest[place.rest.length - 1]!.replace(/\.md$/, "");
  validateSegment(slot, "Document");
  return { worker: place.team === undefined ? worker : `${place.team}.${worker}`, slot, text: file.text };
}
