/** One week's report: read it, follow a line to its pull requests, copy it. */
import { createElement, Fragment, type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { drawBody, followPointer } from "./drawing";
import { LOOK } from "./look";
import { isPartWeek, type Report } from "./rules";
import { asHtml, asMarkdown, headline, moment } from "./words";

interface DocumentProps {
  readonly report: Report;
  /** Absent for the sample, whose pull requests are nowhere. */
  readonly again?: { readonly busy: boolean; /** Absent for a week too long ago to be written again. */ readonly run: (() => void) | undefined };
  /** Saves it to Artifacts, or opens what was saved. Each answers with what to tell the user. Absent without that plugin. */
  readonly artifact?: { readonly busy: boolean; readonly wait: boolean; readonly save?: () => Promise<string>; readonly open?: () => Promise<string> } | undefined;
}
export function Document({ report, again, artifact }: DocumentProps) {
  const root = useRef<HTMLElement>(null);
  useEffect(() => followPointer(root.current!), []);
  return (
    <article ref={root} className="wk-doc" aria-label="Report">
      <style>{LOOK}</style>
      <Bar report={report} again={again} artifact={artifact} />
      {createElement(Fragment, null, ...drawBody<ReactNode>(createElement as never, { report, links: again !== undefined, again: again?.run !== undefined }))}
    </article>
  );
}

/** Stays in view: how much was merged, when it was read, and the ways to take it along. */
function Bar({ report, again, artifact }: DocumentProps) {
  const [said, setSaid] = useState("");
  const [byHand, setByHand] = useState<string>();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const tell = (text: string) => {
    clearTimeout(timer.current);
    setSaid(text);
    timer.current = setTimeout(() => setSaid(""), 5_000);
  };
  const copy = async (markdown: boolean) => {
    const text = asMarkdown(report);
    try {
      if (markdown || typeof ClipboardItem === "undefined") await navigator.clipboard.writeText(text);
      else await navigator.clipboard.write([new ClipboardItem({ "text/html": new Blob([asHtml(report)], { type: "text/html" }), "text/plain": new Blob([text], { type: "text/plain" }) })]);
      setByHand(undefined);
      tell(markdown ? "Copied as Markdown." : "Copied.");
    } catch {
      setByHand(text);
    }
  };
  return (
    <>
      <header className="wk-bar">
        <p>
          <strong>{headline(report)}</strong>
          <small role="status">{said !== "" ? said : `Read ${moment(report.at)}`}</small>
        </p>
        <div className="wk-buttons">
          {again?.run === undefined ? null : (
            <Button look="quiet" disabled={again.busy} onClick={again.run}>
              {again.busy ? "Writing…" : isPartWeek(report) ? "Bring up to date" : "Write again"}
            </Button>
          )}
          {artifact === undefined ? null : (
            <Button look="quiet" disabled={artifact.busy || artifact.wait} onClick={() => void (artifact.save ?? artifact.open)!().then(tell)}>
              {artifact.busy ? "Saving…" : artifact.save === undefined ? "Open in Artifacts" : "Save to Artifacts"}
            </Button>
          )}
          <Button look="quiet" data-extra onClick={() => void copy(true)}>
            Copy Markdown
          </Button>
          <Button onClick={() => void copy(false)}>Copy</Button>
        </div>
      </header>
      {byHand === undefined ? null : (
        <label className="wk-byhand">
          The browser didn’t allow copying. Select the text and copy it yourself.
          <textarea readOnly rows={8} value={byHand} onFocus={(event) => event.target.select()} />
        </label>
      )}
    </>
  );
}
