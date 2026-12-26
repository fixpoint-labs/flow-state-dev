/**
 * Just enough Markdown to review a document: its text cut into blocks that join back byte for
 * byte, and each block read into styled runs that know where in the source they stand. Pure.
 */
export interface Cut {
  readonly text: string;
  /** What stands between this block and the next: the line breaks. */
  readonly gap: string;
}
export interface Marks {
  readonly bold?: true;
  readonly italic?: true;
  readonly strike?: true;
  readonly code?: true;
  readonly href?: string;
}
export interface Run extends Marks {
  readonly text: string;
  /** The table cell it is in, as `row:column`. */
  readonly cell?: string;
}
export type Kind = "text" | "heading" | "item" | "quote" | "code" | "table" | "rule";
export interface Parsed {
  readonly kind: Kind;
  /** A heading's level, or how deep a list item is. */
  readonly level: number;
  /** What stands before a list item: "•" or its number. */
  readonly marker: string;
  /** How much of the source is the block's own mark, like "## " or "- ". */
  readonly prefix: number;
  /** A table's rows and columns. */
  readonly rows: number;
  readonly columns: number;
  readonly runs: readonly Run[];
  /** The words alone, as they are read and selected. */
  readonly plain: string;
  /** For each character of `plain`, where it is in the source. One more at the end. */
  readonly from: readonly number[];
}

const FENCE = /^\s*(`{3,}(?!.*`)|~{3,})/;
const HEADING = /^ {0,3}(#{1,6})[ \t]+/;
const RULE = /^ {0,3}([-*_])[ \t]*(?:\1[ \t]*){2,}$/;
const ITEM = /^(\s*)([-*+]|\d{1,9}[.)])[ \t]+/;
const QUOTE = /^ {0,3}>/;
const DIVIDER = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const isDivider = (line: string | undefined) => line !== undefined && line.includes("|") && DIVIDER.test(line);
const starts = (line: string) => FENCE.test(line) || HEADING.test(line) || RULE.test(line) || ITEM.test(line) || QUOTE.test(line);

/** Cut `text` into blocks. Every block's text and gap, joined, are `text` again. */
export function cut(text: string): Cut[] {
  const lines = text.split("\n");
  const blank = (at: number) => lines[at]!.trim() === "";
  const out: Cut[] = [];
  let lead = 0;
  while (lead < lines.length && blank(lead)) lead += 1;
  for (let at = lead; at < lines.length; ) {
    let end = at + 1;
    const line = lines[at]!;
    const fence = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      while (end < lines.length && !lines[end]!.trim().startsWith(fence)) end += 1;
      end = Math.min(end + 1, lines.length);
    } else if (line.includes("|") && isDivider(lines[at + 1])) {
      end = at + 2;
      while (end < lines.length && !blank(end) && lines[end]!.includes("|")) end += 1;
    } else if (QUOTE.test(line)) {
      while (end < lines.length && QUOTE.test(lines[end]!)) end += 1;
    } else if (!HEADING.test(line) && !RULE.test(line)) {
      while (end < lines.length && !blank(end) && !starts(lines[end]!) && !(lines[end]!.includes("|") && isDivider(lines[end + 1]))) end += 1;
    }
    let next = end;
    while (next < lines.length && blank(next)) next += 1;
    const last = next >= lines.length;
    out.push({ text: lines.slice(at, end).join("\n"), gap: last ? (end < lines.length ? `\n${lines.slice(end).join("\n")}` : "") : `\n${lines.slice(end, next).map((one) => `${one}\n`).join("")}` });
    at = next;
  }
  if (lead > 0 && out.length > 0) out[0] = { ...out[0]!, text: `${lines.slice(0, lead).join("\n")}\n${out[0]!.text}` };
  return out;
}

type Piece = { readonly text: string; readonly from: readonly number[] };
const slice = (piece: Piece, start: number, end: number): Piece => ({ text: piece.text.slice(start, end), from: piece.from.slice(start, end) });
/** How far a mark may stand from the one that closes it. Without an end, text full of marks takes minutes. */
const FAR = 4_000;
type Out = { runs: Run[]; from: number[] };

const PUNCTUATION = /[!-/:-@[-`{-~]/;
const WORDLY = /[\p{L}\p{N}]/u;
/** Only addresses a click may open. Anything else is drawn as words. */
const SAFE = /^(https?:\/\/|mailto:)/i;

function inline(piece: Piece, marks: Marks, cell: string | undefined, out: Out): void {
  const { text } = piece;
  let plainFrom = 0;
  const put = (start: number, end: number, more: Marks = {}) => {
    if (end <= start) return;
    out.runs.push({ text: text.slice(start, end), ...marks, ...more, ...(cell === undefined ? {} : { cell }) });
    out.from.push(...piece.from.slice(start, end));
  };
  for (let at = 0; at < text.length; ) {
    const char = text[at]!;
    if (char === "\\" && at + 1 < text.length && PUNCTUATION.test(text[at + 1]!)) {
      put(plainFrom, at);
      put(at + 1, at + 2);
      at = plainFrom = at + 2;
      continue;
    }
    if (char === "`") {
      const ticks = /^`+/.exec(text.slice(at, at + FAR))![0];
      const close = new RegExp(`(?<!\`)${ticks}(?!\`)`).exec(text.slice(at + ticks.length, at + FAR));
      if (close !== null) {
        put(plainFrom, at);
        const start = at + ticks.length;
        put(start, start + close.index, { code: true });
        at = plainFrom = start + close.index + ticks.length;
        continue;
      }
      at += ticks.length;
      continue;
    }
    if (char === "[" || (char === "!" && text[at + 1] === "[")) {
      const link = /^!?\[((?:[^[\]\\]|\\.)*)\]\(\s*<?([^\s<>()]*(?:\([^\s<>()]*\)[^\s<>()]*)*)>?(?:\s+["'][^)]*["'])?\s*\)/.exec(text.slice(at, at + FAR));
      if (link !== null && link[1] !== "") {
        put(plainFrom, at);
        const start = at + (char === "!" ? 2 : 1);
        inline(slice(piece, start, start + link[1]!.length), SAFE.test(link[2]!) ? { ...marks, href: link[2]! } : marks, cell, out);
        at = plainFrom = at + link[0].length;
        continue;
      }
    }
    if (char === "h" && marks.href === undefined && !WORDLY.test(text[at - 1] ?? " ")) {
      const address = /^https?:\/\/[^\s<>]*[^\s<>.,;:!?"')\]*_]/.exec(text.slice(at, at + FAR))?.[0];
      if (address !== undefined) {
        put(plainFrom, at);
        put(at, at + address.length, { href: address });
        at = plainFrom = at + address.length;
        continue;
      }
    }
    const mark = /^(\*\*\*|\*\*|__|~~|\*|_)/.exec(text.slice(at, at + 3))?.[0];
    if (mark !== undefined && /\S/.test(text[at + mark.length] ?? " ") && !(mark.startsWith("_") && WORDLY.test(text[at - 1] ?? " "))) {
      const start = at + mark.length;
      let close = -1;
      for (let look = text.indexOf(mark, start + 1); look !== -1 && look < start + FAR; look = text.indexOf(mark, look + 1)) {
        const single = mark.length === 1 && (text[look + 1] === mark || text[look - 1] === mark);
        if (/\s/.test(text[look - 1]!) || text[look - 1] === "\\" || single || (mark.startsWith("_") && WORDLY.test(text[look + mark.length] ?? " "))) continue;
        close = look;
        break;
      }
      if (close !== -1) {
        put(plainFrom, at);
        const more: Marks = mark === "~~" ? { strike: true } : mark.length === 3 ? { bold: true, italic: true } : mark.length === 2 ? { bold: true } : { italic: true };
        inline(slice(piece, start, close), { ...marks, ...more }, cell, out);
        at = plainFrom = close + mark.length;
        continue;
      }
    }
    at += mark?.length ?? 1;
  }
  put(plainFrom, text.length);
}

/** A table line's cells, as where each starts and ends in the line. */
function cells(line: string): [number, number][] {
  const bars: number[] = [];
  for (let at = 0; at < line.length; at += 1) if (line[at] === "|" && line[at - 1] !== "\\") bars.push(at);
  const edges = [...(/^\s*\|/.test(line) ? [] : [-1]), ...bars, ...(/\|\s*$/.test(line) ? [] : [line.length])];
  return edges.slice(0, -1).map((bar, at) => {
    let start = bar + 1;
    let end = edges[at + 1]!;
    while (start < end && /\s/.test(line[start]!)) start += 1;
    while (end > start && /\s/.test(line[end - 1]!)) end -= 1;
    return [start, end];
  });
}

/** Read one block's source. */
export function parse(source: string): Parsed {
  const all = Array.from({ length: source.length }, (_, at) => at);
  const whole: Piece = { text: source, from: all };
  const out: Out = { runs: [], from: [] };
  const done = (kind: Kind, more: Partial<Parsed> = {}): Parsed => ({
    kind, level: 0, marker: "", prefix: 0, rows: 0, columns: 0, ...more,
    runs: out.runs, plain: out.runs.map((run) => run.text).join(""), from: [...out.from, source.length],
  });
  const lines = source.split("\n");
  if (FENCE.test(source)) {
    const start = source.indexOf("\n") + 1;
    const closed = lines.length > 1 && FENCE.test(lines.at(-1)!);
    const end = start === 0 ? 0 : Math.max(start, closed ? source.lastIndexOf("\n") : source.length);
    if (end > start) {
      out.runs.push({ text: source.slice(start, end) });
      out.from.push(...all.slice(start, end));
    }
    return done("code", { prefix: start });
  }
  if (lines[0]!.includes("|") && isDivider(lines[1])) {
    let from = 0;
    let row = 0;
    let columns = 0;
    lines.forEach((line, at) => {
      if (at !== 1) {
        const found = cells(line);
        columns = Math.max(columns, found.length);
        found.forEach(([start, end], column) => inline(slice(whole, from + start, from + end), {}, `${row}:${column}`, out));
        row += 1;
      }
      from += line.length + 1;
    });
    return done("table", { rows: row, columns });
  }
  if (RULE.test(source)) return done("rule", { prefix: source.length });
  const heading = HEADING.exec(source);
  if (heading !== null) {
    const end = /[ \t]+#+[ \t]*$/.exec(source)?.index ?? source.length;
    inline(slice(whole, heading[0].length, end), {}, undefined, out);
    return done("heading", { level: heading[1]!.length, prefix: heading[0].length });
  }
  if (QUOTE.test(source)) {
    const text: string[] = [];
    const from: number[] = [];
    let at = 0;
    for (const line of lines) {
      const skip = /^ {0,3}> ?/.exec(line)?.[0].length ?? 0;
      if (at > 0) {
        text.push("\n");
        from.push(at - 1);
      }
      text.push(line.slice(skip));
      from.push(...all.slice(at + skip, at + line.length));
      at += line.length + 1;
    }
    inline({ text: text.join(""), from }, {}, undefined, out);
    return done("quote", { prefix: /^ {0,3}> ?/.exec(source)![0].length });
  }
  const item = ITEM.exec(source);
  const prefix = item?.[0].length ?? /^\s*/.exec(source)![0].length;
  inline(slice(whole, prefix, source.length), {}, undefined, out);
  if (item === null) return done("text", { prefix });
  return done("item", { prefix, level: Math.min(4, Math.floor(item[1]!.replace(/\t/g, "    ").length / 2)), marker: /\d/.test(item[2]!) ? item[2]! : "•" });
}
