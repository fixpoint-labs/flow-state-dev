/** One capture: the words as they came, where they came from, and what can be done with them. */
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { ago, exactly } from "./api";
import { Markdown } from "./document";
import type { Capture } from "./rules";

/** Text that starts folded when it is long, and opens where it stands. */
export function Folded({ children }: { children: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [long, setLong] = useState(false);
  const [open, setOpen] = useState(false);
  useLayoutEffect(() => {
    const node = box.current!;
    // Folded by the stylesheet to a few lines: long is what that hides something of.
    const measure = () => setLong((now) => now || node.scrollHeight > node.clientHeight + 4);
    measure();
    const watch = typeof ResizeObserver === "undefined" ? undefined : new ResizeObserver(measure);
    watch?.observe(node);
    return () => watch?.disconnect();
  }, [children]);
  return (
    <div className="kh-folded" data-open={open || undefined} data-long={long || undefined}>
      <div ref={box}>
        <Markdown>{children}</Markdown>
      </div>
      {long ? (
        <button type="button" className="kh-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all"}
        </button>
      ) : null}
    </div>
  );
}

const from = (one: Capture): string => (one.by === "you" ? "You wrote it" : one.by === "heard" ? "You said it" : one.by === "reply" ? `From ${one.name}’s reply` : `From ${one.name}`);

export function CaptureCard({ capture, note, children }: { capture: Capture; note?: ReactNode; children?: ReactNode }) {
  const about = [capture.topic, capture.situation].filter((part) => part !== "").join(". ");
  return (
    <li className="kh-capture">
      <Folded>{capture.text}</Folded>
      {about === "" ? null : <p className="kh-about">{about}</p>}
      <div className="kh-foot">
        <span className="kh-meta">
          <b data-kind={capture.kind}>{capture.kind}</b>
          <span>{from(capture)}</span>
          <time dateTime={new Date(capture.at).toISOString()} title={exactly(capture.at)}>
            {ago(capture.at)}
          </time>
          {note}
        </span>
        {children === undefined ? null : <span className="kh-acts">{children}</span>}
      </div>
    </li>
  );
}
