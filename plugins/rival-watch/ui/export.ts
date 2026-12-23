/** The changes on show as a file or as text, for a report or a spreadsheet. */
import { type Change, headlineOf } from "./rules";

const day = (at: number) => {
  const local = new Date(at);
  return [local.getFullYear(), local.getMonth() + 1, local.getDate()].map((part) => String(part).padStart(2, "0")).join("-");
};
const linesOf = (change: Change, side: "before" | "after") => change.edits.flatMap((edit) => edit[side]);

/** What a change is about, in a word. */
export const KIND_NAMES = { price: "Price", plan: "Plan", product: "Product", message: "Messaging", other: "Other" } as const;
export const kindOf = (change: Change): string => (change.reading === null ? "" : KIND_NAMES[change.reading.kind]);

/** A cell a spreadsheet shows and never runs: a page can hold text that begins like a formula. */
const cell = (text: string) => `"${(/^[\s]*[=+\-@]/.test(text) ? `'${text}` : text).replaceAll('"', '""')}"`;
export function toCsv(changes: readonly Change[]): string {
  const rows = changes.map((one) => [day(one.at), one.rival, headlineOf(one), kindOf(one), one.reading?.why ?? "", linesOf(one, "before").join("\n"), linesOf(one, "after").join("\n"), one.url]);
  return [["Found", "Competitor", "Change", "Type", "Why it matters", "Before", "Now", "Page"], ...rows].map((row) => row.map(cell).join(",")).join("\r\n");
}

/** The page's own words, as code: nothing in there is a link or a mention wherever it is pasted. */
const quoted = (text: string) => `\`${text.replace(/\s+/g, " ").replaceAll("`", "'")}\``;
/** Text as plain words in Markdown, without a link, image or heading. An address goes in as code: some readers link an escaped one. */
const plain = (text: string) =>
  text
    .split(/\s+/)
    .map((word) => (/:\/\/|www\.|@/i.test(word) ? quoted(word) : word.replace(/[\\`*_[\]<>#|!~]/g, "\\$&")))
    .join(" ");
export function toMarkdown(changes: readonly Change[]): string {
  const said = (lines: readonly string[]) => (lines.length === 0 ? "(nothing)" : lines.map(quoted).join(" / "));
  return changes
    .map((one) => [`- **${(one.reading === null ? quoted : plain)(headlineOf(one))}** (${plain(one.rival)}, ${day(one.at)})${one.reading === null ? "" : `. ${plain(one.reading.why)}`}`, `  - Before: ${said(linesOf(one, "before"))}`, `  - Now: ${said(linesOf(one, "after"))}`, `  - Page: ${one.url}`].join("\n"))
    .join("\n");
}
