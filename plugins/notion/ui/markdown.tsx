/** A page's text as plain elements: Markdown with Notion's own tags in it. A picture or a file is a link, so nothing is fetched by itself. */
import type { ReactNode } from "react";

/** Notion's tags as the Markdown nearest to them. A tag with no such thing is dropped, and its text kept. */
function plain(text: string): string {
  return text
    .replace(/<(page|database|folder|mention)\b[^>]*?\burl="(https:[^"]+)"[^>]*?>\s*([\s\S]*?)\s*<\/\1>/g, (_all, _tag, url: string, words: string) => `[${words.replace(/[[\]\n]/g, " ") || "Untitled"}](${url})`)
    .replace(/<(?:image|file|pdf|audio|video|bookmark|embed)\b[^>]*?\bsource="(https:[^"]+)"[^>]*?>\s*([\s\S]*?)\s*<\/\w+>/g, (_all, url: string, words: string) => `[${words.replace(/[[\]\n]/g, " ") || "File"}](${url})`)
    .replace(/<date\b[^>]*?\bstart="([^"]+)"(?:[^>]*?\bend="([^"]+)")?[^>]*?\/>/g, (_all, start: string, end?: string) => (end === undefined ? start : `${start} to ${end}`))
    .replace(/<\/?b>/g, "**")
    .replace(/<\/?code>/g, "`")
    .replace(/<\/t[dh]>\s*<t[dh]\b[^>]*>/g, " | ")
    .replace(/<tr\b[^>]*>\s*<t[dh]\b[^>]*>/g, "\n| ")
    .replace(/<\/t[dh]>\s*<\/tr>/g, " |")
    .replace(/<(h[1-4])\b[^>]*>/g, (_all, level: string) => `${"#".repeat(Number(level[1]))} `)
    .replace(/<li\b[^>]*>/g, "- ")
    .replace(/<br \/>/g, " ")
    .replace(/<\/?[a-z][a-z0-9_-]*\b[^>]*>/g, "")
    .replace(/\\([\\`*_{}[\]()#+\-.!|<>~$])/g, "$1")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">");
}

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|!?\[([^\]\n]*)\]\(<?(https:\/\/[^\s)>]+)>?(?:\s+"[^"]*")?\)/g;
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let from = 0;
  for (const found of text.matchAll(INLINE)) {
    out.push(text.slice(from, found.index));
    const key = found.index;
    if (found[1] !== undefined) out.push(<code key={key}>{found[1].slice(1, -1)}</code>);
    else if (found[2] !== undefined) out.push(<b key={key}>{inline(found[2].slice(2, -2))}</b>);
    else
      out.push(
        <a key={key} href={found[4]} target="_blank" rel="noreferrer">
          {found[3] || found[4]}
        </a>,
      );
    from = found.index + found[0].length;
  }
  out.push(text.slice(from));
  return out;
}

const cells = (line: string) => line.trim().replace(/^\||\|$/g, "").split("|").map((cell) => cell.trim());

function Table({ lines }: { lines: readonly string[] }) {
  return (
    <div className="ntn-table">
      <table>
        <tbody>
          {lines
            .filter((line) => !/^[\s|:-]+$/.test(line))
            .map((line, i) => (
              <tr key={i}>
                {cells(line).map((cell, j) => (
                  <td key={j}>{inline(cell)}</td>
                ))}
              </tr>
            ))}
        </tbody>
      </table>
    </div>
  );
}

function Line({ line }: { line: string }) {
  const [, space, mark, box, words] = /^(\s*)(?:([-*+]|\d+[.)]|#{1,6}|>)\s+)?(?:\[([ xX])\]\s+)?(.*)$/.exec(line)!;
  if (mark?.startsWith("#")) return <h4>{inline(words!)}</h4>;
  if (mark === ">") return <blockquote>{inline(words!)}</blockquote>;
  if (/^-{3,}$/.test(line.trim())) return <hr />;
  if (mark === undefined) return <p>{inline(words!)}</p>;
  return (
    <p className="ntn-point" style={{ paddingLeft: Math.min(space!.replaceAll("\t", "  ").length, 8) * 8 }}>
      <span>{box === undefined ? (/\d/.test(mark) ? mark : "•") : box === " " ? "☐" : "☑"}</span>
      <span>{inline(words!)}</span>
    </p>
  );
}

export function Markdown({ text }: { text: string }) {
  return (
    <div className="ntn-md">
      {text.replace(/\r\n?|[\u2028\u2029]/g, "\n").split(/^(```[\s\S]*?^```.*$)/m).map((part, i) => {
        // Code is shown as it was written.
        if (part.startsWith("```")) return <pre key={i}>{part.replace(/^```.*\n?/, "").replace(/\n?```.*$/, "")}</pre>;
        // The lines of one table go together.
        const blocks: string[][] = [];
        for (const line of plain(part).split("\n")) {
          if (line.trim() === "") continue;
          const row = line.trim().startsWith("|");
          if (row && blocks.at(-1)?.[0]!.trim().startsWith("|") === true) blocks.at(-1)!.push(line);
          else blocks.push([line]);
        }
        return blocks.map((lines, j) => (lines[0]!.trim().startsWith("|") ? <Table key={`${i}.${j}`} lines={lines} /> : <Line key={`${i}.${j}`} line={lines[0]!} />));
      })}
    </div>
  );
}
