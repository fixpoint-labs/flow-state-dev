/**
 * A model's answer as text a person reads: headings, lists inside lists, tables, quotes, code, bold and
 * italics. Never HTML, a link or a picture, so an answer can't put anything else on the page. What it
 * doesn't know is shown as it was written.
 */
import { Fragment, type ReactNode } from "react";

const MARKS = /(`+[^`]+`+|\*\*(?=\S)[^\n]+?\*\*|(?<![\w*])\*(?=[^\s*])[^*\n]*[^\s*]\*(?![\w*])|(?<![\w*])\*[^\s*]\*(?![\w*]))/;
const inline = (text: string): ReactNode[] =>
  text.split(MARKS).map((part, at) => {
    if (at % 2 === 0) return part;
    if (part.startsWith("`")) return <code key={at}>{part.replace(/^`+|`+$/g, "")}</code>;
    return part.startsWith("**") ? <strong key={at}>{inline(part.slice(2, -2))}</strong> : <em key={at}>{part.slice(1, -1)}</em>;
  });

// With more backticks on the same line, it is code inside a line and opens nothing.
const FENCE = /^ *(`{3,}(?=[^`]*$)|~{3,})/;
const HEADING = /^ {0,3}#{1,6} +/;
const RULE = /^ {0,3}([-*_])( *\1){2,} *$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( *)([-*+•]|\d{1,9}[.)]) +(?=\S)/;
const TABLE = /^ *\|?( *:?-+:? *\|)+( *:?-+:? *)?$/;
const indent = (line: string) => line.length - line.trimStart().length;
const cells = (line: string) =>
  line
    .trim()
    .replace(/^\||(?<!\\)\|$/g, "")
    .split(/(?<!\\)\|/)
    .map((cell) => cell.trim().replace(/\\\|/g, "|"));

/** Nothing a person writes goes deeper. Past it, the lines are shown as they are. */
const DEEPEST = 8;

function blocks(lines: readonly string[], depth: number): ReactNode[] {
  const made: ReactNode[] = [];
  const table = (at: number) => (lines[at]?.includes("|") ?? false) && TABLE.test(lines[at + 1] ?? "");
  const starts = (at: number) => [FENCE, HEADING, RULE, QUOTE, ITEM].some((kind) => kind.test(lines[at]!)) || table(at);
  /** The lines from `at` on for which `on` holds. */
  const run = (at: number, on: (line: string, at: number) => boolean) => {
    let end = at;
    while (end < lines.length && on(lines[end]!, end)) end += 1;
    return lines.slice(at, end);
  };
  let at = 0;
  while (at < lines.length) {
    const line = lines[at]!;
    const key = at;
    if (line.trim() === "") {
      at += 1;
      continue;
    }
    const fence = FENCE.exec(line)?.[1];
    if (fence !== undefined) {
      const code = run(at + 1, (one) => !(one.trim().startsWith(fence) && one.trim().replaceAll(fence[0]!, "") === ""));
      const margin = indent(line);
      made.push(
        <pre key={key}>
          <code>{code.map((one) => one.slice(Math.min(margin, indent(one)))).join("\n")}</code>
        </pre>,
      );
      at += code.length + 2;
    } else if (HEADING.test(line)) {
      made.push(
        <p key={key}>
          <strong>{inline(line.replace(HEADING, "").replace(/ +#+ *$/, "").replace(/\*\*/g, ""))}</strong>
        </p>,
      );
      at += 1;
    } else if (RULE.test(line)) {
      made.push(<hr key={key} />);
      at += 1;
    } else if (depth < DEEPEST && QUOTE.test(line)) {
      const quoted = run(at, (one) => QUOTE.test(one));
      made.push(<blockquote key={key}>{blocks(quoted.map((one) => one.replace(QUOTE, "")), depth + 1)}</blockquote>);
      at += quoted.length;
    } else if (table(at)) {
      const rows = run(at + 2, (one) => one.includes("|"));
      const head = cells(line);
      made.push(
        <table key={key}>
          <thead>
            <tr>
              {head.map((cell, column) => (
                <th key={column} scope="col">
                  {inline(cell)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, number) => (
              <tr key={number}>
                {cells(row).map((cell, column) => (
                  <td key={column}>{inline(cell)}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>,
      );
      at += rows.length + 2;
    } else if (depth < DEEPEST && ITEM.test(line)) {
      const margin = indent(line);
      const ordered = /\d/.test(ITEM.exec(line)![2]!);
      const mine = (one: string) => {
        const item = ITEM.exec(one);
        return item !== null && item[1]!.length <= margin + 1 && /\d/.test(item[2]!) === ordered;
      };
      // An item goes on over lines set further in, and over blank ones when more of the list follows.
      const listed = run(at, (one, here) => {
        if (one.trim() !== "") return indent(one) > margin + 1 || mine(one) || (here > at && lines[here - 1]!.trim() !== "" && !starts(here));
        const next = lines.slice(here).find((other) => other.trim() !== "");
        return next !== undefined && (indent(next) > margin + 1 || mine(next));
      });
      const items: string[][] = [];
      for (const one of listed) {
        if (mine(one)) items.push([one.replace(ITEM, "")]);
        else items.at(-1)!.push(one);
      }
      const drawn = items.map(([first, ...rest], number) => {
        const inside = Math.min(...rest.filter((one) => one.trim() !== "").map(indent), Infinity);
        return <li key={number}>{blocks([first!, ...rest.map((one) => (inside === Infinity ? one : one.slice(inside)))], depth + 1)}</li>;
      });
      made.push(
        ordered ? (
          <ol key={key} start={Number.parseInt(ITEM.exec(line)![2]!, 10)}>
            {drawn}
          </ol>
        ) : (
          <ul key={key}>{drawn}</ul>
        ),
      );
      at += listed.length;
    } else {
      const words = run(at, (one, here) => one.trim() !== "" && (here === at || !starts(here)));
      made.push(
        <p key={key}>
          {words.map((one, number) => (
            <Fragment key={number}>
              {number === 0 ? null : <br />}
              {inline(one.trim())}
            </Fragment>
          ))}
        </p>,
      );
      at += words.length;
    }
  }
  return made;
}

export const Words = ({ children }: { children: string }) => <div className="bk-words">{blocks(children.replace(/\r/g, "").replace(/\t/g, "    ").split("\n"), 0)}</div>;
