/** Finds the words Analyst quotes in the files and pages it opened in this conversation. Says nothing about whether they prove its point. */
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { Refused } from "../ui/rules";

const file = z.object({ kind: z.literal("read"), path: z.string(), status: z.literal("ok"), content: z.string(), startLine: z.number(), endLine: z.number(), totalLines: z.number() });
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

const LIST_ITEM = /^\s*(?:[-*+•▪◦–]|\d+[.)])\s/;
const HEADING = /^#{1,6}\s/;
const blankLine = (line: string | undefined) => line === undefined || line.trim() === "";
const startsAnew = (line: string) => LIST_ITEM.test(line) || HEADING.test(line);
/** How deep a line is: a heading above everything, then by its indent, and a list item below the line at the same indent that it hangs on. */
const depth = (line: string): number => (HEADING.test(line) ? line.indexOf(" ") - 10 : line.search(/\S/) + (LIST_ITEM.test(line) ? 0.5 : 0));
const MOST_ABOVE = 6;
/** The lines above line `at` that it hangs on, the nearest first, such as "Not included:" above a list. */
function above(lines: readonly string[], at: number): readonly number[] {
  const found: number[] = [];
  for (let line = at - 1, below = depth(lines[at]!); line >= 0 && found.length < MOST_ABOVE; line--) {
    if (blankLine(lines[line]) || depth(lines[line]!) >= below) continue;
    const list = LIST_ITEM.test(lines[found.at(-1) ?? at]!);
    found.push(line);
    below = depth(lines[line]!);
    // A sentence over several lines introduces a list as a whole.
    while (list && found.length < MOST_ABOVE && !startsAnew(lines[line]!) && !blankLine(lines[line - 1]) && depth(lines[line - 1]!) === below) found.push(--line);
  }
  return found;
}

/** How long a quote may be, and a paragraph the board still shows whole, in characters. */
export const PASSAGE = 400;
const range = (from: number, to: number) => Array.from({ length: Math.max(0, to - from + 1) }, (_, one) => from + one);
const read = (line: string) => line.replace(/\[([^\]\n]+)\]\([^)\s]*(?:\s+"[^"\n]*")?\)/g, "$1").trim().replace(/\s+/g, " ");
const brief = (line: string) => (line.length > 120 ? `${line.slice(0, 119)}…` : line);
/** A long line cut to what is around `start` to `end` in it. */
function cut(line: string, start: number, end: number): string {
  if (line.length <= PASSAGE) return read(line);
  const [left, right] = [start <= 150 ? 0 : line.indexOf(" ", start - 150) + 1, end + 150 >= line.length ? line.length : line.lastIndexOf(" ", end + 150)];
  const [from, to] = [Math.min(left, start), Math.max(right, end)];
  return `${from > 0 ? "…" : ""}${read(line.slice(from, to))}${to < line.length ? "…" : ""}`;
}

/** What was opened: a file, a part of one, or a page. */
interface Opened {
  readonly text: string;
  readonly startLine: number;
  /** Whether the source goes on after it. */
  readonly more: boolean;
}
/** One place where a quote stands. */
interface Place {
  /** The source's lines as they stand there, with those around them and those they hang on. "…" marks everything left out. Nothing is judged here: whoever reads it can see what it means. */
  readonly shown: string;
  /** The words of the quote's own lines, and of those they hang on. */
  readonly own: string;
  readonly under: string;
}
function passage({ text, startLine, more }: Opened, start: number, end: number): Place {
  const lines = text.split("\n");
  const lineOf = (place: number) => text.slice(0, place).split("\n").length - 1;
  const [first, last] = [lineOf(start), lineOf(end)];
  let [from, to] = [first, last];
  while (from > 0 && !blankLine(lines[from - 1]) && !startsAnew(lines[from]!)) from--;
  while (!blankLine(lines[to + 1]) && !startsAnew(lines[to + 1]!)) to++;
  const said = (some: readonly number[]) => pieces(some.map((line) => lines[line]).join("\n")).said;
  const block = range(from, to);
  const whole = block.reduce((sum, line) => sum + lines[line]!.length, 0) <= PASSAGE;
  const near = (step: 1 | -1, line: number) => {
    const found: number[] = [];
    for (let at = line + step; at >= 0 && at < lines.length && found.length < 2; at += step) if (!blankLine(lines[at])) found.push(at);
    return found;
  };
  const hangsOn = [...new Set([...above(lines, from), ...above(lines, first)])].filter((line) => line < first);
  // What is close by counts too, whatever it looks like: a title without marks, or "not on Starter" below.
  const around = whole ? [...block, ...near(-1, from), ...near(1, to)] : [from, ...near(-1, first), ...near(1, last)];
  const chosen = [...new Set([...hangsOn, ...around, ...range(first, last)])].sort((one, other) => one - other);
  const shown: string[] = [];
  const skipped = (after: number, before: number) => lines.slice(after + 1, before).some((line) => !blankLine(line));
  if (startLine > 1 || skipped(-1, chosen[0]!)) shown.push("…");
  const begins = (line: number) => lines.slice(0, line).reduce((sum, one) => sum + one.length + 1, 0);
  chosen.forEach((line, at) => {
    if (at > 0 && skipped(chosen[at - 1]!, line)) shown.push("…");
    const its = lines[line]!;
    if (line < first || line > last) shown.push(whole && line >= from && line <= to ? read(its) : brief(read(its)));
    else shown.push(cut(its, Math.max(0, start - begins(line)), Math.min(its.length, end - begins(line))));
  });
  if (more || skipped(chosen.at(-1)!, lines.length)) shown.push("…");
  return { shown: shown.filter((line) => line !== "").join("\n"), own: said(range(first, last)), under: said([...hangsOn].reverse()) };
}

/** A path or an address without what differs between two ways to write it. */
const place = (source: string): string => source.trim().replace(/^https?:\/\/(?:www\.)?|^(?:\.?\/)+/i, "").replace(/#.*$|\/$/g, "").toLowerCase();

/** Every place in `parts` of one source that has `wanted`, by its line there. A line in two parts is taken from the one with more above it. */
function places(parts: readonly Opened[], wanted: string): readonly Place[] {
  const found = new Map<string, Place>();
  for (const part of [...parts].sort((one, other) => one.startLine - other.startLine)) {
    const { said, places } = pieces(part.text);
    // `wanted` begins and ends with a space, and its last piece ends just before that one.
    for (let at = said.indexOf(wanted); at !== -1; at = said.indexOf(wanted, at + 1)) {
      const [start, end] = [places.get(at + 1)!.start, places.get(said.lastIndexOf(" ", at + wanted.length - 2) + 1)!.end];
      const line = part.startLine + part.text.slice(0, start).split("\n").length;
      if (!found.has(`${line}`)) found.set(`${line}`, passage(part, start, end));
    }
  }
  const all = [...found.values()];
  // The quote is all of one line, and only the beginning of another.
  const exact = all.filter((one) => one.own === wanted);
  return exact.length > 0 ? exact : all;
}

/** `quote` as the file or page at `source` has it, with what stands around it. What a teammate left out or changed would otherwise pass for the source's words. @throws {Refused} When that source wasn't opened or doesn't have it, or has it in places that say different things. */
export function findQuote(ctx: BlockContext, quote: string, source: string): { quote: string; source: string } {
  const wanted = pieces(quote).said;
  if (wanted.trim().split(" ").length < 3) throw new Refused("That quote is too short to find. Copy the whole line or sentence.");
  if (quote.length > PASSAGE) throw new Refused(`That quote is over ${PASSAGE} characters. Copy the one or two lines that say it.`);
  // By source, and in it by where the part begins: of what was opened twice, the last time counts.
  const opened = new Map<string, Map<number, Opened>>();
  for (const item of ctx.session.items.selectForContext({ itemTypes: ["tool_output"] })) {
    if (item.status !== "completed") continue;
    const [own, web] = [file.safeParse(item.payload), page.safeParse(item.payload)];
    const [from, part] = own.success
      ? [own.data.path, { text: own.data.content, startLine: own.data.startLine, more: own.data.endLine < own.data.totalLines }]
      : web.success && web.data.metadata.statusCode < 400
        ? [web.data.url, { text: web.data.markdown, startLine: 1, more: false }]
        : [];
    if (from === undefined || part === undefined) continue;
    // A page asked for these very words may only be repeating them.
    if (web.success && pieces(from.replace(/%20|\+/g, " ")).said.includes(wanted)) continue;
    opened.set(from, (opened.get(from) ?? new Map()).set(part.startLine, part));
  }
  const [named] = [...opened].filter(([from]) => place(from) === place(source));
  const parts = named === undefined ? [] : [...named[1].values()];
  let found = places(parts, wanted);
  // The heading it comes under, and then the words, without what stands between them.
  const [heading, ...rest] = quote.trim().split("\n");
  if (found.length === 0 && rest.length > 0) found = places(parts, pieces(rest.join("\n")).said).filter((one) => one.under.includes(pieces(heading!).said));
  if (named !== undefined && found.length > 0) {
    // The same line under "Starter" and under "Pro" are two facts.
    if (new Set(found.map((one) => one.own + one.under)).size > 1) throw new Refused(`${named[0]} has those words in ${found.length} places that say different things. Copy the whole line. If it is there twice, put the heading or line it comes under before it, on a line of its own.`);
    return { quote: found[0]!.shown, source: named[0] };
  }
  const elsewhere = [...opened].filter(([, one]) => places([...one.values()], wanted).length > 0).map(([from]) => from);
  if (elsewhere.length > 0) throw new Refused(`“${quote.trim()}” isn't in “${source.trim()}” but in ${elsewhere.join(" and ")}. Name the place you mean, if it is the right one to go by.`);
  throw new Refused(`“${quote.trim()}” isn't in “${source.trim()}” as you opened it in this conversation. Open it and copy one unbroken piece, or leave the quote empty: the board then shows the evidence as not confirmed.`);
}
