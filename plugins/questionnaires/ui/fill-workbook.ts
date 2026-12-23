/**
 * Writes answers into the customer's own Excel file. Only the answer cells change: every other part of
 * the archive is copied as it is stored, and the sheets keep every byte around those cells.
 */
import { boxOf, columnAt, holds, type Part, partsOf, type Sheet, sheetsOf, tags, attribute, Unreadable, unpack, WORKBOOK } from "./files";
import type { Columns } from "./rules";
import { choiceOf, findColumns, isPrompt, joined, newColumn, type Out, placed, questionsOf } from "./table";

export interface Fill {
  readonly name: string;
  readonly columns: Columns;
  readonly loose: readonly number[];
  readonly out: readonly Out[];
}
/** A cell that was left for the user, and why: `at` is the place of its sheet among the fills. */
export interface Left {
  readonly at: number;
  readonly row: number;
  readonly sheet: string;
  readonly cell: string;
  readonly why: "choice" | "list" | "formula" | "merged";
}
/** A visible sheet that no answers were meant for, and how many questions with a place for an answer it seems to hold. */
export interface Other {
  readonly name: string;
  readonly questions: number;
}
export const letters = (column: number): string => (column < 26 ? "" : letters(Math.floor(column / 26) - 1)) + String.fromCharCode(65 + (column % 26));

export async function fillWorkbook(bytes: Uint8Array, fills: readonly Fill[]): Promise<{ bytes: Uint8Array; left: Left[]; others: Other[] }> {
  const parts = partsOf(bytes);
  const texts = await unpack(parts, (name) => WORKBOOK.test(name));
  const sheets = sheetsOf(texts);
  const changed = new Map<string, string>();
  const left: Left[] = [];
  for (const [index, { name, columns, loose, out }] of fills.entries()) {
    const sheet = sheets.find((one) => one.name === name);
    if (sheet === undefined) throw new Unreadable(`The file has no sheet “${name}” any more.`);
    const { rows, marks, path } = sheet;
    const xml = texts.get(path)!;
    const merged = tags(xml, "mergeCell").flatMap((tag) => boxOf(attribute(tag, "ref") ?? "") ?? []);
    const added = newColumn(rows);
    const answerAt = columns.answer ?? added.column;
    const cells = new Map<number, Map<number, string>>();
    /** Put `text` in a cell, or in the one it is merged into. What the form works out itself stays. */
    const put = (row: number, column: number, text: string): void => {
      const box = merged.find((one) => holds(one, row, column));
      const at = box?.left ?? column;
      const was = rows[row]?.[at] ?? "";
      // An answer nobody approved takes nothing out but an older answer.
      if (text === "" && (was === "" || isPrompt(was))) return;
      if (marks.formula(row, at) || (box !== undefined && box.top !== row)) {
        if (text !== "") left.push({ at: index, row, sheet: name, cell: `${letters(at)}${row + 1}`, why: marks.formula(row, at) ? "formula" : "merged" });
        return;
      }
      if (text !== was) cells.set(row, (cells.get(row) ?? new Map<number, string>()).set(at, text));
    };
    if (columns.answer === null && added.row !== -1) put(added.row, answerAt, "Answer");
    const unchosen = (one: Out) => left.push({ at: index, row: one.row, sheet: name, cell: `${letters(columns.choice!)}${one.row + 1}`, why: one.choice === null ? "choice" : "list" });
    for (const one of out) {
      let { choice, answer } = placed(one, columns, loose);
      if (columns.choice !== null) {
        const options = marks.options(one.row, columns.choice);
        if (options !== undefined && options.length > 0 && (choice !== "" || answer !== "")) {
          const fits = options.find((option) => (one.choice === null ? option === answer : choiceOf(option) === one.choice));
          if (fits === undefined) {
            unchosen(one);
            answer = joined(one);
          } else if (one.choice === null) answer = "";
          choice = fits ?? "";
        } else if (choice === "" && answer !== "") unchosen(one);
        put(one.row, columns.choice, choice);
      }
      put(one.row, answerAt, answer);
    }
    if (cells.size > 0) changed.set(path, withCells(changed.get(path) ?? xml, cells));
  }
  // Scores and guidance that read the answers were worked out without them.
  if (changed.size > 0 && [...texts].some(([path, xml]) => path.startsWith("xl/worksheets/") && /<(\w+:)?f[\s>]/.test(xml))) changed.set("xl/workbook.xml", recalculating(texts.get("xl/workbook.xml")!));
  return { bytes: await packed(parts, changed), left, others: sheets.flatMap((sheet) => (fills.some((one) => one.name === sheet.name) ? [] : [{ name: sheet.name, questions: askedOn(sheet) }])) };
}

function askedOn({ rows, marks }: Sheet): number {
  const columns = findColumns(rows);
  return columns === undefined || (columns.choice === null && columns.answer === null) ? 0 : questionsOf(rows, columns, marks).length;
}
const escaped = (text: string): string =>
  text
    // Characters that XML can't hold.
    .replace(/[\0-\x08\x0B\x0C\x0E-\x1F\uFFFE\uFFFF]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g, "")
    .replace(/\r\n?/g, "\n")
    // Excel reads "_x000D_" as a character by its number.
    .replace(/_(?=x[\da-f]{4}_)/gi, "_x005F_")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");

const ROW = /<((?:\w+:)?)row(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/\1row>)/g;
const CELL = /<((?:\w+:)?)c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/\1c>)/g;
/** A sheet's XML with the text of some cells replaced. Each keeps its look; text in a cell is never run as a formula. */
function withCells(xml: string, cells: ReadonlyMap<number, ReadonlyMap<number, string>>): string {
  const [, before, open, prefix, body, close, after] = /^([\s\S]*?)(<((?:\w+:)?)sheetData(?:\s[^>]*)?>)([\s\S]*)(<\/\3sheetData>)([\s\S]*)$/.exec(xml) ?? [];
  if (body === undefined) throw new Unreadable("This sheet can't be written to.");
  const cell = (row: number, column: number, text: string, attributes = ""): string => {
    const tag = `<${prefix}c r="${letters(column)}${row + 1}"${attributes.replace(/\s(?:r|t)="[^"]*"/g, "")}`;
    return text === "" ? `${tag}/>` : `${tag} t="inlineStr"><${prefix}is><${prefix}t xml:space="preserve">${escaped(text)}</${prefix}t></${prefix}is></${prefix}c>`;
  };
  const inRow = (row: number, inside: string): string => {
    const waiting = [...cells.get(row)!].sort(([a], [b]) => a - b);
    let next = 0;
    const upTo = (column: number) => {
      let made = "";
      while (waiting.length > 0 && waiting[0]![0] < column) made += cell(row, ...waiting.shift()!);
      return made;
    };
    const done = inside.replace(CELL, (all: string, _prefix: string, attributes = "") => {
      const reference = attribute(attributes, "r");
      const column = reference === undefined ? next : columnAt(reference);
      next = column + 1;
      const made = upTo(column);
      return made + (waiting[0]?.[0] === column ? cell(row, column, waiting.shift()![1], attributes) : all);
    });
    return done + upTo(Infinity);
  };
  const missing = [...cells.keys()].sort((a, b) => a - b);
  let count = 0;
  const upTo = (row: number) => {
    let made = "";
    while (missing.length > 0 && missing[0]! < row) {
      const at = missing.shift()!;
      made += `<${prefix}row r="${at + 1}">${inRow(at, "")}</${prefix}row>`;
    }
    return made;
  };
  const rows = body.replace(ROW, (all: string, _prefix: string, attributes = "", inside = "") => {
    const row = Number(attribute(attributes, "r") ?? count + 1) - 1;
    count = row + 1;
    const made = upTo(row);
    if (missing[0] !== row) return made + all;
    missing.shift();
    // `spans` is a hint about which columns are filled, and may no longer be true.
    return `${made}<${prefix}row${attributes.replace(/\sspans="[^"]*"/, "")}>${inRow(row, inside)}</${prefix}row>`;
  });
  return `${before}${open}${rows}${upTo(Infinity)}${close}${after}`;
}

/** Have Excel work the formulas out again when it opens the file. */
function recalculating(book: string): string {
  const calculation = /<((?:\w+:)?)calcPr(\s[^>]*?)?(\/?)>/.exec(book);
  if (calculation !== null) return book.replace(calculation[0], () => `<${calculation[1]}calcPr${(calculation[2] ?? "").replace(/\sfullCalcOnLoad="[^"]*"/, "")} fullCalcOnLoad="1"${calculation[3]}>`);
  // It stands after the names, or where there are none, after the sheets and links.
  const ends = [...book.matchAll(/<\/((?:\w+:)?)(sheets|functionGroups|externalReferences|definedNames)>/g)].at(-1);
  if (ends === undefined) return book;
  const at = ends.index + ends[0].length;
  return `${book.slice(0, at)}<${ends[1]}calcPr fullCalcOnLoad="1"/>${book.slice(at)}`;
}

const CRC = Uint32Array.from({ length: 256 }, (_, byte) => Array.from({ length: 8 }).reduce<number>((crc) => (crc & 1 ? 0xedb88320 ^ (crc >>> 1) : crc >>> 1), byte));
const crcOf = (bytes: Uint8Array): number => (bytes.reduce((crc, byte) => CRC[(crc ^ byte) & 0xff]! ^ (crc >>> 8), 0xffffffff) ^ 0xffffffff) >>> 0;
/** The archive again, with the texts of some parts replaced. */
async function packed(parts: readonly Part[], changed: ReadonlyMap<string, string>): Promise<Uint8Array> {
  const [files, list]: [Uint8Array[], Uint8Array[]] = [[], []];
  let at = 0;
  for (const part of parts) {
    const entry = part.entry.slice();
    const view = new DataView(entry.buffer);
    const text = changed.get(part.name);
    let { data } = part;
    if (text !== undefined) {
      const plain = new TextEncoder().encode(text);
      data = new Uint8Array(await new Response(new Blob([plain]).stream().pipeThrough(new CompressionStream("deflate-raw"))).arrayBuffer());
      view.setUint16(10, 8, true);
      view.setUint32(16, crcOf(plain), true);
      view.setUint32(20, data.length, true);
      view.setUint32(24, plain.length, true);
    }
    // The sizes stand before the data here, so the flag that says they follow it goes.
    view.setUint16(8, view.getUint16(8, true) & ~8, true);
    view.setUint32(42, at, true);
    const nameLength = view.getUint16(28, true);
    const head = new Uint8Array(30 + nameLength);
    new DataView(head.buffer).setUint32(0, 0x04034b50, true);
    head.set(entry.subarray(6, 6 + 24), 4);
    // The list's extra fields aren't the local ones, which nothing needs.
    new DataView(head.buffer).setUint16(28, 0, true);
    head.set(entry.subarray(46, 46 + nameLength), 30);
    files.push(head, data);
    list.push(entry);
    at += head.length + data.length;
  }
  const size = list.reduce((sum, one) => sum + one.length, 0);
  const end = new Uint8Array(22);
  const view = new DataView(end.buffer);
  view.setUint32(0, 0x06054b50, true);
  view.setUint16(8, list.length, true);
  view.setUint16(10, list.length, true);
  view.setUint32(12, size, true);
  view.setUint32(16, at, true);
  return new Uint8Array(await new Blob([...files, ...list, end] as BlobPart[]).arrayBuffer());
}
