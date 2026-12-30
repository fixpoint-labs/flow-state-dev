/** The report as a document, to copy or save as Markdown. */
import { useMemo, useState } from "react";
import { Announce, Button } from "@flow-state-dev/workstation/plugin-ui";
import type { Held } from "./api";
import { type Block, markdown, report } from "./report";
import { Copy } from "./copy";
import { Said } from "./said";

export function ReportPage({ held }: { held: Held }) {
  const { register, standing, seen, project } = held;
  const [now] = useState(Date.now);
  const blocks = useMemo(() => report(register, standing, seen, project, now), [register, standing, seen, project, now]);
  const [said, setSaid] = useState("");
  const save = () => {
    const url = URL.createObjectURL(new Blob([markdown(blocks)], { type: "text/markdown" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `security-review-${project.folder.replace(/[^\w.-]+/g, "-")}-${new Date(now).toISOString().slice(0, 10)}.md`;
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 1_000);
    setSaid("Saved.");
  };
  return (
    <div className="sr-report">
      <div className="sr-steps">
        <Button look="primary" onClick={save}>
          Save as Markdown
        </Button>
        <Copy text={() => markdown(blocks)}>Copy</Copy>
        <span className="sr-quiet" aria-hidden="true">
          {said}
        </span>
        <Announce>{said}</Announce>
      </div>
      <div className="sr-page">
        {blocks.map((block, at) => (
          <Drawn key={at} block={block} />
        ))}
      </div>
    </div>
  );
}
function Drawn({ block }: { block: Block }) {
  switch (block.is) {
    case "h1":
      return <h2 className="sr-page-title">{block.text}</h2>;
    case "h2":
      return <h3>{block.text}</h3>;
    case "h3":
      return <h4>{block.text}</h4>;
    case "p":
      return (
        <p>
          <Said>{block.text}</Said>
        </p>
      );
    case "code":
      return <pre tabIndex={0}>{block.text}</pre>;
    case "list":
      return (
        <ul>
          {block.items.map((item, at) => (
            <li key={at}>{item}</li>
          ))}
        </ul>
      );
    case "table":
      return (
        <div className="sr-table">
          <table>
            <thead>
              <tr>
                {block.head.map((cell) => (
                  <th key={cell} scope="col">
                    {cell}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {block.lines.map((cells) => (
                <tr key={cells[0]}>
                  {cells.map((cell, at) => (at === 0 ? <th key={at} scope="row">{cell}</th> : <td key={at}>{cell}</td>))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
  }
}
