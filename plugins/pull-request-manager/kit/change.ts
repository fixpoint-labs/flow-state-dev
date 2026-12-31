/** The change as a model reads it: each file with its line numbers, what was added and what was taken out, in parts that fit one request. */
import { MOST, touchesOf } from "../ui/rules";

/** A file of a pull request, as GitHub's REST API lists it. */
export interface Changed {
  readonly filename: string;
  readonly status: string;
  readonly sha: string | null;
  readonly changes: number;
  readonly additions: number;
  readonly deletions: number;
  readonly patch?: string;
}
interface Row {
  readonly mark: "+" | "-" | " ";
  /** Its line in the new file. A line that was taken out has the one that follows it. */
  readonly line: number;
  /** The same in the old file, and which hunk of the patch it is in: 0 for text between hunks. */
  readonly old: number;
  readonly hunk: number;
  readonly text: string;
}
export interface Shown {
  readonly path: string;
  readonly status: string;
  readonly rows: readonly Row[];
}
/** Characters that turn text around or don't show, so what a reviewer sees isn't what runs. They are written out. */
const UNSEEN = /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff\u{e0000}-\u{e007f}]/gu;
export const seen = (text: string) => text.replace(UNSEEN, (one) => `\\u{${one.codePointAt(0)!.toString(16)}}`).replace(/\r$/, "");

/** The rows of a patch. With `whole`, the file's own text, what lies between its hunks is there too. */
export function rowsIn(patch: string, whole?: string): Row[] {
  const rest = whole?.replace(/\n$/, "").split("\n");
  const rows: Row[] = [];
  let [next, old, hunks] = [1, 1, 0];
  const fill = (until: number) => {
    for (; rest !== undefined && next < until; next += 1) rows.push({ mark: " ", line: next, old: 0, hunk: 0, text: seen(rest[next - 1] ?? "") });
  };
  for (const text of patch.split("\n")) {
    const hunk = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(text);
    if (hunk !== null) {
      // With no line on the new side, git names the line before the place.
      const start = Number(hunk[2]) + (hunk[3] === "0" ? 1 : 0);
      fill(start);
      [next, old] = [start, Number(hunk[1])];
      hunks += 1;
    } else if (text.startsWith("+")) rows.push({ mark: "+", line: next++, old, hunk: hunks, text: seen(text.slice(1)) });
    else if (text.startsWith("-")) rows.push({ mark: "-", line: next, old: old++, hunk: hunks, text: seen(text.slice(1)) });
    else if (!text.startsWith("\\") && text !== "") rows.push({ mark: " ", line: next++, old: old++, hunk: hunks, text: seen(text.slice(1)) });
  }
  fill((rest?.length ?? 0) + 1);
  return rows;
}
/** One file for a prompt. A gap between two rows is marked. */
export const fileText = ({ path, status, rows }: Shown): string => {
  const lines = rows.flatMap((row, at) => {
    const before = rows[at - 1];
    const gap = before !== undefined && row.line > before.line + (before.mark === "-" ? 0 : 1) ? ["   …"] : [];
    return [...gap, `${row.mark} ${row.mark === "-" ? "" : row.line}| ${row.text}`];
  });
  return `${seen(path)} (${status})\n${lines.join("\n")}`;
};

const flat = (text: string) => text.replace(/\s+/g, " ").trim();
/** Where `quote` stands in `file`, the place nearest to `near` when it is there more than once. Null when it isn't. */
export function placeOf(file: Shown, quote: string, near: number): { readonly line: number; readonly quote: string } | null {
  // A model may copy the marks and numbers along.
  const wanted = quote.split("\n").map((line) => flat(line.replace(/^\s*[+-]?\s*\d*\|\s?/, ""))).filter((line) => line !== "").slice(0, 8);
  if (wanted.length === 0 || wanted.join("").replace(/[^\p{L}\p{N}]/gu, "").length < 3) return null;
  const rows = file.rows.filter((row) => flat(row.text) !== "");
  let best: { at: number; far: number } | undefined;
  for (let at = 0; at + wanted.length <= rows.length; at += 1) {
    if (!wanted.every((line, by) => flat(rows[at + by]!.text) === line || (wanted.length === 1 && line.length >= 12 && flat(rows[at]!.text).includes(line)))) continue;
    const far = Math.abs(rows[at]!.line - near);
    if (best === undefined || far < best.far) best = { at, far };
  }
  if (best === undefined) return null;
  const found = rows.slice(best.at, best.at + wanted.length);
  return { line: found[0]!.line, quote: found.map((row) => row.text).join("\n").slice(0, 900) };
}

// --- What a review reads --------------------------------------------------------------------------

const LOCK = /(^|\/)(package-lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|poetry\.lock|cargo\.lock|composer\.lock|gemfile\.lock|go\.sum)$/i;
const BUILT = /(^|\/)(dist|build|vendor|node_modules)\/|\.min\.\w+$|(^|[./])bundle\.\w+$|\.(snap|map)$|\.generated\.\w+$/i;
const DRAWN = /\.(svg|csv|ipynb)$/i;
/** Why a file is no use to a model, or undefined. */
function leftOut(file: Changed): string | undefined {
  if (LOCK.test(file.filename)) return "A lock file";
  if (BUILT.test(file.filename)) return "Built by a tool, by its name";
  if (DRAWN.test(file.filename)) return "A drawing or data";
  if (file.patch === undefined) return file.changes === 0 ? "Only moved, or not text" : "GitHub gives no text for it: too large, or not text";
  return file.patch.length > MOST.file ? "Too long for one request" : undefined;
}
/** Where a mistake costs most goes first: sensitive files, then code, tests, and documents. */
const rank = ({ filename }: Changed) => (touchesOf([filename]).length > 0 ? 0 : /\.(mdx?|rst|txt|adoc)$/i.test(filename) ? 3 : /(^|\/)(tests?|__tests__|goals)\/|[._-](test|spec)\.\w+$/i.test(filename) ? 2 : 1);

export interface Reading {
  readonly parts: readonly (readonly Shown[])[];
  readonly unread: readonly { readonly path: string; readonly why: string }[];
}
/** The files worth asking GitHub for as a whole: changed in places, so the patch alone misses what is around it. */
export const wantWhole = (files: readonly Changed[]): Changed[] => files.filter((file) => leftOut(file) === undefined && file.status !== "added" && file.status !== "removed" && file.sha !== null).slice(0, 80);
/** What goes to the models, and what doesn't. */
export function readingOf(files: readonly Changed[], whole: ReadonlyMap<string, string>): Reading {
  const unread: { path: string; why: string }[] = [];
  const parts: Shown[][] = [];
  let [chars, inPart] = [0, 0];
  for (const file of [...files].sort((a, b) => rank(a) - rank(b) || a.filename.localeCompare(b.filename))) {
    const no = leftOut(file);
    if (no !== undefined) {
      unread.push({ path: file.filename, why: no });
      continue;
    }
    const text = whole.get(file.filename);
    const shown: Shown = { path: file.filename, status: file.status, rows: rowsIn(file.patch!, text !== undefined && text.length <= MOST.whole ? text : undefined) };
    const size = fileText(shown).length;
    if (chars + size > MOST.chars) {
      unread.push({ path: file.filename, why: "No room left in this review" });
      continue;
    }
    if (parts.length === 0 || inPart + size > MOST.part) {
      parts.push([]);
      inPart = 0;
    }
    parts.at(-1)!.push(shown);
    chars += size;
    inPart += size;
  }
  return { parts, unread };
}
