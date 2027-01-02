/** Ways out for one version: copy, download, print. */
import { linesOf, pageOf, readDesign, STILL } from "./design";
import { pictureOf } from "./drawing-view";
import { TYPESET } from "./files";

/** The document as it is drawn, as HTML that keeps its look in a mail or another editor: no classes, and boxes as signs. */
export function htmlOf(drawn: Element): string {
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

/** How large a drawing says it is. */
function sizeOf(svg: string, image: HTMLImageElement): { width: number; height: number } {
  const box = /viewBox\s*=\s*["']\s*[-\d.]+[\s,]+[-\d.]+[\s,]+([\d.]+)[\s,]+([\d.]+)/i.exec(svg);
  return { width: Number(box?.[1]) || image.naturalWidth || 800, height: Number(box?.[2]) || image.naturalHeight || 600 };
}

/** The longest side of a downloaded PNG. */
const PNG = 2_400;
export async function downloadPng(name: string, svg: string): Promise<void> {
  const image = new Image();
  image.src = pictureOf(svg);
  await image.decode().catch(() => {
    throw new Error("This drawing couldn’t be turned into a picture. Download the SVG instead.");
  });
  const { width, height } = sizeOf(svg, image);
  const scale = PNG / Math.max(width, height);
  const canvas = Object.assign(document.createElement("canvas"), { width: Math.round(width * scale), height: Math.round(height * scale) });
  canvas.getContext("2d")!.drawImage(image, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise<Blob | null>((done) => canvas.toBlob(done, "image/png"));
  if (blob === null) throw new Error("This drawing couldn’t be turned into a picture. Download the SVG instead.");
  download(name, blob, "image/png");
}

/** A table with more columns than this gets smaller letters, and one with more than the second a page on its side. */
const COLUMNS = { small: 6, turned: 9 };
/** The browser's print window, which also saves a PDF, for a page that `fill` writes. */
async function print(title: string, fill: (page: Document) => void | Promise<void>): Promise<void> {
  const frame = document.createElement("iframe");
  Object.assign(frame.style, { position: "fixed", width: "0", height: "0", border: "0" });
  frame.setAttribute("aria-hidden", "true");
  document.body.append(frame);
  const page = frame.contentDocument!;
  page.title = title;
  try {
    await fill(page);
  } catch (error) {
    frame.remove();
    throw error;
  }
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
const styled = (page: Document, css: string) => page.head.append(Object.assign(page.createElement("style"), { textContent: css }));

export const printDocument = (drawn: Element, title: string): Promise<void> =>
  print(title, (page) => {
    styled(page, `@page{margin:20mm}${TYPESET}`);
    // What is put in was drawn here from Markdown, so it holds no HTML of the document's own.
    page.body.innerHTML = htmlOf(drawn);
    // Paper doesn't scroll, so what doesn't fit would be cut off.
    const tables = [...page.querySelectorAll("table")];
    for (const table of tables) if ((table.rows[0]?.cells.length ?? 0) > COLUMNS.small) table.className = "small";
    if (tables.some((table) => (table.rows[0]?.cells.length ?? 0) > COLUMNS.turned)) styled(page, "@page{size:landscape;margin:12mm}");
  });

/** One page as large as the drawing. */
export const printDrawing = (svg: string, title: string): Promise<void> =>
  print(title, async (page) => {
    const picture = page.createElement("img");
    picture.src = pictureOf(svg);
    await picture.decode().catch(() => {
      throw new Error("This drawing couldn’t be printed. Download the SVG instead.");
    });
    const { width, height } = sizeOf(svg, picture);
    styled(page, `@page{size:${width}px ${height}px;margin:0}body{margin:0}img{display:block;width:100%;height:100vh;object-fit:contain}`);
    page.body.append(picture);
  });

/** Room above a screen for its name. */
const NAMED = 40;
/** Every screen at every size it is for, each on a page of its own size. */
export const printDesign = (content: string, title: string): Promise<void> =>
  print(title, async (page) => {
    const design = readDesign(content);
    styled(page, `body{margin:0}section{break-after:page}section:last-child{break-after:auto}p{margin:0;padding:0 16px;font:14px/${NAMED}px system-ui,sans-serif;color:#555}iframe{display:block;border:0}`);
    const sheets = linesOf(design).flatMap((line) => line.screens.map((screen) => ({ line, screen })));
    await Promise.all(
      sheets.map(async ({ line: { size, title: device }, screen }, at) => {
        const sheet = page.createElement("section");
        const frame = page.createElement("iframe");
        frame.setAttribute("sandbox", STILL);
        Object.assign(frame, { width: String(size.width), height: String(size.height) });
        // A browser leaves backgrounds out of print unless it is told.
        frame.srcdoc = `${pageOf(design, screen)}<style>*{print-color-adjust:exact!important;-webkit-print-color-adjust:exact!important}</style>`;
        const loaded = new Promise((done) => frame.addEventListener("load", done, { once: true }));
        sheet.append(Object.assign(page.createElement("p"), { textContent: `${screen.name}, ${device}` }), frame);
        page.body.append(sheet);
        await loaded;
        const height = Math.max(size.height, frame.contentDocument!.documentElement.scrollHeight);
        frame.height = String(height);
        // Rounding must not push a last line onto a page of its own.
        styled(page, `@page s${at}{size:${size.width}px ${height + NAMED + 1}px;margin:0}section:nth-of-type(${at + 1}){page:s${at}}`);
      }),
    );
  });
