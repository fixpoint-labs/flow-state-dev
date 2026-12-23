/** What changed between two versions: line by line, and word by word inside a changed line. */
import { linesOf, parse, type Line } from "./markdown";

/** One stretch that is the same in both, only in the old, or only in the new. */
export interface Part {
  readonly is: "same" | "gone" | "new";
  readonly text: string;
}
export type Row =
  | { readonly is: "same"; readonly line: Line }
  | { readonly is: "gone" | "new"; readonly line: Line }
  | { readonly is: "changed"; readonly line: Line; readonly parts: readonly Part[] }
  /** The words are the same, so its parts are of how it is written. */
  | { readonly is: "formatted"; readonly line: Line; readonly parts: readonly Part[] };

/** Past this many differing entries the rest is shown as replaced: finding the shortest answer isn't worth freezing the page. */
const FARTHEST = 1_200;

/** The entries `a` and `b` share, in order, as pairs of positions (Myers' shortest edit). */
export function shared<T>(a: readonly T[], b: readonly T[]): [number, number][] {
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start += 1;
  let end = 0;
  while (end < a.length - start && end < b.length - start && a[a.length - 1 - end] === b[b.length - 1 - end]) end += 1;
  const pairs: [number, number][] = [];
  for (let at = 0; at < start; at += 1) pairs.push([at, at]);

  const n = a.length - start - end;
  const m = b.length - start - end;
  const most = Math.min(n + m, FARTHEST);
  const reach = new Int32Array(2 * most + 3);
  const middle = most + 1;
  const trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= most && found < 0; d += 1) {
    trace.push(reach.slice(middle - d - 1, middle + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && reach[middle + k - 1]! < reach[middle + k + 1]!) ? reach[middle + k + 1]! : reach[middle + k - 1]! + 1;
      while (x < n && x - k < m && a[start + x] === b[start + x - k]) x += 1;
      reach[middle + k] = x;
      if (x >= n && x - k >= m) {
        found = d;
        break;
      }
    }
  }
  if (found >= 0) {
    const inside: [number, number][] = [];
    let x = n;
    let y = m;
    for (let d = found; d > 0; d -= 1) {
      const before = trace[d]!; // positions -d-1 … d+1
      const k = x - y;
      const at = (one: number) => before[one + d + 1]!;
      const from = k === -d || (k !== d && at(k - 1) < at(k + 1)) ? k + 1 : k - 1;
      const x0 = at(from);
      const y0 = x0 - from;
      while (x > x0 && y > y0) inside.push([start + (x -= 1), start + (y -= 1)]);
      x = x0;
      y = y0;
    }
    while (x > 0 && y > 0) inside.push([start + (x -= 1), start + (y -= 1)]);
    pairs.push(...inside.reverse());
  }
  for (let at = end; at > 0; at -= 1) pairs.push([a.length - at, b.length - at]);
  return pairs;
}

const tokens = (text: string): string[] => text.match(/[\p{L}\p{N}]+|\s+|[^\p{L}\p{N}\s]/gu) ?? [];

/** How two lines differ, word by word. */
export function words(before: string, after: string): Part[] {
  const a = tokens(before);
  const b = tokens(after);
  const parts: { is: Part["is"]; text: string }[] = [];
  const say = (is: Part["is"], text: string) => {
    if (text === "") return;
    if (parts.at(-1)?.is === is) parts.at(-1)!.text += text;
    else parts.push({ is, text });
  };
  let x = 0;
  let y = 0;
  for (const [i, j] of [...shared(a, b), [a.length, b.length] as [number, number]]) {
    say("gone", a.slice(x, i).join(""));
    say("new", b.slice(y, j).join(""));
    if (i < a.length) say("same", a[i]!);
    x = i + 1;
    y = j + 1;
  }
  // One space kept between two changes makes three marks of what reads as one.
  return tidy(parts);
}

function tidy(parts: readonly Part[]): Part[] {
  const out: Part[] = [];
  let gone = "";
  let fresh = "";
  const flush = () => {
    if (gone !== "") out.push({ is: "gone", text: gone });
    if (fresh !== "") out.push({ is: "new", text: fresh });
    gone = fresh = "";
  };
  parts.forEach((part, at) => {
    if (part.is === "gone") gone += part.text;
    else if (part.is === "new") fresh += part.text;
    else if (/^\s+$/.test(part.text) && gone !== "" && fresh !== "" && parts.slice(at + 1, at + 3).filter((next) => next.is !== "same").length === 2) {
      gone += part.text;
      fresh += part.text;
    } else {
      flush();
      out.push(part);
    }
  });
  flush();
  return out;
}

/** How long each word of a text is in all the places it stands. Two texts share no more than the smaller of each. */
const lengths = (text: string): ReadonlyMap<string, number> => {
  const found = new Map<string, number>();
  for (const token of tokens(text)) if (token.trim() !== "") found.set(token, (found.get(token) ?? 0) + token.length);
  return found;
};
/** The most of two texts that can be the same, from 0 to 1, without the cost of finding out what is. */
const atMost = (a: ReadonlyMap<string, number>, b: ReadonlyMap<string, number>): number => {
  let same = 0;
  for (const [token, length] of a) same += Math.min(length, b.get(token) ?? 0);
  const size = (one: ReadonlyMap<string, number>) => [...one.values()].reduce((sum, length) => sum + length, 0);
  return same / Math.max(1, size(a), size(b));
};
/** Lines with this much in common are one line that changed. */
const SAME = 0.45;

/** How much of two lines is the same, from 0 to 1. */
const alike = (parts: readonly Part[]): number => {
  const size = (is: Part["is"]) => parts.reduce((sum, part) => sum + (part.is === is ? part.text.trim().length : 0), 0);
  const same = size("same");
  return same === 0 ? 0 : same / (same + Math.max(size("gone"), size("new")));
};

/** Every line of both, in order: a removed line and the added one that replaced it become one changed line. */
export function compareLines(before: readonly Line[], after: readonly Line[]): Row[] {
  const rows: Row[] = [];
  let x = 0;
  let y = 0;
  const pairs = shared(before.map((line) => line.look), after.map((line) => line.look));
  for (const [i, j] of [...pairs, [before.length, after.length] as [number, number]]) {
    rows.push(...between(before.slice(x, i), after.slice(y, j)));
    if (j < after.length && i < before.length) rows.push({ is: "same", line: after[j]! });
    x = i + 1;
    y = j + 1;
  }
  return rows;
}

/** Lines that were replaced: each old one with the first new one that is mostly the same. */
function between(gone: readonly Line[], fresh: readonly Line[]): Row[] {
  const rows: Row[] = [];
  let next = 0;
  const held = fresh.map((line) => lengths(line.text));
  for (const line of gone) {
    const own = lengths(line.text);
    // Looking far ahead in a long rewrite costs more than it finds.
    const ahead = fresh.slice(next, next + 12).findIndex((one, at) => one.as === line.as && (one.text === line.text || (atMost(own, held[next + at]!) >= SAME && alike(words(line.text, one.text)) >= SAME)));
    if (ahead < 0) {
      rows.push({ is: "gone", line });
      continue;
    }
    for (const one of fresh.slice(next, next + ahead)) rows.push({ is: "new", line: one });
    const match = fresh[next + ahead]!;
    // A link that goes elsewhere now shows only in how it is written.
    const written = match.text === line.text || match.behind !== line.behind;
    rows.push({ is: match.text === line.text ? "formatted" : "changed", line: written ? { ...match, mark: undefined } : match, parts: written ? words(line.source, match.source) : words(line.text, match.text) });
    next += ahead + 1;
  }
  return [...rows, ...fresh.slice(next).map((line): Row => ({ is: "new", line }))];
}

/** What changed between two versions of one kind: a document by what it says, anything else by its source. */
export function compare(kind: string, before: string, after: string): Row[] {
  const source = (text: string): Line[] => text.split("\n").map((line) => ({ as: "code", text: line, look: line, source: line, behind: "", level: 0 }));
  const read = kind === "document" ? (text: string) => linesOf(parse(text)) : source;
  return compareLines(read(before), read(after));
}

/** "2 changed, 1 added", or that nothing did. */
export function summary(rows: readonly Row[]): string {
  const count = (...kinds: Row["is"][]) => rows.filter((row) => kinds.includes(row.is) && (row.is === "changed" || row.line.as !== "text" || row.line.text.trim() !== "")).length;
  const said = [
    [count("changed"), "changed"],
    [count("new"), "added"],
    [count("gone"), "removed"],
    [count("formatted"), "formatted differently"],
  ].filter(([n]) => n !== 0);
  return said.length === 0 ? "No differences" : said.map(([n, word]) => `${n} ${word}`).join(", ");
}
