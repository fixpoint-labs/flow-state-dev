/** Ways out for one version: copy, download, print. */
import { pictureOf } from "./drawing-view";

/** The document as it is drawn, as HTML that keeps its look in a mail or another editor: no classes, and boxes as signs. */
function htmlOf(drawn: Element): string {
  const copy = drawn.cloneNode(true) as Element;
  for (const box of copy.querySelectorAll("input")) box.replaceWith(box.hasAttribute("checked") || box.checked ? "☑ " : "☐ ");
  // A link within the document leads nowhere outside it.
  for (const button of copy.querySelectorAll("button")) button.replaceWith(...button.childNodes);
  for (const one of copy.querySelectorAll("*")) for (const { name } of [...one.attributes]) if (!["href", "start", "style"].includes(name)) one.removeAttribute(name);
  return copy.innerHTML;
}

const REFUSED = "The browser didn’t allow copying. Download it instead.";
export async function copyText(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    throw new Error(REFUSED);
  }
}
/** Copy a document with its headings, lists and tables, for Docs, Word or a mail. */
export async function copyFormatted(drawn: Element, markdown: string): Promise<void> {
  try {
    await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([htmlOf(drawn)], { type: "text/html" }), "text/plain": new Blob([markdown], { type: "text/plain" }) })]);
  } catch {
    throw new Error(REFUSED);
  }
}

export function download(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  Object.assign(document.createElement("a"), { href: url, download: name }).click();
  // The browser reads it after this turn.
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** The longest side of a downloaded PNG. */
const PNG = 2_400;
export async function downloadPng(name: string, svg: string): Promise<void> {
  const image = new Image();
  image.src = pictureOf(svg);
  await image.decode().catch(() => {
    throw new Error("This drawing couldn’t be turned into a picture. Download the SVG instead.");
  });
  const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
  const width = Number(box?.[1]) || image.naturalWidth || 800;
  const height = Number(box?.[2]) || image.naturalHeight || 600;
  const scale = PNG / Math.max(width, height);
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(width * scale), height: Math.round(height * scale) });
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (blob === null) throw new Error("This drawing couldn’t be turned into a picture. Download the SVG instead.");
  download(name, blob, "image/png");
}

/** A table with more columns than this gets smaller letters, and one with more than the second a page on its side. */
const COLUMNS = { small: 6, turned: 9 };
const PRINT = `@page{margin:20mm}body{font:11pt/1.5 Georgia,"Times New Roman",serif;color:#111}h1,h2,h3,h4{font-family:system-ui,sans-serif;line-height:1.2;break-after:avoid}h1{font-size:20pt}h2{font-size:14pt}h3{font-size:12pt}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #bbb;padding:4pt 6pt;text-align:left;vertical-align:top;overflow-wrap:anywhere}table.small{font-size:8.5pt}table.small :is(th,td){padding:3pt 4pt}tr,pre,blockquote{break-inside:avoid}pre{white-space:pre-wrap;font-size:9pt;background:#f4f4f4;padding:6pt}code{font-family:ui-monospace,monospace;font-size:.92em}blockquote{margin-left:0;padding-left:10pt;border-left:2pt solid #bbb;color:#444}`;
/** The browser's print window for a document alone, which also saves a PDF. */
export function print(drawn: Element, title: string): void {
  const frame = document.createElement("iframe");
  Object.assign(frame.style, { position: "fixed", width: "0", height: "0", border: "0" });
  frame.setAttribute("aria-hidden", "true");
  document.body.append(frame);
  const page = frame.contentDocument!;
  page.title = title;
  page.head.append(Object.assign(page.createElement("style"), { textContent: PRINT }));
  // What is put in was drawn here from Markdown, so it holds no HTML of the document's own.
  page.body.innerHTML = htmlOf(drawn);
  // Paper doesn't scroll, so what doesn't fit would be cut off.
  const tables = [...page.querySelectorAll("table")];
  for (const table of tables) if ((table.rows[0]?.cells.length ?? 0) > COLUMNS.small) table.className = "small";
  if (tables.some((table) => (table.rows[0]?.cells.length ?? 0) > COLUMNS.turned)) page.head.append(Object.assign(page.createElement("style"), { textContent: "@page{size:landscape;margin:12mm}" }));
  // A PDF takes its name from the page that prints it.
  const name = document.title;
  frame.contentWindow!.addEventListener("afterprint", () => {
    document.title = name;
    frame.remove();
  });
  document.title = title;
  frame.contentWindow!.focus();
  frame.contentWindow!.print();
}
