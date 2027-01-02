/** The Markdown people write in Linear, as plain elements. A picture is a link, so nothing is fetched by itself. */
import type { ReactNode } from "react";

const INLINE = /(`[^`\n]+`)|(\*\*[^*\n]+\*\*)|!?\[([^\]\n]*)\]\(<?(https:\/\/[^\s)>]+)>?(?:\s+"[^"]*")?\)/g;
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let from = 0;
  for (const found of text.matchAll(INLINE)) {
    out.push(text.slice(from, found.index));
    const key = found.index;
    if (found[1] !== undefined) out.push(<code key={key}>{found[1].slice(1, -1)}</code>);
    else if (found[2] !== undefined) out.push(<b key={key}>{found[2].slice(2, -2)}</b>);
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

export function Markdown({ text }: { text: string }) {
  const parts = text.split(/^(```[\s\S]*?^```.*$)/m);
  return (
    <div className="lin-md">
      {parts.map((part, i) =>
        part.startsWith("```") ? (
          <pre key={i}>{part.replace(/^```.*\n?/, "").replace(/\n?```.*$/, "")}</pre>
        ) : (
          part
            .split("\n")
            .filter((line) => line.trim() !== "")
            .map((line, j) => {
              const [, space, mark, box, words] = /^(\s*)(?:([-*+]|\d+[.)]|#{1,6}|>)\s+)?(?:\[([ xX])\]\s+)?(.*)$/.exec(line)!;
              if (mark?.startsWith("#")) return <h4 key={`${i}.${j}`}>{inline(words!)}</h4>;
              if (mark === ">") return <blockquote key={`${i}.${j}`}>{inline(words!)}</blockquote>;
              if (mark === undefined) return <p key={`${i}.${j}`}>{inline(words!)}</p>;
              return (
                <p key={`${i}.${j}`} className="lin-md-item" style={{ paddingLeft: Math.min(space!.length, 8) * 8 }}>
                  <span>{box === undefined ? (/\d/.test(mark) ? mark : "•") : box === " " ? "☐" : "☑"}</span>
                  <span>{inline(words!)}</span>
                </p>
              );
            })
        ),
      )}
    </div>
  );
}
