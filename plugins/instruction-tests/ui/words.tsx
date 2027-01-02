/** A model's answer as text a person reads: headings, lists, bold and code. Never HTML, so an answer can't put anything else on the page. */
import type { ReactNode } from "react";

const inline = (text: string): ReactNode[] =>
  text.split(/(\*\*[^*]+\*\*|`[^`]+`)/).map((part, at) => (part.startsWith("**") && part.length > 4 ? <strong key={at}>{part.slice(2, -2)}</strong> : part.startsWith("`") && part.length > 2 ? <code key={at}>{part.slice(1, -1)}</code> : part));

const ITEM = /^\s*(?:[-*•]|\d+[.)])\s+/;
export function Words({ children }: { children: string }) {
  const blocks = children
    .replace(/\r/g, "")
    .split(/\n{2,}|\n(?=#{1,6} )/)
    .filter((block) => block.trim() !== "");
  return (
    <div className="it-words">
      {blocks.map((block, at) => {
        const lines = block.split("\n").filter((line) => line.trim() !== "");
        if (/^#{1,6} /.test(lines[0]!)) {
          const [first, ...rest] = lines;
          return (
            <div key={at}>
              <p>
                <strong>{inline(first!.replace(/^#+ /, "").replace(/\*\*/g, ""))}</strong>
              </p>
              {rest.length === 0 ? null : <Lines lines={rest} />}
            </div>
          );
        }
        return <Lines key={at} lines={lines} />;
      })}
    </div>
  );
}

function Lines({ lines }: { lines: readonly string[] }) {
  if (lines.every((line) => ITEM.test(line))) {
    const items = lines.map((line, at) => <li key={at}>{inline(line.replace(ITEM, ""))}</li>);
    return /^\s*\d/.test(lines[0]!) ? <ol>{items}</ol> : <ul>{items}</ul>;
  }
  return <p>{lines.flatMap((line, at) => (at === 0 ? inline(line) : [<br key={`br${at}`} />, ...inline(line)]))}</p>;
}
