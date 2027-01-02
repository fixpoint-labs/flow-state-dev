/** What a teammate wrote, set as it meant it: headings, lists, tables, quotes, code, changes to code, bold and links. The page shares no Markdown reader with plugins, so this reads the common part and leaves the rest as written. */
import { Fragment, type ReactNode } from "react";

/** One of: code, bold, struck out, slanted, a link to the web, an address by itself. */
const INLINE = /`([^`\n]+)`|\*\*(.+?)\*\*|~~([^~\n]+)~~|(?<![\w*])\*([^*\s][^*\n]*?)\*(?![\w*])|\[([^\]\n]+)\]\(([^)\s]+)\)|(https?:\/\/[^\s<>()"'`]*[^\s<>()"'`.,;:!?])/g;
const Away = ({ url, children }: { url: string; children: ReactNode }) => (
  <a href={url} title={url} target="_blank" rel="noopener noreferrer">
    {children}
  </a>
);
function words(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  let end = 0;
  for (const match of text.matchAll(INLINE)) {
    const [all, code, bold, struck, slanted, label, url, bare] = match;
    if (match.index > end) out.push(text.slice(end, match.index));
    end = match.index + all.length;
    out.push(
      <Fragment key={match.index}>
        {code !== undefined ? (
          <code>{code}</code>
        ) : bold !== undefined ? (
          <strong>{words(bold)}</strong>
        ) : struck !== undefined ? (
          <s>{struck}</s>
        ) : slanted !== undefined ? (
          <em>{slanted}</em>
        ) : bare !== undefined ? (
          <Away url={bare}>{bare}</Away>
        ) : /^https?:\/\//.test(url!) ? (
          <Away url={url!}>{label}</Away>
        ) : (
          label
        )}
      </Fragment>,
    );
  }
  if (end < text.length) out.push(text.slice(end));
  return out;
}

const FENCE = /^\s*(`{3,}|~{3,})\s*([\w+-]*)[^`]*$/;
const HEADING = /^#{1,6} /;
const QUOTE = /^\s{0,3}> ?/;
const ITEM = /^(\s*)(?:[-*+•]|(\d+)[.)])\s+/;
const RULE = /^\s*\|?(\s*:?-{2,}:?\s*\|)+\s*(:?-{2,}:?)?\s*$/;
const LINE = /^\s*(-{3,}|\*{3,}|_{3,})\s*$/;
const indentOf = (line: string) => line.length - line.trimStart().length;
const cells = (row: string) =>
  row
    .trim()
    .replace(/^\||\|$/g, "")
    .split("|")
    .map((cell) => cell.trim());

/** Each line of a change to code, by what it does. */
function kindOf(line: string): string | undefined {
  if (/^(diff |index |--- |\+\+\+ |new file|deleted file|rename |similarity )/.test(line)) return "file";
  return line.startsWith("@@") ? "place" : line.startsWith("+") ? "added" : line.startsWith("-") ? "removed" : undefined;
}
function Code({ lines, language }: { lines: readonly string[]; language: string }) {
  if (language !== "diff" && language !== "patch" && !lines[0]?.startsWith("diff --git ")) return <pre tabIndex={0}>{lines.join("\n")}</pre>;
  return (
    <pre tabIndex={0} className="of-diff">
      {lines.map((line, i) => (
        <span key={i} data-kind={kindOf(line)}>
          {`${line}\n`}
        </span>
      ))}
    </pre>
  );
}

/** Lists and quotes hold blocks of their own. Nobody writes them deeper than this. */
const DEEPEST = 6;
function blocks(lines: readonly string[], depth = 0): ReactNode[] {
  const out: ReactNode[] = [];
  /** The lines from here on that pass, and moves past them. */
  let at = 0;
  const take = (passes: (line: string) => boolean) => {
    const start = at;
    while (at < lines.length && passes(lines[at]!)) at += 1;
    return lines.slice(start, at);
  };
  const inner = (those: readonly string[]) => (depth >= DEEPEST ? [those.join("\n")] : blocks(those, depth + 1));
  while (at < lines.length) {
    const line = lines[at]!;
    const key = at;
    const fence = FENCE.exec(line);
    if (line.trim() === "") at += 1;
    else if (fence !== null) {
      at += 1;
      const [, mark, language] = fence;
      const code = take((next) => !next.trim().startsWith(mark!) || next.trim().replaceAll(mark![0]!, "") !== "");
      at += 1;
      const by = indentOf(line);
      out.push(<Code key={key} language={language!.toLowerCase()} lines={code.map((one) => one.slice(Math.min(by, indentOf(one))))} />);
    } else if (HEADING.test(line)) {
      at += 1;
      out.push(
        <p key={key} className="of-heading">
          {words(line.replace(/^#+ /, "").replace(/\*\*/g, ""))}
        </p>,
      );
    } else if (LINE.test(line)) {
      at += 1;
      out.push(<hr key={key} />);
    } else if (QUOTE.test(line)) out.push(<blockquote key={key}>{inner(take((next) => QUOTE.test(next)).map((one) => one.replace(QUOTE, "")))}</blockquote>);
    else if (line.includes("|") && RULE.test(lines[at + 1] ?? "")) {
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
      const [, , first] = ITEM.exec(line)!;
      const edge = indentOf(line);
      const items: string[][] = [];
      while (at < lines.length) {
        const next = lines[at]!;
        const item = ITEM.exec(next);
        if (item !== null && indentOf(next) <= edge) {
          if (indentOf(next) < edge || (item[2] === undefined) !== (first === undefined)) break;
          items.push([next.slice(item[0].length)]);
        } else if (next.trim() === "") {
          // A gap belongs to the list when the list goes on after it.
          const on = lines.slice(at).find((one) => one.trim() !== "");
          if (on === undefined || (indentOf(on) <= edge && !(ITEM.test(on) && indentOf(on) === edge))) break;
          items.at(-1)!.push("");
        } else if (indentOf(next) > edge) items.at(-1)!.push(next);
        else break;
        at += 1;
      }
      const drawn = items.map(([start, ...rest], i) => {
        const by = Math.min(...rest.filter((one) => one.trim() !== "").map(indentOf));
        return (
          <li key={i}>
            {words(start!)}
            {inner(rest.map((one) => one.slice(by)))}
          </li>
        );
      });
      out.push(
        first === undefined ? (
          <ul key={key}>{drawn}</ul>
        ) : (
          <ol key={key} start={Number(first)}>
            {drawn}
          </ol>
        ),
      );
    } else {
      at += 1;
      const more = take((next) => next.trim() !== "" && !HEADING.test(next) && !FENCE.test(next) && !ITEM.test(next) && !QUOTE.test(next) && !next.includes("|"));
      out.push(<p key={key}>{words([line, ...more].join("\n"))}</p>);
    }
  }
  return out;
}

export const Rich = ({ text }: { text: string }) => <div className="of-said">{blocks(text.trim().split("\n"))}</div>;
