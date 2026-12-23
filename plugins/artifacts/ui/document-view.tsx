/** A document: its Markdown, typeset. */
import { Fragment, useMemo, useRef, type ReactNode } from "react";
import type { BuiltInProps } from "./kinds";
import { inline, parse, plain, safeLink, type Block, type Inline } from "./markdown";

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
      if (to === undefined) return <Fragment key={at}>{one.inside.map(drawn)}</Fragment>;
      return (
        <a key={at} href={to} target="_blank" rel="noopener noreferrer">
          {one.inside.map(drawn)}
        </a>
      );
    }
  }
};
const Words = ({ children }: { children: string }) => <>{useMemo(() => inline(children), [children]).map(drawn)}</>;

function Blocks({ blocks, tight = false }: { blocks: readonly Block[]; tight?: boolean }) {
  return blocks.map((block, at): ReactNode => {
    switch (block.t) {
      case "heading": {
        const Tag = `h${block.level}` as "h1";
        return (
          <Tag key={at} data-heading>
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
          <div key={at} className="af-table" tabIndex={0} role="group" aria-label="Table">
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

/** With this much width the headings stand beside the document, else they stay folded above it. As in the stylesheet. */
const BESIDE = 1_100;
const unfold = (node: HTMLDetailsElement | null) => {
  if (node !== null) node.open = node.parentElement!.clientWidth >= BESIDE;
};

/** A document with this many headings gets a list of them. */
const LONG = 5;

export function DocumentView({ content, title, fill }: BuiltInProps) {
  const blocks = useMemo(() => parse(content), [content]);
  const root = useRef<HTMLElement>(null);
  const headings = blocks.flatMap((block) => (block.t === "heading" ? [block] : []));
  const top = Math.min(...headings.map((one) => one.level));
  return (
    <div className="af-paper" data-fill={fill || undefined}>
      {headings.length < LONG ? null : (
        <details className="af-contents" ref={fill ? unfold : undefined}>
          <summary>Contents</summary>
          <ol>
            {headings.map((one, at) => (
              <li key={at} style={{ paddingLeft: Math.min(one.level - top, 3) * 14 }}>
                <button type="button" onClick={() => root.current!.querySelectorAll(":scope > [data-heading]")[at]?.scrollIntoView({ block: "start" })}>
                  {plain(one.text)}
                </button>
              </li>
            ))}
          </ol>
        </details>
      )}
      <article ref={root} className="af-document" aria-label={title} data-document>
        <Blocks blocks={blocks} />
      </article>
    </div>
  );
}
