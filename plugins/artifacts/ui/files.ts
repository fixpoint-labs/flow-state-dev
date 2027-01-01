/** An artifact as a file that works without Workstation: an app or a document as a web page, and a document for Word. */
import { quoted } from "./design";
import { inline, parse, safeLink, type Block, type Inline } from "./markdown";

/** An app as a page that opens from a folder. Models leave out what a page there needs, such as its encoding: without it "é" comes out as two signs. */
export function standalone(html: string, title: string): string {
  const own = html.replace(/^\s*<!doctype[^>]*>\s*/i, "");
  // Words in a script or a style that look like a tag don't count.
  const tags = own.replace(/<(script|style)\b[\s\S]*?<\/\1\s*>/gi, "");
  const missing = [
    /<meta[^>]+charset/i.test(tags) ? "" : '<meta charset="utf-8">\n',
    /<meta[^>]+viewport/i.test(tags) ? "" : '<meta name="viewport" content="width=device-width, initial-scale=1">\n',
    /<title[\s>]/i.test(tags.replace(/<svg\b[\s\S]*?<\/svg\s*>/gi, "")) ? "" : `<title>${quoted(title)}</title>\n`,
  ].join("");
  // In its head where it has one. A browser makes one around them where it hasn't.
  const head = /^(?:\s|<!--[\s\S]*?-->|<html[^>]*>)*<head(?:\s[^>]*)?>/i.exec(own) ?? /^(?:\s|<!--[\s\S]*?-->)*<html[^>]*>/i.exec(own);
  const at = head?.[0].length ?? 0;
  return `<!doctype html>\n${own.slice(0, at)}${at === 0 ? "" : "\n"}${missing}${own.slice(at)}`;
}

/** How a document looks on paper, and as a web page of its own. */
export const TYPESET = `body{font:11pt/1.5 Georgia,"Times New Roman",serif;color:#111}h1,h2,h3,h4{font-family:system-ui,sans-serif;line-height:1.2;break-after:avoid}h1{font-size:20pt}h2{font-size:14pt}h3{font-size:12pt}table{border-collapse:collapse;width:100%}th,td{border-bottom:1px solid #bbb;padding:4pt 6pt;text-align:left;vertical-align:top;overflow-wrap:anywhere}table.small{font-size:8.5pt}table.small :is(th,td){padding:3pt 4pt}tr,pre,blockquote{break-inside:avoid}pre{white-space:pre-wrap;font-size:9pt;background:#f4f4f4;padding:6pt}code{font-family:ui-monospace,monospace;font-size:.92em}blockquote{margin-left:0;padding-left:10pt;border-left:2pt solid #bbb;color:#444}`;
/** A document as a web page. `html` is what was drawn here from Markdown. */
export const webPage = (html: string, title: string): string =>
  `<!doctype html>\n<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${quoted(title)}</title>\n<style>${TYPESET}@media screen{body{max-width:42rem;margin:0 auto;padding:2.5rem 1.25rem;font-size:17px;line-height:1.6}th,td{overflow-wrap:normal}div{overflow-x:auto}}</style></head>\n<body>${html}</body></html>\n`;

// --- Word. A .docx is a zip of a few XML files.

const xml = (text: string) => quoted(text.replace(/[^\t\n\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, "")).replace(/>/g, "&gt;");
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const OFFICE = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const PACKAGE = "http://schemas.openxmlformats.org/package/2006";
const LEVELS = [0, 1, 2, 3, 4, 5, 6, 7, 8];
/** Word measures in twentieths of a point. */
const INDENT = 360;

const style = (id: string, name: string, more: string, type = "paragraph") => `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${name}"/>${type === "paragraph" ? '<w:basedOn w:val="Normal"/>' : ""}<w:qFormat/>${more}</w:style>`;
const STYLES = `${HEAD}<w:styles ${W}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/><w:sz w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="140" w:line="276" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>${[40, 28, 24, 22, 22, 22]
  .map((size, at) => style(`Heading${at + 1}`, `heading ${at + 1}`, `<w:pPr><w:keepNext/><w:spacing w:before="${at === 0 ? 0 : 280}" w:after="100" w:line="240" w:lineRule="auto"/><w:outlineLvl w:val="${at}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${size}"/></w:rPr>`))
  .join("")}${style("Quote", "Quote", `<w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="BBBBBB"/></w:pBdr><w:ind w:left="${INDENT}"/></w:pPr><w:rPr><w:color w:val="444444"/></w:rPr>`)}${style("CodeBlock", "Code Block", '<w:pPr><w:shd w:val="clear" w:color="auto" w:fill="F4F4F4"/><w:spacing w:line="240" w:lineRule="auto"/></w:pPr><w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="18"/></w:rPr>')}${style("Code", "Code", '<w:rPr><w:rFonts w:ascii="Consolas" w:hAnsi="Consolas" w:cs="Consolas"/><w:sz w:val="20"/></w:rPr>', "character")}${style("Hyperlink", "Hyperlink", '<w:rPr><w:color w:val="0563C1"/><w:u w:val="single"/></w:rPr>', "character")}</w:styles>`;

/** The parts of a Word file that say what is in it. */
export function wordParts(markdown: string): Record<string, string> {
  const links: string[] = [];
  /** Where each numbered list starts. The first entry is for all the bullets. */
  const lists: (number | undefined)[] = [undefined];

  const said = (text: string, look: string) =>
    text
      .split("\n")
      .map((line, at) => `<w:r>${look === "" ? "" : `<w:rPr>${look}</w:rPr>`}${at === 0 ? "" : "<w:br/>"}<w:t xml:space="preserve">${xml(line)}</w:t></w:r>`)
      .join("");
  // Word wants a style before the marks.
  const runs = (parts: readonly Inline[], marks = "", as = ""): string =>
    parts
      .map((one): string => {
        if (typeof one === "string") return said(one, as + marks);
        switch (one.t) {
          case "break":
            return "<w:r><w:br/></w:r>";
          case "code":
            return said(one.text, `<w:rStyle w:val="Code"/>${marks}`);
          case "strong":
            return runs(one.inside, marks.includes("<w:b/>") ? marks : `<w:b/>${marks}`, as);
          case "em":
            return runs(one.inside, marks.includes("<w:i/>") ? marks : marks.replace(/^(<w:b\/>)?/, "$1<w:i/>"), as);
          case "strike":
            return runs(one.inside, marks.includes("<w:strike/>") ? marks : `${marks}<w:strike/>`, as);
          case "link": {
            const to = safeLink(one.to);
            if (to === undefined || as !== "") return runs(one.inside, marks, as);
            links.push(to);
            return `<w:hyperlink r:id="link${links.length}">${runs(one.inside, marks, '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>`;
          }
        }
      })
      .join("");
  const paragraph = (inside: string, look: string) => `<w:p>${look === "" ? "" : `<w:pPr>${look}</w:pPr>`}${inside}</w:p>`;

  /** `depth` is how many lists it stands in. */
  const written = (blocks: readonly Block[], as: string, depth: number): string => {
    const under = depth === 0 ? "" : `<w:ind w:left="${depth * INDENT}"/>`;
    return blocks
      .map((block): string => {
        switch (block.t) {
          case "heading":
            return paragraph(runs(inline(block.text)), `<w:pStyle w:val="Heading${block.level}"/>${under}`);
          case "text":
            return paragraph(runs(inline(block.text)), as + under);
          case "code":
            return paragraph(said(block.text, ""), `<w:pStyle w:val="CodeBlock"/>${under}`);
          case "quote":
            return written(block.blocks, '<w:pStyle w:val="Quote"/>', depth);
          case "line":
            return paragraph("", '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr>');
          case "list": {
            const list = block.start === undefined ? 1 : lists.push(block.start);
            return block.items
              .map((item) => {
                const opens = `<w:numPr><w:ilvl w:val="${Math.min(depth, LEVELS.length - 1)}"/><w:numId w:val="${list}"/></w:numPr><w:spacing w:after="60"/>`;
                const [first, ...rest] = item.blocks;
                const box = item.done === undefined ? "" : said(item.done ? "☑ " : "☐ ", "");
                // The mark goes on a line of words, so an item that opens with anything else gets an empty one.
                return first?.t === "text" ? paragraph(box + runs(inline(first.text)), as + opens) + written(rest, as, depth + 1) : paragraph(box, as + opens) + written(item.blocks, as, depth + 1);
              })
              .join("");
          }
          case "table": {
            const cell = (text: string, n: number, head: boolean) => `<w:tc><w:tcPr><w:tcW w:w="0" w:type="auto"/></w:tcPr>${paragraph(runs(inline(text), head ? "<w:b/>" : ""), `<w:spacing w:before="40" w:after="40"/><w:jc w:val="${block.align[n] ?? "left"}"/>`)}</w:tc>`;
            const across = (cells: readonly string[], head: boolean) => `<w:tr><w:trPr><w:cantSplit/>${head ? "<w:tblHeader/>" : ""}</w:trPr>${cells.map((text, n) => cell(text, n, head)).join("")}</w:tr>`;
            const lines = ["top", "bottom", "insideH"].map((side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="BBBBBB"/>`).join("");
            // Word joins a table to one right after it, so a line stands between.
            return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders>${lines}</w:tblBorders></w:tblPr><w:tblGrid>${block.head.map(() => "<w:gridCol/>").join("")}</w:tblGrid>${across(block.head, true)}${block.rows.map((cells) => across(cells, false)).join("")}</w:tbl>${paragraph("", "")}`;
          }
        }
      })
      .join("");
  };
  const body = written(parse(markdown), "", 0);
  const levels = (format: string, text: (n: number) => string) => LEVELS.map((n) => `<w:lvl w:ilvl="${n}"><w:start w:val="1"/><w:numFmt w:val="${format}"/><w:lvlText w:val="${text(n)}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${(n + 1) * INDENT}" w:hanging="${INDENT}"/></w:pPr></w:lvl>`).join("");
  return {
    "[Content_Types].xml": `${HEAD}<Types xmlns="${PACKAGE}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${["document.main", "styles", "numbering"].map((part) => `<Override PartName="/word/${part.split(".")[0]}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.${part}+xml"/>`).join("")}</Types>`,
    "_rels/.rels": `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="document" Type="${OFFICE}/officeDocument" Target="word/document.xml"/></Relationships>`,
    "word/_rels/document.xml.rels": `${HEAD}<Relationships xmlns="${PACKAGE}/relationships"><Relationship Id="styles" Type="${OFFICE}/styles" Target="styles.xml"/><Relationship Id="numbering" Type="${OFFICE}/numbering" Target="numbering.xml"/>${links.map((to, at) => `<Relationship Id="link${at + 1}" Type="${OFFICE}/hyperlink" Target="${xml(to)}" TargetMode="External"/>`).join("")}</Relationships>`,
    "word/document.xml": `${HEAD}<w:document ${W}><w:body>${body}<w:sectPr><w:pgMar w:top="1134" w:right="1134" w:bottom="1134" w:left="1134" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr></w:body></w:document>`,
    "word/styles.xml": STYLES,
    "word/numbering.xml": `${HEAD}<w:numbering ${W}><w:abstractNum w:abstractNumId="0"><w:multiLevelType w:val="hybridMultilevel"/>${levels("bullet", (n) => ["•", "◦", "▪"][n % 3]!)}</w:abstractNum><w:abstractNum w:abstractNumId="1"><w:multiLevelType w:val="hybridMultilevel"/>${levels("decimal", (n) => `%${n + 1}.`)}</w:abstractNum>${lists.map((start, at) => `<w:num w:numId="${at + 1}"><w:abstractNumId w:val="${start === undefined ? 0 : 1}"/>${start === undefined ? "" : LEVELS.map((n) => `<w:lvlOverride w:ilvl="${n}"><w:startOverride w:val="${start}"/></w:lvlOverride>`).join("")}</w:num>`).join("")}</w:numbering>`,
  };
}

const crc = (bytes: Uint8Array): number => {
  let sum = ~0;
  for (const byte of bytes) {
    sum ^= byte;
    for (let bit = 0; bit < 8; bit++) sum = (sum >>> 1) ^ (sum & 1 ? 0xedb88320 : 0);
  }
  return ~sum >>> 0;
};
/** The files as one zip, stored as they are. */
export function zipped(files: Readonly<Record<string, string>>): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  /** Numbers of two or four bytes each, the way a zip holds them. */
  const fields = (...all: readonly (readonly [size: 2 | 4, value: number])[]) => all.flatMap(([size, value]) => Array.from({ length: size }, (_, at) => (value >>> (8 * at)) & 255));
  const out: number[][] = [];
  const index: number[][] = [];
  let at = 0;
  const entries = Object.entries(files);
  for (const [path, text] of entries) {
    const name = [...encoder.encode(path)];
    const bytes = encoder.encode(text);
    // Version, flags, method, time, the first of January 1980, checksum, the size twice, the name's length.
    const facts = fields([2, 20], [2, 0x800], [2, 0], [2, 0], [2, 33], [4, crc(bytes)], [4, bytes.length], [4, bytes.length], [2, name.length], [2, 0]);
    index.push([...fields([4, 0x02014b50], [2, 20]), ...facts, ...fields([2, 0], [2, 0], [2, 0], [4, 0], [4, at]), ...name]);
    const entry = [...fields([4, 0x04034b50]), ...facts, ...name, ...bytes];
    out.push(entry);
    at += entry.length;
  }
  const size = index.reduce((sum, one) => sum + one.length, 0);
  return new Uint8Array([...out, ...index, fields([4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length], [4, size], [4, at], [2, 0])].flat());
}
/** A document as a Word file. */
export const wordFile = (markdown: string): Uint8Array<ArrayBuffer> => zipped(wordParts(markdown));
