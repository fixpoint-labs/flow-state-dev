/**
 * The marker a steer's line carries in its task's session: a message the
 * task's filer or the board sent into a running task, as `showTakenSteers`
 * writes it. The line's text leads with who sent it, for the run to read; its
 * message item names the sender and the words alone in `metadata`, so a
 * client draws it under the sender without parsing the text. Imports
 * nothing: a browser reads the marker by the rule the server writes it by
 * (`@flow-state-dev/orchestration/steer-line`, re-exported by
 * `@flow-state-dev/workforce/browser`).
 */

/** The key a steer's line carries its marker under, in its message item's `metadata`. */
const STEER_LINE_KEY = "steerLine";

/** Who sends a steer the line names: the task's filer or the board. A user's steer is their own `user` line. */
export type SteerLineSender = "filer" | "board";

/** A steer's line, as its item names it. */
export interface SteerLine {
  /** Who sent it. */
  readonly from: SteerLineSender;
  /** What they wrote, without the lead that names them for the run. */
  readonly words: string;
}

/** The lead a steer's text opens with, naming its sender for the run. */
export function steerLineLead(from: SteerLineSender): string {
  return `Message from ${from === "filer" ? "the task's filer" : "the board"}: `;
}

/** The `metadata` a steer's line is written with. */
export function steerLineMetadata(line: SteerLine): { [STEER_LINE_KEY]: SteerLine } {
  return { [STEER_LINE_KEY]: { from: line.from, words: line.words } };
}

const isSender = (value: unknown): value is SteerLineSender => value === "filer" || value === "board";

/**
 * The steer a message item's line is, read from its marker, or `undefined` for
 * any other item, including a line with no marker.
 *
 * @param item A stored or streamed item.
 */
export function steerLineOf(item: {
  readonly type?: string;
  readonly metadata?: Readonly<Record<string, unknown>> | undefined;
}): SteerLine | undefined {
  if (item.type !== undefined && item.type !== "message") return undefined;
  const marked = item.metadata?.[STEER_LINE_KEY] as { from?: unknown; words?: unknown } | null | undefined;
  return marked != null && isSender(marked.from) && typeof marked.words === "string" ? { from: marked.from, words: marked.words } : undefined;
}
