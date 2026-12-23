/** Finds the words Analyst quotes in the files and pages it opened in this conversation. Says nothing about whether they prove its point. */
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { LONGEST, Refused } from "../ui/rules";

const file = z.object({ kind: z.literal("read"), path: z.string(), status: z.literal("ok"), content: z.string() });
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
/** Where a new thought starts: after a blank line, before a list item, a heading or a quote, and after a sentence, which "incl. storage" doesn't end. */
const BREAK = /\n\s*\n|\n(?=\s*(?:[-*+>#]|\d+[.)])\s)|(?<=[.!?]["'”’)*_]*)(?<!\b(?:[Ii]ncl|[Ee]xcl|[Ii]nc|[Ll]td|[Cc]orp|e\.g|i\.e|etc|[Aa]pprox|ca|vs|[Nn]o|[Nn]r|[Mm]ax|[Mm]in|Dr|Mrs?|Ms|St)\.)\s+(?![\s\p{Ll}])/gu;
/** A line that can stand by itself: of a table, or one that starts with a number, a time or a bracket, as in a log. */
const ROW = /^\s*[\d[{]|[|\t]|\S,\S/;
/** The line that a list hangs on: "Not included:". Its items can mean the opposite without it. */
function introduction(text: string, start: number): string {
  const lines = text.slice(0, start).split("\n");
  if (!LIST_ITEM.test(text.slice(start - lines.at(-1)!.length))) return "";
  const above = lines.slice(0, -1).findLast((line) => line.trim() !== "" && !LIST_ITEM.test(line) && !/^\s/.test(line))?.trim() ?? "";
  return above.endsWith(":") || above.startsWith("#") ? `${above.replace(/^#+\s*/, "").replace(/:?$/, ":")} ` : "";
}
/** The sentence of `text` around a place in it, or its line when that is a row of something longer. Undefined when it is too much to show. */
function around(text: string, start: number, end: number): string | undefined {
  const cut = (breaks: RegExp) => {
    let [from, to] = [0, text.length];
    for (const { index, 0: { length } } of text.matchAll(breaks)) {
      if (index + length <= start) from = index + length;
      else if (index >= end) {
        to = index;
        break;
      }
    }
    return text.slice(from, to);
  };
  const shown = (cutOut: string) => (introduction(text, start) + cutOut).replace(ADDRESS, "]").replace(/\[([^\]\n]*)\]/g, "$1").trim().replace(/\s+/g, " ");
  const sentence = cut(BREAK);
  const rows = sentence.split("\n").every((line) => ROW.test(line));
  return [shown(sentence), ...(rows ? [shown(cut(/\n/g))] : [])].find((one) => one.length <= LONGEST.quote);
}

/** A path or an address without what differs between two ways to write it. */
const place = (source: string): string => source.trim().replace(/^https?:\/\/(?:www\.)?|^(?:\.?\/)+/i, "").replace(/#.*$|\/$/g, "").toLowerCase();

/** `quote` as the file or page at `source` has it, the whole sentence it stands in. What a teammate left out or changed would otherwise pass for the source's words. @throws {Refused} When that source wasn't opened or doesn't have it, or has it in several places. */
export function findQuote(ctx: BlockContext, quote: string, source: string): { quote: string; source: string } {
  const wanted = pieces(quote).said;
  if (wanted.trim().split(" ").length < 3) throw new Refused("That quote is too short to find. Copy the whole line or sentence.");
  const seen = new Set<string>();
  const elsewhere: string[] = [];
  for (const item of [...ctx.session.items.selectForContext({ itemTypes: ["tool_output"] })].reverse()) {
    if (item.status !== "completed") continue;
    const [own, web] = [file.safeParse(item.payload), page.safeParse(item.payload)];
    const [text, from] = own.success ? [own.data.content, own.data.path] : web.success && web.data.metadata.statusCode < 400 ? [web.data.markdown, web.data.url] : [];
    // Opened twice, the last time counts.
    if (text === undefined || from === undefined || seen.has(from)) continue;
    seen.add(from);
    // A page asked for these very words may only be repeating them.
    if (web.success && pieces(from.replace(/%20|\+/g, " ")).said.includes(wanted)) continue;
    const { said, places } = pieces(text);
    const found = new Set<string | undefined>();
    // `wanted` begins and ends with a space, and its last piece ends just before that one.
    for (let at = said.indexOf(wanted); at !== -1; at = said.indexOf(wanted, at + 1)) found.add(around(text, places.get(at + 1)!.start, places.get(said.lastIndexOf(" ", at + wanted.length - 2) + 1)!.end));
    if (found.size === 0) continue;
    if (place(from) !== place(source)) {
      elsewhere.push(from);
      continue;
    }
    if (found.size > 1) throw new Refused(`${from} has those words in ${found.size} places, which don't say the same. Quote the whole sentence or line you mean.`);
    const [whole] = found;
    if (whole === undefined) throw new Refused(`The sentence around those words is longer than ${LONGEST.quote} characters. Quote a shorter one.`);
    return { quote: whole, source: from };
  }
  if (elsewhere.length > 0) throw new Refused(`“${quote.trim()}” isn't in “${source.trim()}” but in ${elsewhere.join(" and ")}. Name the place you mean, if it is the right one to go by.`);
  throw new Refused(`“${quote.trim()}” isn't in “${source.trim()}” as you opened it in this conversation. Open it and copy one unbroken piece, or leave the quote empty: the board then shows the evidence as not confirmed.`);
}
