/** A note's text, typeset. */
import { Fragment, useMemo, type ReactNode } from "react";
import { inline, parse, safeLink, type Block, type Inline } from "./markdown";

const drawn = (one: Inline, at: number): ReactNode => {
  if (typeof one === "string") return one;
  switch (one.t) {
    case "break":
      return <br key={at} />;
    case "code":
      return <code key={at}>{one.text}</code>;
    case "strong":
      return <strong key={at}>{one.inside.map(drawn)}</strong>;
    case "em":
      return <em key={at}>{one.inside.map(drawn)}</em>;
    case "strike":
      return <s key={at}>{one.inside.map(drawn)}</s>;
    case "link": {
      const to = safeLink(one.to);
      // A file beside the document, or an address that must not be opened: the words, and where they point.
      if (to === undefined)
        return one.to === "" || /^\s*javascript:/i.test(one.to) ? (
          <Fragment key={at}>{one.inside.map(drawn)}</Fragment>
        ) : (
          <span key={at} className="kh-nowhere" title={`Links to ${one.to}`}>
            {one.inside.map(drawn)}
          </span>
        );
      return (
        <a key={at} href={to} target="_blank" rel="noopener noreferrer">
          {one.inside.map(drawn)}
        </a>
      );
    }
  }
};
/** One line of Markdown, without blocks. */
const Words = ({ children }: { children: string }) => <>{useMemo(() => inline(children), [children]).map(drawn)}</>;

/** Text as Markdown. HTML in it is drawn as text. */
export const Markdown = ({ children }: { children: string }) => <div className="kh-document"><Blocks blocks={useMemo(() => parse(children), [children])} /></div>;

function Blocks({ blocks, tight = false }: { blocks: readonly Block[]; tight?: boolean }) {
  return blocks.map((block, at): ReactNode => {
    switch (block.t) {
      case "heading": {
        const Tag = `h${Math.min(block.level + 1, 6)}` as "h2";
        return (
          <Tag key={at}>
            <Words>{block.text}</Words>
          </Tag>
        );
      }
      case "text":
        return tight && blocks.length === 1 ? (
          <Words key={at}>{block.text}</Words>
        ) : (
          <p key={at}>
            <Words>{block.text}</Words>
          </p>
        );
      case "code":
        return (
          <pre key={at} tabIndex={0}>
            <code>{block.text}</code>
          </pre>
        );
      case "quote":
        return (
          <blockquote key={at}>
            <Blocks blocks={block.blocks} />
          </blockquote>
        );
      case "line":
        return <hr key={at} />;
      case "list": {
        const items = block.items.map((item, n) => (
          <li key={n} data-box={item.done === undefined ? undefined : ""}>
            {item.done === undefined ? null : <input type="checkbox" checked={item.done} disabled aria-label={item.done ? "Done" : "Not done"} />}
            <Blocks blocks={item.blocks} tight />
          </li>
        ));
        return block.start === undefined ? <ul key={at}>{items}</ul> : <ol key={at} start={block.start}>{items}</ol>;
      }
      case "table":
        return (
          <div key={at} className="kh-table" tabIndex={0} role="group" aria-label="Table">
            <table>
              <thead>
                <tr>
                  {block.head.map((cell, n) => (
                    <th key={n} style={{ textAlign: block.align[n] }}>
                      <Words>{cell}</Words>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r}>
                    {row.map((cell, n) => (
                      <td key={n} style={{ textAlign: block.align[n] }}>
                        <Words>{cell}</Words>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}
