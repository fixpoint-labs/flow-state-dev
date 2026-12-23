/** Reads Excel and Word files in the page. Both are zip archives of XML; only text comes out, and nothing in them runs. */
import type { Marks, Read, Rows } from "./table";

/** No part of an archive may unpack to more than this, so a small file can't fill the memory. */
const LARGEST = 60_000_000;
/** Rows and columns past this are formatting, not a form. */
const FARTHEST = 20_000;
export class Unreadable extends Error {}

/** A file in a zip archive, packed as it is stored. `entry` is its line in the archive's own list. */
export interface Part {
  readonly name: string;
  readonly method: number;
  readonly data: Uint8Array;
  readonly entry: Uint8Array;
}
export function partsOf(bytes: Uint8Array): Part[] {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Unreadable("This file can't be opened. It may be damaged, or protected with a password.");
  const parts: Part[] = [];
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0 && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; left -= 1) {
    const [method, packed, nameLength, header] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint32(at + 42, true)];
    const next = at + 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
    parts.push({ name: new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength)), method, data: bytes.subarray(start, start + packed), entry: bytes.subarray(at, next) });
    at = next;
  }
  return parts;
}
/** The parts whose names `wanted` takes, unpacked as text. */
export async function unpack(parts: readonly Part[], wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const texts = new Map<string, string>();
  let budget = LARGEST;
  for (const { name, method, data } of parts) {
    if (!wanted(name)) continue;
    const text = method === 0 ? new TextDecoder().decode(data) : await inflate(data, budget);
    budget -= text.length;
    texts.set(name, text);
  }
  return texts;
}
async function inflate(data: Uint8Array, budget: number): Promise<string> {
  const reader = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const decoder = new TextDecoder();
  let text = "";
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    text += decoder.decode(value, { stream: true });
    if (text.length > budget) {
      await reader.cancel();
      throw new Unreadable("This file is too large to open.");
    }
  }
}

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };
const decode = (text: string): string => text.replace(/&(#x[\da-f]+|#\d+|\w+);/gi, (all, name: string) => (name[0] !== "#" ? (NAMED[name] ?? all) : String.fromCodePoint(Math.min(0x10ffff, name[1]!.toLowerCase() === "x" ? parseInt(name.slice(2), 16) : Number(name.slice(1))))));
export const attribute = (tag: string, name: string): string | undefined => {
  const found = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}="([^"]*)"`).exec(tag);
  return found === null ? undefined : decode(found[1]!);
};
/** The elements `tag` of `xml`, whatever prefix it uses: attributes and inside. */
const elements = (xml: string, tag: string): { tag: string; inside: string }[] =>
  [...xml.replace(new RegExp(`<((?:\\w+:)?${tag})(\\s[^>]*)?/>`, "g"), "<$1$2></$1>").matchAll(new RegExp(`<(?:\\w+:)?${tag}(\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, "g"))].map((found) => ({ tag: found[1] ?? "", inside: found[2]! }));
export const tags = (xml: string, tag: string): string[] => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\s([^>]*)>`, "g"))].map((found) => ` ${found[1]!}`);
/** A cell's words. Reading aids for Japanese (`rPh`) aren't part of them. */
const words = (xml: string): string => elements(xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t").map((one) => decode(one.inside)).join("");

export const columnAt = (reference: string): number => [...reference.replace(/\d+$/, "")].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

export interface Box {
  readonly top: number;
  readonly left: number;
  readonly bottom: number;
  readonly right: number;
}
/** "B2:D4", "B2" and "B:B", counted from 0. */
export function boxOf(reference: string): Box | undefined {
  const found = /^\$?([A-Z]{0,3})\$?(\d*)(?::\$?([A-Z]{0,3})\$?(\d*))?$/.exec(reference.trim());
  if (found === null) return undefined;
  const [, left, top, right = left, bottom = top] = found;
  return { left: left === "" ? 0 : columnAt(left!), top: top === "" ? 0 : Number(top) - 1, right: right === "" ? Infinity : columnAt(right!), bottom: bottom === "" ? Infinity : Number(bottom) - 1 };
}
export const holds = (box: Box, row: number, column: number): boolean => row >= box.top && row <= box.bottom && column >= box.left && column <= box.right;

export interface Sheet extends Read {
  /** Its part in the archive. */
  readonly path: string;
  readonly marks: Marks;
}
/** The parts of a workbook that hold its sheets and their words. */
export const WORKBOOK = /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/;
/** A workbook's visible sheets that hold any text, each row where the sheet has it. */
export const readWorkbook = async (bytes: Uint8Array): Promise<Sheet[]> => sheetsOf(await unpack(partsOf(bytes), (name) => WORKBOOK.test(name)));
export function sheetsOf(parts: ReadonlyMap<string, string>): Sheet[] {
  const book = parts.get("xl/workbook.xml");
  if (book === undefined) throw new Unreadable("This isn't an Excel workbook. Save it as .xlsx or .csv and try again.");
  const shared = elements(parts.get("xl/sharedStrings.xml") ?? "", "si").map((one) => words(one.inside));
  const targets = new Map(tags(parts.get("xl/_rels/workbook.xml.rels") ?? "", "Relationship").map((tag) => [attribute(tag, "Id"), attribute(tag, "Target")]));
  const all = tags(book, "sheet").map((tag) => ({ name: attribute(tag, "name") ?? "Sheet", hidden: (attribute(tag, "state") ?? "visible") !== "visible", path: `xl/${targets.get(attribute(tag, "id"))?.replace(/^\/?(xl\/)?/, "")}` }));
  const read = new Map<string, ReturnType<typeof cellsIn>>();
  const cells = (path: string) => {
    if (!read.has(path)) read.set(path, cellsIn(parts.get(path) ?? "", shared));
    return read.get(path)!;
  };
  const names = new Map(elements(book, "definedName").map((one) => [attribute(one.tag, "name")?.toLowerCase(), decode(one.inside)]));
  /** What a drop-down's formula lists: words in quotes, or the cells it points at. */
  const listed = (formula: string, on: string, deep = false): readonly string[] => {
    const text = formula.trim().replace(/^=/, "");
    if (/^".*"$/s.test(text)) return text.slice(1, -1).split(",").map((one) => one.trim()).filter(Boolean);
    const [, quoted, bare, reference] = /^(?:(?:'((?:[^']|'')+)'|([^'!]+))!)?([^!]+)$/.exec(text) ?? [];
    const box = boxOf(reference ?? "");
    const sheet = quoted?.replace(/''/g, "'") ?? bare;
    const path = sheet === undefined ? on : all.find((one) => one.name === sheet)?.path;
    if (box !== undefined && path !== undefined) return cells(path).rows.slice(box.top, Math.min(box.bottom, box.top + 500) + 1).flatMap((row) => row.slice(box.left, box.right + 1)).filter(Boolean);
    const named = names.get(text.toLowerCase());
    return named === undefined || deep ? [] : listed(named, on, true);
  };
  return all.flatMap(({ name, hidden, path }) => {
    if (hidden) return [];
    const { rows, formulas } = cells(path);
    if (!rows.some((row) => row.some((cell) => cell !== ""))) return [];
    let lists: { boxes: Box[]; options: readonly string[] }[] | undefined;
    const options = (row: number, column: number) => {
      lists ??= elements(parts.get(path)!, "dataValidation").flatMap(({ tag, inside }) =>
        attribute(tag, "type") !== "list" ? [] : [{ boxes: (attribute(tag, "sqref") ?? elements(inside, "sqref")[0]?.inside ?? "").split(/\s+/).flatMap((one) => boxOf(one) ?? []), options: listed(decode((elements(inside, "formula1")[0]?.inside ?? "").replace(/<[^>]*>/g, "")), path) }],
      );
      return lists.find((list) => list.boxes.some((box) => holds(box, row, column)))?.options;
    };
    return [{ name, path, rows, marks: { formula: (row, column) => formulas.has(`${row} ${column}`), options } }];
  });
}
function cellsIn(xml: string, shared: readonly string[]): { rows: Rows; formulas: ReadonlySet<string> } {
  const rows: Rows = [];
  const formulas = new Set<string>();
  for (const row of elements(xml, "row")) {
    const at = Number(attribute(row.tag, "r") ?? rows.length + 1) - 1;
    if (!(at >= 0 && at < FARTHEST)) continue;
    while (rows.length <= at) rows.push([]);
    let next = 0;
    for (const cell of elements(row.inside, "c")) {
      const reference = attribute(cell.tag, "r");
      const column = reference === undefined ? next : columnAt(reference);
      if (column < 0 || column >= FARTHEST) continue;
      next = column + 1;
      if (/<(\w+:)?f[\s>/]/.test(cell.inside)) formulas.add(`${at} ${column}`);
      const type = attribute(cell.tag, "t");
      const value = decode(elements(cell.inside, "v")[0]?.inside ?? "");
      const said = (type === "s" ? (shared[Number(value)] ?? "") : type === "inlineStr" ? words(cell.inside) : type === "b" ? (value === "1" ? "TRUE" : "FALSE") : type === "e" ? "" : value).trim();
      if (said === "") continue;
      const line = rows[at]!;
      while (line.length <= column) line.push("");
      line[column] = said;
    }
  }
  return { rows, formulas };
}

/** A Word document's text: a line for each paragraph, and table cells side by side. */
export async function readWord(bytes: Uint8Array): Promise<string> {
  const xml = (await unpack(partsOf(bytes), (name) => name === "word/document.xml")).get("word/document.xml");
  if (xml === undefined) throw new Unreadable("This isn't a Word document. Save it as .docx and try again.");
  const paragraph = (inside: string) => words(inside.replace(/<(?:\w+:)?(tab|br|cr)(\s[^>]*)?\/>/g, "<t> </t>"));
  const lines = (part: string) => elements(part, "p").map((one) => paragraph(one.inside).trim());
  return xml
    .split(/(<(?:\w+:)?tbl>[\s\S]*?<\/(?:\w+:)?tbl>)/)
    .flatMap((part) => (/^<(?:\w+:)?tbl>/.test(part) ? elements(part, "tr").map((row) => elements(row.inside, "tc").map((cell) => lines(cell.inside).join(" ").trim()).join(" | ")) : lines(part)))
    .filter((line) => line !== "")
    .join("\n\n");
}

export function toBase64(bytes: Uint8Array): string {
  let text = "";
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  return btoa(text);
}
export const fromBase64 = (text: string): Uint8Array => Uint8Array.from(atob(text), (char) => char.charCodeAt(0));
