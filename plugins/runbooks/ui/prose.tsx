/** A teammate's Markdown as text on the page: headings, lists, quotes, code, bold and links. Anything else is shown as written; nothing is ever run or loaded. */
import type { ReactNode } from "react";
import { holds } from "./rules";

const INLINE = /(\*\*[^*\n]+\*\*|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|https?:\/\/[^\s<>)\]]+)/g;
function inline(text: string): ReactNode[] {
  return text.split(INLINE).map((part, i) => {
    if (i % 2 === 0) return part;
    if (part.startsWith("**")) return <strong key={i}>{part.slice(2, -2)}</strong>;
    if (part.startsWith("`")) return <code key={i}>{part.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\((.+)\)$/.exec(part);
    const url = link?.[2] ?? part.replace(/[.,;:!?]+$/, "");
    return (
      <span key={i}>
        <a href={url} target="_blank" rel="noreferrer noopener">
          {link?.[1] ?? url}
        </a>
        {link === null ? part.slice(url.length) : ""}
      </span>
    );
  });
}

type Block = { readonly kind: "p" | "h" | "li" | "quote" | "code" | "table"; readonly text: string; readonly mark: string };
function blocks(text: string): Block[] {
  const out: Block[] = [];
  let code: string[] | undefined;
  let open = false;
  for (const line of text.split("\n")) {
    if (/^\s*```/.test(line)) {
      if (code !== undefined) out.push({ kind: "code", text: code.join("\n"), mark: "" });
      code = code === undefined ? [] : undefined;
      open = false;
    } else if (code !== undefined) code.push(line);
    else if (line.trim() === "") open = false;
    else {
      const heading = /^#{1,6}\s+(.*)$/.exec(line);
      const item = /^\s*([-*•]|\d+[.)])\s+(.*)$/.exec(line);
      const quote = /^>\s?(.*)$/.exec(line);
      const last = out.at(-1);
      const row = /^\s*\|.*\|\s*$/.test(line);
      if (row) {
        if (open && last?.kind === "table") out[out.length - 1] = { ...last, text: `${last.text}\n${line.trim()}` };
        else out.push({ kind: "table", text: line.trim(), mark: "" });
      } else if (heading) out.push({ kind: "h", text: heading[1]!, mark: "" });
      else if (item) out.push({ kind: "li", text: item[2]!, mark: /\d/.test(item[1]!) ? item[1]! : "•" });
      else if (quote) out.push({ kind: "quote", text: quote[1]!, mark: "" });
      else if (open && last !== undefined && last.kind !== "h" && last.kind !== "table") out[out.length - 1] = { ...last, text: `${last.text}\n${line.trim()}` };
      else out.push({ kind: "p", text: line, mark: "" });
      open = heading === null;
    }
  }
  if (code !== undefined) out.push({ kind: "code", text: code.join("\n"), mark: "" });
  return out;
}

/** A Markdown table's lines as cells. `head` when its second line is the rule under a heading. */
function cells(text: string): { readonly head: readonly string[] | undefined; readonly rows: readonly (readonly string[])[] } {
  const all = text.split("\n").map((line) => line.replace(/^\||\|$/g, "").split(/(?<!\\)\|/).map((cell) => cell.trim()));
  const ruled = all[1]?.every((cell) => /^:?-+:?$/.test(cell)) === true;
  return ruled ? { head: all[0], rows: all.slice(2) } : { head: undefined, rows: all };
}
function Table({ text, found }: { text: string; found: string }) {
  const { head, rows } = cells(text);
  return (
    <div className="rb-scroll">
      <table className="rb-table">
        {head === undefined ? null : (
          <thead>
            <tr>
              {head.map((cell, i) => (
                <th key={i} scope="col">
                  {inline(cell)}
                </th>
              ))}
            </tr>
          </thead>
        )}
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} data-found={touches(row.join(" | "), found) || undefined}>
              {row.map((cell, j) => (
                <td key={j}>{inline(cell)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
/** `found` is in `text`, or runs over it. A short line isn't taken for a part of it. */
const touches = (text: string, found: string): boolean => found !== "" && (holds(text, found) || (text.length >= 8 && holds(found, text)));

/** `text`, with what holds `found` marked. */
export function Prose({ text, found = "" }: { text: string; found?: string }) {
  return (
    <div className="rb-prose">
      {blocks(text).map((block, i) => {
        if (block.kind === "table") return <Table key={i} text={block.text} found={found} />;
        const props = { "data-found": touches(block.text, found) || undefined };
        if (block.kind === "h") return <h4 {...props} key={i}>{inline(block.text)}</h4>;
        if (block.kind === "code") return <pre {...props} key={i}>{block.text}</pre>;
        if (block.kind === "quote") return <blockquote {...props} key={i}>{inline(block.text)}</blockquote>;
        if (block.kind === "li")
          return (
            <p {...props} key={i} className="rb-li">
              <span>{block.mark}</span>
              <span>{inline(block.text)}</span>
            </p>
          );
        return <p {...props} key={i}>{inline(block.text)}</p>;
      })}
    </div>
  );
}
