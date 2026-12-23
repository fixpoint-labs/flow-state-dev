/** Finds the words Analyst quotes in the files and pages it opened in this conversation. Says nothing about whether they prove its point. */
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { Refused } from "../ui/rules";

const file = z.object({ kind: z.literal("read"), path: z.string(), status: z.literal("ok"), content: z.string(), startLine: z.number() });
const page = z.object({ url: z.string(), markdown: z.string(), metadata: z.object({ statusCode: z.number() }) });

/** A number with its sign and point, and the commas between its thousands but not between two columns, a word, or a sign that changes what is said. Case, line breaks and Markdown marks aren't among them. */
const PIECE = /[-−]?(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:[.:]\d+)*)|[\p{L}\p{M}]+|[%€$£<>≤≥≠=+#]/gu;
/** The address of a Markdown link, which nobody reads out: "](https://…)". */
const ADDRESS = /(?<=\[[^\]\n]*)\]\([^)\s]*(?:\s+"[^"\n]*")?\)/g;
/** `text` as its pieces with a space around each, so "500" isn't in "1,500", and where in `text` each begins and ends, by its place there. */
function pieces(text: string) {
  const blank = (marks: string) => " ".repeat(marks.length);
  let said = " ";
  const places = new Map<number, { start: number; end: number }>();
  // A quote mark or a heading's marks at the start of a line are Markdown, unless a number follows: "> 10 seconds".
  for (const found of text.replace(ADDRESS, blank).replace(/^[ \t]*(?:>|#{1,6})(?=\s+(?!\d))/gm, blank).matchAll(PIECE)) {
    places.set(said.length, { start: found.index, end: found.index + found[0].length });
    said += `${found[0].normalize("NFKC").toLowerCase()} `;
  }
  return { said, places };
}

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s/;
const HEADING = /^#{1,6}\s/;
const blankLine = (line: string | undefined) => line === undefined || line.trim() === "";
const startsAnew = (line: string) => LIST_ITEM.test(line) || HEADING.test(line);
/** How deep a line is: a heading above everything, then by its indent, and a list item below the line at the same indent that it hangs on. */
const depth = (line: string): number => HEADING.test(line) ? line.indexOf(" ") - 10 : line.search(/\S/) + (LIST_ITEM.test(line) ? 0.5 : 0);
/** Up to four lines above line `at` that it hangs on, such as "Not included:" above a list: it can mean the opposite without them. */
function above(lines: readonly string[], at: number): readonly number[] {
  const found: number[] = [];
  for (let line = at - 1, below = depth(lines[at]!); line >= 0 && found.length < 4; line--) {
    if (blankLine(lines[line]) || depth(lines[line]!) >= below) continue;
    const list = LIST_ITEM.test(lines[found.at(-1) ?? at]!);
    found.push(line);
    below = depth(lines[line]!);
    // A sentence over several lines introduces a list as a whole.
    while (list && found.length < 4 && !startsAnew(lines[line]!) && !blankLine(lines[line - 1]) && depth(lines[line - 1]!) === below) found.push(--line);
  }
  return found;
}
/** How much of a source's own words around a quote the board shows, in characters. */
export const PASSAGE = 400;
const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, one) => from + one);
/** What `text` says from `start` to `end`, line by line as it stands there, with the lines around it and those it hangs on. "…" marks what is left out. Nothing is judged here: whoever reads it can see what it means. */
function passage(text: string, start: number, end: number): { readonly shown: string; readonly under: string } {
  const lines = text.split("\n");
  const lineOf = (place: number) => text.slice(0, place).split("\n").length - 1;
  const [first, last] = [lineOf(start), lineOf(end)];
  let [from, to] = [first, last];
  while (from > 0 && !blankLine(lines[from - 1]) && !startsAnew(lines[from]!)) from--;
  while (!blankLine(lines[to + 1]) && !startsAnew(lines[to + 1]!)) to++;
  const size = (some: readonly number[]) => some.reduce((sum, line) => sum + lines[line]!.trim().length + 1, 0);
  // All of the paragraph or table, or else its beginning and what is next to the quote, or else the quote's lines.
  const near = [from, ...range(Math.max(from, first - 1), Math.min(to, last + 1))];
  const own = [range(from, to), near].find((some) => size(some) <= PASSAGE) ?? range(first, last);
  const hangsOn = [...new Set([...above(lines, from), ...above(lines, first)])].filter((line) => line < from || !own.includes(line));
  const read = (line: string) => line.replace(/\[([^\]\n]+)\]\([^)\s]*(?:\s+"[^"\n]*")?\)/g, "$1").trim().replace(/\s+/g, " ");
  const brief = (line: string) => (line.length > 120 ? `${line.slice(0, 119)}…` : line);
  let words = "";
  if (size(own) > PASSAGE && first === last) {
    // One very long line: what is around the quote in it.
    const begins = text.lastIndexOf("\n", start - 1) + 1;
    const [line, at] = [lines[first]!, start - begins];
    const spare = Math.max(0, Math.floor((PASSAGE - (end - start)) / 2));
    const [left, right] = [at - spare <= 0 ? 0 : line.indexOf(" ", at - spare) + 1, at + end - start + spare >= line.length ? line.length : line.lastIndexOf(" ", at + end - start + spare)];
    const [a, b] = [left > at ? at : left, right < at + end - start ? at + end - start : right];
    words = `${a > 0 ? "…" : ""}${read(line.slice(a, b))}${b < line.length ? "…" : ""}`;
  }
  const chosen = [...new Set([...hangsOn, ...own])].sort((one, other) => one - other);
  const shown: string[] = [];
  chosen.forEach((line, at) => {
    const before = chosen[at - 1];
    if (before !== undefined && lines.slice(before + 1, line).some((one) => !blankLine(one))) shown.push("…");
    shown.push(hangsOn.includes(line) ? brief(read(lines[line]!)) : words || read(lines[line]!));
  });
  if (chosen.at(-1)! < to) shown.push("…");
  return { shown: shown.join("\n"), under: hangsOn.map((line) => lines[line]).join("\n") };
}

/** A path or an address without what differs between two ways to write it. */
const place = (source: string): string => source.trim().replace(/^https?:\/\/(?:www\.)?|^(?:\.?\/)+/i, "").replace(/#.*$|\/$/g, "").toLowerCase();

/** `quote` as the file or page at `source` has it, with what stands around it. What a teammate left out or changed would otherwise pass for the source's words. @throws {Refused} When that source wasn't opened or doesn't have it, or has it under several headings. */
export function findQuote(ctx: BlockContext, quote: string, source: string): { quote: string; source: string } {
  const wanted = pieces(quote).said;
  if (wanted.trim().split(" ").length < 3) throw new Refused("That quote is too short to find. Copy the whole line or sentence.");
  if (quote.length > PASSAGE) throw new Refused(`That quote is over ${PASSAGE} characters. Copy the one or two lines that say it.`);
  const seen = new Set<string>();
  const elsewhere: string[] = [];
  for (const item of [...ctx.session.items.selectForContext({ itemTypes: ["tool_output"] })].reverse()) {
    if (item.status !== "completed") continue;
    const [own, web] = [file.safeParse(item.payload), page.safeParse(item.payload)];
    const [text, from] = own.success ? [own.data.content, own.data.path] : web.success && web.data.metadata.statusCode < 400 ? [web.data.markdown, web.data.url] : [];
    if (text === undefined || from === undefined) continue;
    // Opened twice, the last time counts. A long file is read in parts.
    const part = `${own.data?.startLine ?? 1} ${from}`;
    if (seen.has(part)) continue;
    seen.add(part);
    // A page asked for these very words may only be repeating them.
    if (web.success && pieces(from.replace(/%20|\+/g, " ")).said.includes(wanted)) continue;
    const { said, places } = pieces(text);
    const found: ReturnType<typeof passage>[] = [];
    // `wanted` begins and ends with a space, and its last piece ends just before that one.
    for (let at = said.indexOf(wanted); at !== -1; at = said.indexOf(wanted, at + 1)) found.push(passage(text, places.get(at + 1)!.start, places.get(said.lastIndexOf(" ", at + wanted.length - 2) + 1)!.end));
    if (found.length === 0) continue;
    if (place(from) !== place(source)) {
      elsewhere.push(from);
      continue;
    }
    // The same line under "Starter" and under "Pro" are two facts.
    if (new Set(found.map((one) => one.under)).size > 1) throw new Refused(`${from} has those words under more than one heading or line. Start the quote from the one you mean, and copy on to the end of the words.`);
    return { quote: found[0]!.shown, source: from };
  }
  if (elsewhere.length > 0) throw new Refused(`“${quote.trim()}” isn't in “${source.trim()}” but in ${[...new Set(elsewhere)].join(" and ")}. Name the place you mean, if it is the right one to go by.`);
  throw new Refused(`“${quote.trim()}” isn't in “${source.trim()}” as you opened it in this conversation. Open it and copy one unbroken piece, or leave the quote empty: the board then shows the evidence as not confirmed.`);
}
