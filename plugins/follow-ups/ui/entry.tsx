/** One promise, as every screen draws it: its words, its sentence, and the form that changes it. */
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { useEscape } from "./api";
import { type Book, capital, dayText, known, LONGEST, ME, nameOf, type Said } from "./rules";

/** A quote without the list mark it was pasted with. */
export const plainQuote = (quote: string) => quote.replace(/^\s*[-*•]\s+/, "");
/** The words in the notes, with the day and a way to see them in place. */
export function Quote({ said, today, onOpen, label }: { said: Said; today: string; onOpen: ((said: Said) => void) | undefined; label?: string }) {
  return (
    <figure className="fu-quote">
      <blockquote>{plainQuote(said.quote)}</blockquote>
      <figcaption>
        {label === undefined ? "" : `${label}, `}
        {dayText(said.day, today)}
        {onOpen === undefined ? null : (
          <button type="button" className="fu-link" aria-label={`Show in notes, ${dayText(said.day, today)}: ${plainQuote(said.quote)}`} onClick={() => onOpen(said)}>
            Show in notes
          </button>
        )}
      </figcaption>
    </figure>
  );
}

export interface Values {
  readonly who: string | null;
  readonly what: string;
  readonly due: string | null;
}
/** Only what the form changed in `from`: another window may have changed the rest meanwhile. */
export const changedIn = (from: Values, to: Values): Partial<Values> => ({
  ...(to.what === capital(from.what) ? {} : { what: to.what }),
  ...(to.who === (from.who === null ? null : nameOf(from.who)) ? {} : { who: to.who }),
  ...(to.due === from.due ? {} : { due: to.due }),
});
/** What, who and when, to add or to change. `onSubmit` also gets `from` as it was when the form opened, which is what the user changed. */
export function EntryForm({ book, from, submit, onSubmit, onClose }: { book: Book; from?: Values; submit: string; onSubmit: (values: Values, opened: Values | undefined) => Promise<Book | undefined>; onClose: () => void }) {
  const [what, setWhat] = useState(from === undefined ? "" : capital(from.what));
  const [who, setWho] = useState(from === undefined ? "You" : from.who === null ? "" : nameOf(from.who));
  const [due, setDue] = useState(from?.due ?? "");
  const [opened] = useState(from);
  const [sending, setSending] = useState(false);
  const names = useId();
  const first = useRef<HTMLInputElement>(null);
  // With no owner yet, that is what the form is for.
  const second = useRef<HTMLInputElement>(null);
  useEffect(() => (from !== undefined && from.who === null ? second : first).current!.focus(), []);
  return (
    <form
      ref={useEscape<HTMLFormElement>(onClose)}
      className="fu-entry-form"
      onSubmit={async (event) => {
        event.preventDefault();
        setSending(true);
        const done = await onSubmit({ who: who.trim() === "" ? null : who, what, due: due === "" ? null : due }, opened);
        setSending(false);
        if (done !== undefined) onClose();
      }}
    >
      <label className="fu-wide">
        <span>What</span>
        <input ref={first} className="wsp-field" value={what} maxLength={LONGEST.what} required placeholder="Send the Q3 numbers" onChange={(event) => setWhat(event.target.value)} />
      </label>
      <label>
        <span>Who</span>
        <input ref={second} className="wsp-field" value={who} maxLength={LONGEST.who} list={names} placeholder="No owner" onChange={(event) => setWho(event.target.value)} />
        <datalist id={names}>
          {["You", ...known(book)].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      </label>
      <label>
        <span>Due</span>
        <input className="wsp-field" type="date" value={due} onChange={(event) => setDue(event.target.value)} />
      </label>
      <div className="fu-actions">
        <Button look="primary" type="submit" disabled={sending || what.trim() === ""}>
          {submit}
        </Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export const Owner = ({ who }: { who: string | null }) => (
  <span className="fu-owner" data-who={who === null ? "nobody" : who === ME ? "me" : undefined}>
    {nameOf(who)}
  </span>
);
