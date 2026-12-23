/** Reads Excel and Word files in the page. Both are zip archives of XML; only text comes out, and nothing in them runs. */
import type { Read, Rows } from "./table";

/** No part of an archive may unpack to more than this, so a small file can't fill the memory. */
const LARGEST = 60_000_000;
/** Rows and columns past this are formatting, not a form. */
const FARTHEST = 20_000;
export class Unreadable extends Error {}

/** The parts of a zip archive whose names `wanted` takes, unpacked as text. */
async function unzip(bytes: Uint8Array, wanted: (name: string) => boolean): Promise<Map<string, string>> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = bytes.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Unreadable("This file can't be opened. It may be damaged, or protected with a password.");
  const parts = new Map<string, string>();
  let budget = LARGEST;
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0 && at + 46 <= bytes.length && view.getUint32(at, true) === 0x02014b50; left -= 1) {
    const [method, packed, nameLength, extra, comment, header] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)];
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
    at += 46 + nameLength + extra + comment;
    if (!wanted(name)) continue;
    const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
    const data = bytes.subarray(start, start + packed);
    const text = method === 0 ? new TextDecoder().decode(data) : await inflate(data, budget);
    budget -= text.length;
    parts.set(name, text);
  }
  return parts;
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
const attribute = (tag: string, name: string): string | undefined => {
  const found = new RegExp(`(?:^|\\s)(?:\\w+:)?${name}="([^"]*)"`).exec(tag);
  return found === null ? undefined : decode(found[1]!);
};
/** The elements `tag` of `xml`, whatever prefix it uses: attributes and inside. */
const elements = (xml: string, tag: string): { tag: string; inside: string }[] =>
  [...xml.replace(new RegExp(`<((?:\\w+:)?${tag})(\\s[^>]*)?/>`, "g"), "<$1$2></$1>").matchAll(new RegExp(`<(?:\\w+:)?${tag}(\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, "g"))].map((found) => ({ tag: found[1] ?? "", inside: found[2]! }));
const tags = (xml: string, tag: string): string[] => [...xml.matchAll(new RegExp(`<(?:\\w+:)?${tag}\\s([^>]*)>`, "g"))].map((found) => ` ${found[1]!}`);
/** A cell's words. Reading aids for Japanese (`rPh`) aren't part of them. */
const words = (xml: string): string => elements(xml.replace(/<(?:\w+:)?rPh[\s\S]*?<\/(?:\w+:)?rPh>/g, ""), "t").map((one) => decode(one.inside)).join("");

const columnAt = (reference: string): number => [...reference.replace(/\d+$/, "")].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) - 1;

/** A workbook's visible sheets that hold any text, each row where the sheet has it. */
export async function readWorkbook(bytes: Uint8Array): Promise<Read[]> {
  const parts = await unzip(bytes, (name) => /^xl\/(workbook\.xml|_rels\/workbook\.xml\.rels|sharedStrings\.xml|worksheets\/[^/]+\.xml)$/.test(name));
  const book = parts.get("xl/workbook.xml");
  if (book === undefined) throw new Unreadable("This isn't an Excel workbook. Save it as .xlsx or .csv and try again.");
  const shared = elements(parts.get("xl/sharedStrings.xml") ?? "", "si").map((one) => words(one.inside));
  const targets = new Map(tags(parts.get("xl/_rels/workbook.xml.rels") ?? "", "Relationship").map((tag) => [attribute(tag, "Id"), attribute(tag, "Target")]));
  const sheets: Read[] = [];
  for (const tag of tags(book, "sheet")) {
    if ((attribute(tag, "state") ?? "visible") !== "visible") continue;
    const target = targets.get(attribute(tag, "id"))?.replace(/^\/?(xl\/)?/, "");
    const rows: Rows = [];
    for (const row of elements(parts.get(`xl/${target}`) ?? "", "row")) {
      const at = Number(attribute(row.tag, "r") ?? rows.length + 1) - 1;
      if (!(at >= 0 && at < FARTHEST)) continue;
      while (rows.length <= at) rows.push([]);
      let next = 0;
      for (const cell of elements(row.inside, "c")) {
        const reference = attribute(cell.tag, "r");
        const column = reference === undefined ? next : columnAt(reference);
        if (column < 0 || column >= FARTHEST) continue;
        next = column + 1;
        const type = attribute(cell.tag, "t");
        const value = decode(elements(cell.inside, "v")[0]?.inside ?? "");
        const said = (type === "s" ? (shared[Number(value)] ?? "") : type === "inlineStr" ? words(cell.inside) : type === "b" ? (value === "1" ? "TRUE" : "FALSE") : type === "e" ? "" : value).trim();
        if (said === "") continue;
        const line = rows[at]!;
        while (line.length <= column) line.push("");
        line[column] = said;
      }
    }
    if (rows.some((row) => row.some((cell) => cell !== ""))) sheets.push({ name: attribute(tag, "name") ?? "Sheet", rows });
  }
  return sheets;
}

/** A Word document's text: a line for each paragraph, and table cells side by side. */
export async function readWord(bytes: Uint8Array): Promise<string> {
  const xml = (await unzip(bytes, (name) => name === "word/document.xml")).get("word/document.xml");
  if (xml === undefined) throw new Unreadable("This isn't a Word document. Save it as .docx and try again.");
  const paragraph = (inside: string) => words(inside.replace(/<(?:\w+:)?(tab|br|cr)(\s[^>]*)?\/>/g, "<t> </t>"));
  const lines = (part: string) => elements(part, "p").map((one) => paragraph(one.inside).trim());
  return xml
    .split(/(<(?:\w+:)?tbl>[\s\S]*?<\/(?:\w+:)?tbl>)/)
    .flatMap((part) => (/^<(?:\w+:)?tbl>/.test(part) ? elements(part, "tr").map((row) => elements(row.inside, "tc").map((cell) => lines(cell.inside).join(" ").trim()).join(" | ")) : lines(part)))
    .filter((line) => line !== "")
    .join("\n\n");
}
