/**
 * Markdown as data: blocks, and the words inside them. The part of GitHub's Markdown that documents
 * use. HTML in it is text like any other, so nothing in a document can run.
 *
 * Its own and not a library: a comparison needs the same blocks as the drawing, line by line, and a
 * parser with its plugins would weigh more than the rest of the screen.
 */

export type Block =
  | { readonly t: "heading"; readonly level: number; readonly text: string }
  | { readonly t: "text"; readonly text: string }
  | { readonly t: "code"; readonly language: string; readonly text: string }
  | { readonly t: "quote"; readonly blocks: readonly Block[] }
  | { readonly t: "list"; readonly start?: number; readonly items: readonly Item[] }
  | { readonly t: "table"; readonly align: readonly Align[]; readonly head: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly t: "line" };
export interface Item {
  /** A checkbox, ticked or not. */
  readonly done?: boolean;
  readonly blocks: readonly Block[];
}
export type Align = "left" | "center" | "right" | undefined;

const HEADING = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?(?:[ \t]+#+)?[ \t]*$/;
const FENCE = /^( {0,3})(`{3,}|~{3,})[ \t]*([^\s`]*)[^`]*$/;
const RULE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])(?:( {1,4})(?! )|( )(?= {4})|$)(.*)$/;
const DELIMITERS = /^ {0,3}\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

const cells = (line: string): string[] => {
  const inner = line.trim().replace(/^\|/, "").replace(/(?<!\\)\|$/, "");
  return inner.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
};
const startsTable = (lines: readonly string[], at: number): boolean =>
  lines[at]!.includes("|") && at + 1 < lines.length && lines[at + 1]!.includes("-") && DELIMITERS.test(lines[at + 1]!) && cells(lines[at]!).length === cells(lines[at + 1]!).length;
/** A line that ends the paragraph above it. */
const interrupts = (lines: readonly string[], at: number): boolean => {
  const line = lines[at]!;
  const item = ITEM.exec(line);
  return HEADING.test(line) || FENCE.test(line) || RULE.test(line) || QUOTE.test(line) || (item !== null && item[5] !== "" && (/^[-*+]/.test(item[2]!) || /^1[.)]/.test(item[2]!))) || startsTable(lines, at);
};

/** How deep quotes and lists may nest before the rest is drawn as plain text. */
const DEEPEST = 12;

export function parse(markdown: string): Block[] {
  return blocksOf(markdown.replace(/\r\n?/g, "\n").replace(/\t/g, "    ").split("\n"), 0);
}

function blocksOf(lines: readonly string[], depth: number): Block[] {
  if (depth > DEEPEST) return [{ t: "text", text: lines.join("\n") }];
  const blocks: Block[] = [];
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    if (line.trim() === "") {
      at += 1;
      continue;
    }
    // A note to whoever writes the document, not to who reads it.
    const noted = /^ {0,3}<!--/.test(line) ? lines.slice(at).findIndex((one) => one.includes("-->")) : -1;
    if (noted >= 0) {
      const rest = lines[at + noted]!.replace(/^[\s\S]*?-->/, "");
      at += noted + 1;
      if (rest.trim() !== "") blocks.push(...blocksOf([rest], depth + 1));
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading !== null) {
      blocks.push({ t: "heading", level: heading[1]!.length, text: (heading[2] ?? "").trim() });
      at += 1;
      continue;
    }
    const fence = FENCE.exec(line);
    if (fence !== null) {
      const close = new RegExp(`^ {0,3}${fence[2]![0]}{${fence[2]!.length},}[ \\t]*$`);
      const held: string[] = [];
      for (at += 1; at < lines.length && !close.test(lines[at]!); at += 1) held.push(lines[at]!.replace(new RegExp(`^ {0,${fence[1]!.length}}`), ""));
      at += 1;
      blocks.push({ t: "code", language: fence[3]!, text: held.join("\n") });
      continue;
    }
    if (RULE.test(line)) {
      blocks.push({ t: "line" });
      at += 1;
      continue;
    }
    if (QUOTE.test(line)) {
      const held: string[] = [];
      // A line that goes on with a quoted paragraph needs no mark of its own.
      for (; at < lines.length && (QUOTE.test(lines[at]!) || (lines[at]!.trim() !== "" && held.at(-1)!.trim() !== "" && !interrupts(lines, at))); at += 1) held.push(lines[at]!.replace(QUOTE, ""));
      // GitHub's `[!NOTE]`: the word says what the quote is.
      const label = /^\[!([A-Z]+)\]\s*$/.exec(held[0]!)?.[1];
      if (label !== undefined) held.splice(0, 1, `**${label.charAt(0)}${label.slice(1).toLowerCase()}**`, "");
      blocks.push({ t: "quote", blocks: blocksOf(held, depth + 1) });
      continue;
    }
    if (ITEM.test(line)) {
      const { list, next } = listAt(lines, at, depth);
      blocks.push(list);
      at = next;
      continue;
    }
    if (startsTable(lines, at)) {
      const head = cells(line);
      const align = cells(lines[at + 1]!).map((cell): Align => (/^:-*:$/.test(cell) ? "center" : cell.endsWith(":") ? "right" : cell.startsWith(":") ? "left" : undefined));
      const rows: string[][] = [];
      for (at += 2; at < lines.length && lines[at]!.trim() !== "" && lines[at]!.includes("|"); at += 1) {
        const row = cells(lines[at]!);
        rows.push(head.map((_, column) => row[column] ?? ""));
      }
      blocks.push({ t: "table", align, head, rows });
      continue;
    }
    if (/^ {4}/.test(line)) {
      const held: string[] = [];
      for (; at < lines.length && (/^ {4}/.test(lines[at]!) || lines[at]!.trim() === ""); at += 1) held.push(lines[at]!.slice(4));
      blocks.push({ t: "code", language: "", text: held.join("\n").trimEnd() });
      continue;
    }
    const held = [line.trimStart()];
    for (at += 1; at < lines.length && lines[at]!.trim() !== ""; at += 1) {
      const under = /^ {0,3}(=+|-+)[ \t]*$/.exec(lines[at]!);
      if (under !== null) {
        blocks.push({ t: "heading", level: under[1]!.startsWith("=") ? 1 : 2, text: held.splice(0).join(" ").trim() });
        at += 1;
        break;
      }
      if (interrupts(lines, at)) break;
      held.push(lines[at]!.trimStart());
    }
    if (held.length > 0) blocks.push({ t: "text", text: held.join("\n").trimEnd() });
  }
  return blocks;
}

function listAt(lines: readonly string[], from: number, depth: number): { list: Block; next: number } {
  const first = ITEM.exec(lines[from]!)!;
  const kind = first[2]!.slice(-1);
  const items: Item[] = [];
  let at = from;
  while (at < lines.length) {
    const mark = ITEM.exec(lines[at]!);
    if (mark === null || mark[2]!.slice(-1) !== kind || RULE.test(lines[at]!)) break;
    const indent = mark[1]!.length + mark[2]!.length + (mark[3]?.length ?? 1);
    const held = [mark[5]!];
    for (at += 1; at < lines.length; at += 1) {
      const line = lines[at]!;
      if (line.trim() === "") {
        // A blank line stays in the item only when what follows is indented into it.
        const next = lines.slice(at).find((one) => one.trim() !== "");
        if (next === undefined || next.search(/\S/) < indent) break;
        held.push("");
      } else if (line.search(/\S/) >= indent) held.push(line.slice(indent));
      else if (held.at(-1) !== "" && !interrupts(lines, at) && !ITEM.test(line)) held.push(line.trimStart());
      else break;
    }
    const box = /^\[([ xX])\][ ]+/.exec(held[0]!);
    if (box !== null) held[0] = held[0]!.slice(box[0].length);
    items.push({ ...(box === null ? {} : { done: box[1] !== " " }), blocks: blocksOf(held, depth + 1) });
    // Blank lines between two items of the same list.
    let next = at;
    while (next < lines.length && lines[next]!.trim() === "") next += 1;
    if (next < lines.length && ITEM.exec(lines[next]!)?.[2]!.slice(-1) === kind) at = next;
  }
  return { list: { t: "list", ...(/\d/.test(first[2]!) ? { start: Number.parseInt(first[2]!, 10) } : {}), items }, next: at };
}

/** Words and their marks. */
export type Inline =
  | string
  | { readonly t: "strong" | "em" | "strike"; readonly inside: readonly Inline[] }
  | { readonly t: "code"; readonly text: string }
  | { readonly t: "break" }
  | { readonly t: "link"; readonly to: string; readonly inside: readonly Inline[] };

/** An address a document may link to. Anything else, `javascript:` above all, is drawn as its words. */
export const safeLink = (to: string): string | undefined => (/^(https?:\/\/|mailto:)/i.test(to) ? to : undefined);

const INLINE = new RegExp(
  [
    /\\([!-/:-@[-`{-~])/u, // 1 an escaped sign
    /(`+)(?!`)([\s\S]*?[^`])\2(?!`)/u, // 2, 3 code
    /!?\[((?:[^\[\]\\]|\\.|\[[^\[\]]*\])*)\]\(\s*<?([^\s<>()]*(?:\([^\s()]*\)[^\s<>()]*)*)>?(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/u, // 4, 5 a link, or a picture as one
    /<(https?:\/\/[^\s<>]+|mailto:[^\s<>]+)>/u, // 6
    /\*\*(?=\S)((?:[^*]|\*(?!\*))*?\S)\*\*(?!\*)/u, // 7
    /(?<![\p{L}\p{N}_])__(?=\S)((?:[^_]|_(?!_))*?\S)__(?![\p{L}\p{N}_])/u, // 8
    /\*(?=[^\s*])((?:[^*]|\*\*(?:[^*])*\*\*)*?[^\s*])\*(?!\*)/u, // 9
    /(?<![\p{L}\p{N}_])_(?=[^\s_])([^_]*?[^\s_])_(?![\p{L}\p{N}_])/u, // 10
    /~~(?=\S)([^~]*?\S)~~/u, // 11
    /( {2,}\n|\\\n|<br\s*\/?>\n?)/u, // 12
    /(?<![\p{L}\p{N}/])(https?:\/\/(?:[^\s<>()]|\([^\s<>()]*\))*(?:\([^\s<>()]*\)|[^\s<>().,:;!?'"\]*_~]))/u, // 13, with a bracket only where it was opened in it
    /&(#\d{1,7}|#x[\da-f]{1,6}|[a-z]{2,8});/iu, // 14 a sign by its name
    /<!--[\s\S]*?-->/u,
  ]
    .map((one) => one.source)
    .join("|"),
  "gu",
);

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: "\u00a0", copy: "©", reg: "®", trade: "™", hellip: "…", mdash: "—", ndash: "–", middot: "·", bull: "•", times: "×", rarr: "→", larr: "←", euro: "€", pound: "£", deg: "°" };
/** The sign `name` stands for, or as it was written when it stands for none. */
function signOf(name: string): string {
  const code = name.startsWith("#") ? Number(name.replace("#x", "0x").replace("#X", "0x").replace("#", "")) : undefined;
  if (code === undefined) return NAMED[name] ?? `&${name};`;
  return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : `&${name};`;
}

export function inline(text: string, depth = 0): Inline[] {
  if (depth > DEEPEST) return [text];
  const out: Inline[] = [];
  let from = 0;
  const say = (words: string) => {
    const joined = words.replace(/\n/g, " ");
    if (joined === "") return;
    if (typeof out.at(-1) === "string") out[out.length - 1] = `${out.at(-1) as string}${joined}`;
    else out.push(joined);
  };
  for (const match of text.matchAll(INLINE)) {
    say(text.slice(from, match.index));
    from = match.index + match[0].length;
    const [, sign, , code, words, to, address, strong, strong2, em, em2, strike, lineBreak, bare, named] = match;
    if (sign !== undefined) say(sign);
    else if (code !== undefined) out.push({ t: "code", text: code.replace(/\n/g, " ").replace(/^ (.*\S.*) $/, "$1") });
    else if (words !== undefined) out.push({ t: "link", to: to ?? "", inside: words === "" ? [to ?? ""] : inline(words, depth + 1) });
    else if (address !== undefined || bare !== undefined) out.push({ t: "link", to: (address ?? bare)!, inside: [(address ?? bare)!.replace(/^mailto:/, "")] });
    else if (lineBreak !== undefined) out.push({ t: "break" });
    else if (named !== undefined) say(signOf(named));
    else if (strike !== undefined) out.push({ t: "strike", inside: inline(strike, depth + 1) });
    else if ((strong ?? strong2) !== undefined) out.push({ t: "strong", inside: inline((strong ?? strong2)!, depth + 1) });
    else if ((em ?? em2) !== undefined) out.push({ t: "em", inside: inline((em ?? em2)!, depth + 1) });
    // What is left is a comment, which nobody reads.
  }
  say(text.slice(from));
  return out;
}

/** The words alone, without their marks. */
export const plain = (text: string): string => {
  const words = (one: Inline): string => (typeof one === "string" ? one : one.t === "code" ? one.text : one.t === "break" ? " " : one.inside.map(words).join(""));
  return inline(text).map(words).join("");
};

/** Every address `text` links to, in order. */
const links = (text: string): string[] => {
  const within = (one: Inline): string[] => (typeof one === "string" || one.t === "code" || one.t === "break" ? [] : one.t === "link" ? [one.to] : one.inside.flatMap(within));
  return inline(text).flatMap(within);
};

/** One line of a document, for comparing: what it says, how it was written, and where it stands. */
export interface Line {
  readonly text: string;
  /** The same words with other marks count as a change of formatting. */
  readonly look: string;
  /** As it is written, with its marks. */
  readonly source: string;
  /** What its words don't say: where its links go, and whether its box is ticked. */
  readonly behind: string;
  readonly as: "heading" | "text" | "item" | "row" | "code" | "line";
  /** A heading's level, or how deep an item is nested. */
  readonly level: number;
  /** An item's own mark: a bullet, a number or a box. */
  readonly mark?: string;
}

/** A document as lines: each heading, paragraph, item, table row and line of code is one. */
export function linesOf(blocks: readonly Block[], depth = 0): Line[] {
  const line = (as: Line["as"], text: string, level = depth, mark?: string): Line => ({ as, text: as === "code" ? text : plain(text), look: `${as}${level}${mark?.replace(/\d+/, "1") ?? ""} ${text}`, source: `${as === "heading" ? `${"#".repeat(level)} ` : mark === undefined ? "" : `${mark} `}${text}`, behind: as === "code" ? "" : [/[☑☐]/.exec(mark ?? "")?.[0] ?? "", ...links(text)].join(" "), level, ...(mark === undefined ? {} : { mark }) });
  return blocks.flatMap((block): Line[] => {
    switch (block.t) {
      case "heading":
        return [line("heading", block.text, block.level)];
      case "text":
        return [line("text", block.text)];
      case "line":
        return [line("line", "")];
      case "code":
        return block.text.split("\n").map((text) => line("code", text));
      case "quote":
        return linesOf(block.blocks, depth + 1);
      case "table":
        return [block.head, ...block.rows].map((row) => line("row", row.join("  ·  ")));
      case "list":
        return block.items.flatMap((item, at) => {
          const mark = item.done !== undefined ? (item.done ? "☑" : "☐") : block.start === undefined ? "•" : `${block.start + at}.`;
          const [first, ...rest] = item.blocks;
          return first?.t === "text" ? [line("item", first.text, depth, mark), ...linesOf(rest, depth + 1)] : [line("item", "", depth, mark), ...linesOf(item.blocks, depth + 1)];
        });
    }
  });
}

/** The most a reply says in one line. */
const GIST = 160;
/** A reply in one line, and whether it says more than that. */
export function gist(markdown: string): { readonly line: string; readonly more: boolean } {
  const [first = "", ...rest] = linesOf(parse(markdown)).map((one) => one.text.trim()).filter((text) => text !== "");
  if (rest.length === 0 && first.length <= GIST) return { line: first, more: false };
  const sentence = first.split(/(?<=[.!?])\s/)[0]!;
  return { line: sentence.length <= GIST ? sentence : `${sentence.slice(0, GIST).replace(/\s\S*$/, "")}…`, more: true };
}
