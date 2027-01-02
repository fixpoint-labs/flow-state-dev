/** Working on a long artifact without writing it out again: reading it in parts, finding a place in it, and replacing text in it. Pure rules. */
import { Refused } from "../ui/rules";

/** The most characters read at once, the most places found at once, and how much is shown on each side of one. */
export const PARTS = { read: 60_000, places: 20, around: 200, line: 1_500 } as const;

const at = (count: number) => count.toLocaleString("en");
/** `text` from `start` up to `end`, without half of an emoji at either end. */
const cut = (text: string, start: number, end: number): string => text.slice(start, end).replace(/^[\uDC00-\uDFFF]|[\uD800-\uDBFF]$/g, "");

/** The part of `text` from character `from` on, counted from 1, and where the next part starts: nothing after the last. */
export function partFrom(text: string, from: number): { part: string; from: number; to: number; next?: number } {
  const start = Math.max(1, from) - 1;
  if (start >= text.length) throw new Refused(`It is ${at(text.length)} characters long, so nothing starts at ${at(from)}.`);
  let end = Math.min(text.length, start + PARTS.read);
  if (end < text.length) {
    // A part ends with a line, unless the line is a very long one.
    const line = text.lastIndexOf("\n", end - 1) + 1;
    if (line > start + PARTS.read / 2) end = line;
    else if (/[\uD800-\uDBFF]/.test(text[end - 1]!)) end -= 1;
  }
  return { part: text.slice(start, end), from: start + 1, to: end, ...(end < text.length ? { next: end + 1 } : {}) };
}

export interface Spot {
  /** Its first character, and its line, both counted from 1. */
  readonly from: number;
  readonly line: number;
  readonly around: string;
}
const lineAt = (text: string, index: number) => text.slice(0, index).split("\n").length;

/** Every place `words` stand in `text`, the first ones shown. */
export function spotsOf(text: string, words: string): { spots: readonly Spot[]; of: number } {
  const wanted = words.replace(/\r\n?/g, "\n");
  if (wanted === "") throw new Refused("Say which words to find, or which line.");
  const starts: number[] = [];
  for (let found = text.indexOf(wanted); found >= 0; found = text.indexOf(wanted, found + wanted.length)) starts.push(found);
  return { of: starts.length, spots: starts.slice(0, PARTS.places).map((start) => ({ from: start + 1, line: lineAt(text, start), around: cut(text, Math.max(0, start - PARTS.around), start + wanted.length + PARTS.around) })) };
}

/** Line `line` of `text`, counted from 1, with what stands around it. */
export function spotAtLine(text: string, line: number): Spot {
  const lines = text.split("\n");
  if (line > lines.length) throw new Refused(`It has ${at(lines.length)} lines, so there is no line ${at(line)}.`);
  const start = lines.slice(0, line - 1).reduce((sum, one) => sum + one.length + 1, 0);
  return { from: start + 1, line, around: cut(text, Math.max(0, start - PARTS.line), start + PARTS.line) };
}

export interface Change {
  readonly find: string;
  readonly replace: string;
}
/** `text` with every change made, one after the other. Text that isn't there, or is there twice, changes nothing. */
export function withChanges(text: string, changes: readonly Change[]): string {
  if (changes.length === 0) throw new Refused("Give at least one change.");
  return changes.reduce((now, change, index) => {
    const which = changes.length === 1 ? "The text to find" : `The text to find in change ${index + 1}`;
    const find = change.find.replace(/\r\n?/g, "\n");
    if (find === "") throw new Refused(`${which} is empty.`);
    const start = now.indexOf(find);
    if (start < 0) throw new Refused(`${which} isn't in it. Copy it exactly as it stands there, with its spaces and line breaks. Nothing was changed.`);
    if (now.indexOf(find, start + 1) >= 0) throw new Refused(`${which} is in it more than once. Take in more of what stands around it, so it fits one place only. Nothing was changed.`);
    return now.slice(0, start) + change.replace.replace(/\r\n?/g, "\n") + now.slice(start + find.length);
  }, text);
}
