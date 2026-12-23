/** Before and now, as two slips cut from the page itself: what went is struck out, what came is marked. */
import { useState } from "react";
import { type Change, type Edit, hasPrice, likeness, marks } from "./rules";
import { stampOf } from "./times";
import { Button } from "./shared/parts";

const hostOf = (url: string) => (URL.canParse(url) ? new URL(url).host.replace(/^www\./, "") + new URL(url).pathname.replace(/\/$/, "") : url);
/** The line of the other side `line` most likely was or became. */
const twin = (line: string, others: readonly string[]) => others.map((other) => ({ other, alike: likeness(line, other) })).sort((a, b) => b.alike - a.alike).find(({ alike }) => alike >= 0.4)?.other;

/** `line` with the words the other side lacks marked, or marked whole when there is nothing to hold it against. */
function Line({ line, others, side, order, lead }: { line: string; others: readonly string[]; side: "before" | "now"; order: number; lead: boolean }) {
  const Mark = side === "before" ? "del" : "ins";
  const other = twin(line, others);
  const style = { "--order": order } as React.CSSProperties;
  return (
    <p className="rw-line" data-big={(lead && line.length <= 24) || undefined}>
      {other === undefined ? (
        <Mark style={style}>{line}</Mark>
      ) : (
        marks(line, other).map((part, i) => (part.same ? <span key={i}>{part.text}</span> : <Mark key={i} style={style} data-price={hasPrice(part.text) || undefined}>{part.text}</Mark>))
      )}
    </p>
  );
}

function Side({ edit, side }: { edit: Edit; side: "before" | "now" }) {
  // The prices are told large; without any, the first line is.
  const priced = [...edit.before, ...edit.after].some(hasPrice);
  const cut = edit.cut[side === "before" ? "before" : "after"];
  const [lines, others] = side === "before" ? [edit.before, edit.after] : [edit.after, edit.before];
  return (
    <div className="rw-part">
      {edit.above === "" ? null : <p className="rw-around">{edit.above}</p>}
      {lines.length === 0 ? <p className="rw-nothing">{side === "now" ? "Gone" : "Not there yet"}</p> : lines.map((line, i) => <Line key={i} line={line} others={others} side={side} order={i} lead={priced ? hasPrice(line) : i === 0} />)}
      {cut === 0 ? null : <p className="rw-around">and {cut} more {cut === 1 ? "line" : "lines"}</p>}
      {edit.below === "" ? null : <p className="rw-around">{edit.below}</p>}
    </div>
  );
}

const FIRST = 2;
export function Slips({ change }: { change: Change }) {
  const [all, setAll] = useState(false);
  const edits = all ? change.edits : change.edits.slice(0, FIRST);
  const rest = change.edits.length - FIRST;
  return (
    <div className="rw-slips-wrap">
      <div className="rw-slips">
        {(["before", "now"] as const).map((side) => (
          <section key={side} className="rw-slip" data-side={side} aria-label={side === "before" ? "Before" : "Now"}>
            <header>
              <strong>{side === "before" ? "Before" : "Now"}</strong>
              <span>{stampOf(side === "before" ? change.since : change.at)}</span>
            </header>
            {edits.map((edit, i) => (
              <Side key={i} edit={edit} side={side} />
            ))}
          </section>
        ))}
      </div>
      <p className="rw-from">
        {change.url.includes(".example/") ? hostOf(change.url) : (
          <a href={change.url} target="_blank" rel="noreferrer noopener">
            {hostOf(change.url)}
          </a>
        )}
        {rest > 0 && !all ? (
          <Button look="quiet" onClick={() => setAll(true)}>
            Show {rest} more {rest === 1 ? "change" : "changes"}
          </Button>
        ) : null}
        {all && change.more > 0 ? <span>and {change.more} more on the page</span> : null}
      </p>
    </div>
  );
}
