/** Finds the words Analyst quotes in the files and pages it opened in this conversation. Says nothing about whether they prove its point. */
import type { BlockContext } from "@flow-state-dev/core/types";
import { z } from "zod";
import { LONGEST, Refused } from "../ui/rules";

const file = z.object({ kind: z.literal("read"), path: z.string(), status: z.literal("ok"), content: z.string() });
const page = z.object({ url: z.string(), markdown: z.string(), metadata: z.object({ statusCode: z.number() }) });

/** A number with its sign and point, and the commas between its thousands but not between two columns, a word, or a sign that changes what is said. Case, line breaks and Markdown marks aren't among them. */
const PIECE = /[-−]?(?:\d{1,3}(?:,\d{3})+(?!\d)(?:\.\d+)?|\d+(?:[.:]\d+)*)|[\p{L}\p{M}]+|[%€$£<>≤≥≠=+#]/gu;
/** `text` as its pieces with a space around each, so "500" isn't in "1,500", and where in `text` each begins and ends, by its place there. */
function pieces(text: string) {
  let said = " ";
  const places = new Map<number, { start: number; end: number }>();
  // A quote mark or a heading's marks at the start of a line are Markdown, unless a number follows: "> 10 seconds".
  for (const found of text.replace(/^[ \t]*(?:>|#{1,6})(?=\s+(?!\d))/gm, (marks) => " ".repeat(marks.length)).matchAll(PIECE)) {
    places.set(said.length, { start: found.index, end: found.index + found[0].length });
    said += `${found[0].normalize("NFKC").toLowerCase()} `;
  }
  return { said, places };
}

/** Where a new thought starts: after a blank line, before a list item, a heading or a quote, and after a sentence. */
const BREAK = /\n\s*\n|\n(?=\s*(?:[-*+>#]|\d+[.)])\s)|(?<=[.!?]["'”’)*_]*)\s+/g;
/** The whole sentence of `text` around a place in it, or its whole lines when that is too much to show. */
function around(text: string, start: number, end: number): string {
  const cut = (breaks: RegExp) => {
    let [from, to] = [0, text.length];
    for (const { index, 0: { length } } of text.matchAll(breaks)) {
      if (index + length <= start) from = index + length;
      else if (index >= end) {
        to = index;
        break;
      }
    }
    return text.slice(from, to).trim().replace(/\s+/g, " ");
  };
  const whole = [cut(BREAK), cut(/\n/g)].find((one) => one.length <= LONGEST.quote);
  if (whole === undefined) throw new Refused(`The sentence around those words is longer than ${LONGEST.quote} characters. Quote a shorter one.`);
  return whole;
}

/** `quote` as the file or page has it, the whole sentence it stands in, and where. What a teammate left out or changed would otherwise pass for the source's words. @throws {Refused} When nothing opened has it. */
export function findQuote(ctx: BlockContext, quote: string): { quote: string; source: string } {
  const wanted = pieces(quote).said;
  if (wanted.trim().split(" ").length < 3) throw new Refused("That quote is too short to find. Copy the whole line or sentence.");
  const within = (text: string) => {
    const { said, places } = pieces(text);
    const at = said.indexOf(wanted);
    if (at === -1) return undefined;
    // `wanted` begins and ends with a space, and the last piece ends just before that one.
    const last = [...places].findLast(([place]) => place < at + wanted.length - 1)![1];
    return around(text, places.get(at + 1)!.start, last.end);
  };
  for (const item of [...ctx.session.items.selectForContext({ itemTypes: ["tool_output"] })].reverse()) {
    if (item.status !== "completed") continue;
    const [own, web] = [file.safeParse(item.payload), page.safeParse(item.payload)];
    const [text, source] = own.success ? [own.data.content, own.data.path] : web.success && web.data.metadata.statusCode < 400 ? [web.data.markdown, web.data.url] : [];
    if (text === undefined || source === undefined) continue;
    // A page asked for these very words may only be repeating them.
    if (web.success && pieces(source.replace(/%20|\+/g, " ")).said.includes(wanted)) continue;
    const found = within(text);
    if (found !== undefined) return { quote: found, source };
  }
  throw new Refused("Those words aren't in any file or page you opened in this conversation. Open it and copy one unbroken piece, or leave the quote empty: the board then shows the evidence as not confirmed.");
}
