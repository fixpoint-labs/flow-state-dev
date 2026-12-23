/**
 * What a picked file is sent as. PDFs and text go as they are, and the app takes out a PDF's words.
 * The app takes no Word files, so their words are taken out here: a .docx is a zip of XML.
 */
import { Refused } from "./rules";

const TEXT: Record<string, string> = { txt: "text/plain", text: "text/plain", md: "text/markdown", markdown: "text/markdown" };
export const ACCEPT = ".pdf,.docx,.txt,.md";
const MOST_BYTES = 20 * 1024 * 1024;
/** A document's XML can be far larger than its file. Past this it isn't one a person wrote. */
const MOST_XML = 60 * 1024 * 1024;

export async function wordsOf(file: File): Promise<{ data: Blob; mediaType: string }> {
  const kind = file.name.split(".").pop()?.toLowerCase() ?? "";
  if (file.size > MOST_BYTES) throw new Refused("It's over 20 MB.");
  if (file.size === 0) throw new Refused("It's empty.");
  if (kind === "pdf") return { data: file, mediaType: "application/pdf" };
  if (kind === "docx") return { data: new Blob([await docxWords(new Uint8Array(await file.arrayBuffer()))]), mediaType: "text/plain" };
  if (kind === "doc") throw new Refused("It's an old Word file. Save it as .docx or PDF first.");
  const mediaType = TEXT[kind];
  if (mediaType === undefined) throw new Refused("Only PDF, Word (.docx) and text files can be read.");
  return { data: file, mediaType };
}

const NOT_WORD = "It can't be opened as a Word file. It may be damaged or locked with a password.";

/** A zip entry's bytes, found through the zip's directory. */
async function unzipped(zip: Uint8Array, wanted: string): Promise<Uint8Array | undefined> {
  const view = new DataView(zip.buffer, zip.byteOffset, zip.byteLength);
  let end = zip.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw new Refused(NOT_WORD);
  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left -= 1) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Refused(NOT_WORD);
    const [method, packed, size] = [view.getUint16(at + 10, true), view.getUint32(at + 20, true), view.getUint32(at + 24, true)];
    const [name, extra, comment, local] = [view.getUint16(at + 28, true), view.getUint16(at + 30, true), view.getUint16(at + 32, true), view.getUint32(at + 42, true)];
    if (new TextDecoder().decode(zip.subarray(at + 46, at + 46 + name)) === wanted) {
      if (size > MOST_XML) throw new Refused("It holds too much to read.");
      const from = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true);
      const bytes = zip.slice(from, from + packed);
      if (method === 0) return bytes;
      if (method !== 8) throw new Refused(NOT_WORD);
      return inflated(bytes);
    }
    at += 46 + name + extra + comment;
  }
  return undefined;
}
async function inflated(bytes: Uint8Array<ArrayBuffer>): Promise<Uint8Array> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("deflate-raw")).getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  // Counted as it comes: the size a zip claims needn't be true.
  for (let total = 0; ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.length;
    if (total > MOST_XML) {
      await reader.cancel();
      throw new Refused("It holds too much to read.");
    }
    parts.push(value as Uint8Array<ArrayBuffer>);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

/** A paragraph's words. Text that a tracked change deleted is left out, and what it added is kept: the document as it stands. */
function paragraph(node: Element): string {
  let said = "";
  const walk = (from: Element) => {
    for (const child of from.children) {
      // By name alone: Word writes one of two namespaces, by how the file was saved.
      const name = child.localName;
      if (name === "t") said += child.textContent ?? "";
      else if (name === "tab") said += "\t";
      else if (name === "br" || name === "cr") said += "\n";
      else if (name === "noBreakHyphen") said += "-";
      // A text box's own paragraphs stand inside this one.
      else if (name === "p") said += `\n${paragraph(child)}\n`;
      // A text box is stored twice, the second time for old versions of Word.
      else if (name !== "del" && name !== "moveFrom" && name !== "instrText" && name !== "pPr" && name !== "Fallback") walk(child);
    }
  };
  walk(node);
  return said;
}
async function docxWords(zip: Uint8Array): Promise<string> {
  let lines: string[];
  try {
    const main = await unzipped(zip, "word/document.xml");
    if (main === undefined) throw new Refused(NOT_WORD);
    const page = new DOMParser().parseFromString(new TextDecoder().decode(main), "application/xml");
    if (page.getElementsByTagName("parsererror").length > 0) throw new Refused(NOT_WORD);
    lines = blocks([...page.documentElement.children].find((one) => one.localName === "body"));
    for (const name of ["word/footnotes.xml", "word/endnotes.xml"]) {
      const notes = await unzipped(zip, name);
      if (notes !== undefined) lines.push(...blocks(new DOMParser().parseFromString(new TextDecoder().decode(notes), "application/xml").documentElement));
    }
  } catch (error) {
    if (error instanceof Refused) throw error;
    throw new Refused(NOT_WORD);
  }
  const words = lines.join("\n\n").replace(/\n{3,}/g, "\n\n").trim();
  if (words === "") throw new Refused("There are no words in it.");
  return words;
}
/** A row's cells. A form field stands around the cell it fills. */
const cellsOf = (row: Element): Element[] => [...row.children].flatMap((one) => (one.localName === "tc" ? [one] : ["sdt", "sdtContent", "customXml", "ins"].includes(one.localName) ? cellsOf(one) : []));
/** Whether a tracked change took this row out. Word leaves its words in place and only says so here. */
const isGone = (row: Element): boolean => [...row.children].some((one) => one.localName === "trPr" && [...one.children].some((mark) => mark.localName === "del"));
/** The paragraphs, and each table row on one line with its cells apart. */
function blocks(from: Element | undefined): string[] {
  const lines: string[] = [];
  for (const child of from?.children ?? []) {
    if (child.localName === "p") lines.push(paragraph(child));
    else if (child.localName === "tr" && isGone(child)) continue;
    else if (child.localName === "tr") lines.push(cellsOf(child).map((cell) => blocks(cell).join(" ")).join(" | "));
    else if (child.localName !== "sectPr" && child.localName !== "del") lines.push(...blocks(child));
  }
  return lines.filter((line) => line.trim() !== "");
}
