/** What a teammate wrote, set as it meant it: headings, lists, tables, code, bold and links. The page shares no Markdown reader with plugins, so this reads the common part and leaves the rest as written. */
import { Fragment, type ReactNode } from "react";

/** One of: code, bold, slanted, a link to the web. */
const INLINE = /`([^`\n]+)`|\*\*(.+?)\*\*|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|\[([^\]\n]+)\]\(([^)\s]+)\)/g;
function words(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(INLINE)) {
    const [all, code, bold, slanted, label, url] = match;
    if (match.index > end) out.push(text.slice(end, match.index));
    end = match.index + all.length;
    out.push(
      <Fragment key={match.index}>
        {code !== undefined ? (
          <code>{code}</code>
        ) : bold !== undefined ? (
          <strong>{words(bold)}</strong>
        ) : slanted !== undefined ? (
          <em>{slanted}</em>
        ) : /^https?:\/\//.test(url!) ? (
          <a href={url} title={url} target="_blank" rel="noopener noreferrer">
            {label}
          </a>
        ) : (
          label
        )}
      </Fragment>,
    );
  }
  if (end < text.length) out.push(text.slice(end));
  return out;
}

const ITEM = /^\s*(?:[-*+•]|(\d+)[.)])\s+/;
const RULE = /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*(:?-{2,}:?)?\s*$/;
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

export function Rich({ text }: { text: string }) {
  const lines = text.trim().split("\n");
  const out: ReactNode[] = [];
  /** The lines from here on that pass, and moves past them. */
  let at = 0;
  const take = (passes: (line: string) => boolean) => {
    const start = at;
    while (at < lines.length && passes(lines[at]!)) at += 1;
    return lines.slice(start, at);
  };
  while (at < lines.length) {
    const line = lines[at]!;
    const key = at;
    if (line.trim() === "") at += 1;
    else if (line.startsWith("```")) {
      at += 1;
      const code = take((next) => !next.startsWith("```"));
      at += 1;
      out.push(<pre key={key}>{code.join("\n")}</pre>);
    } else if (/^#{1,6} /.test(line)) {
      at += 1;
      out.push(
        <p key={key} className="of-heading">
          {words(line.replace(/^#+ /, "").replace(/\*\*/g, ""))}
        </p>,
      );
    } else if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      at += 1;
      out.push(<hr key={key} />);
    } else if (line.includes("|") && RULE.test(lines[at + 1] ?? "")) {
      const [head, , ...rows] = take((next) => next.includes("|"));
      out.push(
        <div key={key} className="of-table" tabIndex={0} role="group" aria-label="Table">
          <table>
            <thead>
              <tr>
                {cells(head!).map((cell, i) => (
                  <th key={i}>{words(cell)}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, i) => (
                <tr key={i}>
                  {cells(row).map((cell, j) => (
                    <td key={j}>{words(cell)}</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
    } else if (ITEM.test(line)) {
      const first = ITEM.exec(line)![1];
      const items = take((next) => ITEM.test(next) && (ITEM.exec(next)![1] === undefined) === (first === undefined)).map((item, i) => <li key={i}>{words(item.replace(ITEM, ""))}</li>);
      out.push(
        first === undefined ? (
          <ul key={key}>{items}</ul>
        ) : (
          <ol key={key} start={Number(first)}>
            {items}
          </ol>
        ),
      );
    } else {
      at += 1;
      const more = take((next) => next.trim() !== "" && !/^(#{1,6} |```)/.test(next) && !ITEM.test(next) && !next.includes("|"));
      out.push(<p key={key}>{words([line, ...more].join("\n"))}</p>);
    }
  }
  return <div className="of-said">{out}</div>;
}
