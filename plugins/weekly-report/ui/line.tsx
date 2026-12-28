/** One line of a report: words edited in place, and under them what they rest on. */
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { Button } from "./shared/parts";
import { type Fact, type Line, LONGEST, titled } from "./rules";
import type { Links } from "./shared/page";
import { happened, moment } from "./words";

/** How far `text` is over what a line holds, in words, or undefined. */
export const tooLong = (text: string): string | undefined => (text.trim().length > LONGEST.line ? `${text.trim().length - LONGEST.line} characters too many. A line holds ${LONGEST.line}.` : undefined);

/** Text that looks like the page's own and is edited where it stands. Saved with Enter, or on leaving it; Escape puts it back. `empty`: may be left without words, and says this then. */
export function Words({ value, label, onSave, empty }: { value: string; label: string; onSave: ((text: string) => void) | undefined; empty?: string }) {
  // Held only once something was typed: a field that was just looked at must not save old words over newer ones.
  const [typed, setTyped] = useState<string>();
  const latest = useRef({ typed, value, onSave });
  latest.current = { typed, value, onSave };
  const note = useId();
  const save = () => {
    const { typed: text, value: old, onSave: keep } = latest.current;
    if (text === undefined || tooLong(text) !== undefined) return;
    latest.current.typed = undefined;
    if ((text.trim() !== "" || empty !== undefined) && text.trim() !== old) keep?.(text.trim());
    setTyped(undefined);
  };
  // Leaving the page takes the field away without leaving it first.
  useEffect(() => () => save(), []);
  const editing = typed !== undefined;
  // On the window, before anything else there can take the key.
  useEffect(() => {
    if (!editing) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.stopPropagation();
      event.preventDefault();
      latest.current.typed = undefined;
      setTyped(undefined);
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [editing]);
  if (onSave === undefined) return <p className="wk-words">{value}</p>;
  const text = typed ?? value;
  const over = tooLong(text);
  return (
    <div className="wk-field-of">
      <span className="wk-words" data-grow={`${text || empty || ""} `}>
        <textarea
          aria-label={label}
          aria-invalid={over !== undefined || undefined}
          aria-describedby={over === undefined ? undefined : note}
          rows={1}
          placeholder={empty}
          value={text}
          onChange={(event) => setTyped(event.target.value.replace(/\n/g, " "))}
          onBlur={save}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
            event.preventDefault();
            save();
          }}
        />
      </span>
      {over === undefined ? null : (
        <p id={note} role="alert" className="wk-age">
          {over} It isn’t saved yet.
        </p>
      )}
    </div>
  );
}

/** `words` with the part a model relied on marked. */
function Marked({ words, quote }: { words: string; quote: string | null }) {
  const at = quote === null ? -1 : words.toLowerCase().indexOf(quote.toLowerCase());
  if (at < 0) return <>{words}</>;
  return (
    <>
      {words.slice(0, at)}
      <mark>{words.slice(at, at + quote!.length)}</mark>
      {words.slice(at + quote!.length)}
    </>
  );
}

const LABELS: Readonly<Record<Fact["kind"], readonly [string, string]>> = { done: ["Task", "Result"], failed: ["Task", "Why it failed"], decided: ["Question", "Your answer"], waiting: ["Question", "Holds up"], reply: ["Starts with", "Reply"] };

/** What is on record for a line, word for word. */
export function Evidence({ fact, quote = null, nameOf, openTask, children }: { fact: Fact; quote?: string | null; nameOf: (id: string | null) => string | undefined; openTask: Links["openTask"] | undefined; children?: ReactNode }) {
  const [title, words] = LABELS[fact.kind];
  const who = nameOf(fact.who);
  return (
    <div className="wk-evidence">
      <dl>
        {fact.kind === "reply" ? null : (
          <>
            <dt>{title}</dt>
            <dd>
              <Marked words={fact.title} quote={quote} />
            </dd>
          </>
        )}
        <dt>{words}</dt>
        <dd>{fact.words === "" ? <em>None recorded.</em> : <Marked words={fact.words} quote={quote} />}</dd>
        <dt>When</dt>
        <dd>
          {moment(fact.at)}
          {who === undefined ? "" : `, ${who}`}
          {fact.times > 1 ? `. The latest of ${fact.times}.` : ""}
        </dd>
      </dl>
      {openTask === undefined && children === undefined ? null : (
        <div className="wk-buttons">
          {openTask === undefined || fact.task === null ? null : <Button onClick={() => openTask(fact.task!)}>Open the task</Button>}
          {children}
        </div>
      )}
    </div>
  );
}

/** The quiet line under a report's line; pressed, it opens the evidence. */
export function Source({ summary, warn, children }: { summary: ReactNode; warn?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <>
      <button type="button" className="wk-source" data-warn={warn || undefined} aria-expanded={open} aria-controls={id} onClick={() => setOpen(!open)}>
        <span>{summary}</span>
        <svg viewBox="0 0 12 12" aria-hidden="true">
          <path d="M3 4.5 6 7.5 9 4.5" />
        </svg>
      </button>
      <div id={id}>{open ? children : null}</div>
    </>
  );
}

export function Remove({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" className="wk-remove" aria-label={label} title="Remove" onClick={onClick}>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d="M3 3l6 6M9 3l-6 6" />
      </svg>
    </button>
  );
}

export function ReportLine({ line, changed, nameOf, openTask, onSave, onRemove, onChecked }: { onChecked?: () => void; line: Line; changed: string | undefined; nameOf: (id: string | null) => string | undefined; openTask: Links["openTask"] | undefined; onSave: ((text: string) => void) | undefined; onRemove: () => void }) {
  const { fact, quote } = line;
  const said = quote ?? (fact?.kind === "decided" || fact?.kind === "waiting" ? "" : (fact?.words ?? ""));
  return (
    <li className="wk-line" data-line={line.id}>
      <div className="wk-line-top">
        <Words value={line.text} label={`Line: ${line.text}`} onSave={onSave} />
        {onSave === undefined ? null : <Remove label={`Remove: ${line.text}`} onClick={onRemove} />}
      </div>
      {fact === null ? (
        <p className="wk-meta">Written by you</p>
      ) : (
        <Source
          warn={line.doubt && !line.edited}
          summary={
            <>
              {line.doubt && !line.edited ? <strong>Check this. </strong> : null}
              {happened(fact)}
              {line.edited ? " · Edited by you" : ""}
              {said === "" ? "" : ` · “${said}”`}
            </>
          }
        >
          <Evidence fact={fact} quote={quote} nameOf={nameOf} openTask={openTask}>
            {onSave === undefined || line.text === titled(fact) ? undefined : <Button onClick={() => onSave(titled(fact))}>Use the recorded words</Button>}
          </Evidence>
        </Source>
      )}
      {!line.doubt || line.edited || onSave === undefined ? null : (
        <Button className="wk-carry" aria-label={`Looks right: ${line.text}`} onClick={onChecked}>
          Looks right
        </Button>
      )}
      {changed === undefined ? null : <p className="wk-changed">{changed}</p>}
    </li>
  );
}
