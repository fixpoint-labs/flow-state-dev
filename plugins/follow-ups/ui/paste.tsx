/** Where notes go in: the paste box, and what the reading needs to know about them. */
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { Button } from "./shared/parts";
import { newId } from "./shared/page";
import { keepDraft, NONE, readDraft, type Draft, type Held } from "./api";
import { type Book, LONGEST, plainTranscript, titleOf } from "./rules";

export function PasteForm({ book, today, held, onSent, onClose, extra }: { book: Book; today: string; held: Held; onSent: () => void; onClose?: () => void; extra?: ReactNode }) {
  const [draft, setDraft] = useState(readDraft);
  const [me, setMe] = useState(() => (book.sample ? "" : book.me.join(", ")));
  const [trouble, setTrouble] = useState<string>();
  const [sending, setSending] = useState(false);
  // The same notes sent twice, after an answer that got lost, are the same notes.
  const id = useRef(newId("n"));
  const file = useRef<HTMLInputElement>(null);
  const here = useRef(true);
  useEffect(() => {
    here.current = true;
    return () => void (here.current = false);
  }, []);
  const field = useId();
  const change = (part: Partial<Draft>) => {
    const next = { ...draft, ...part };
    setDraft(next);
    keepDraft(next);
    setTrouble(undefined);
    id.current = newId("n");
  };
  // A reply's button, in another window, can add to the draft while this form is open. Anything else typed there stays there.
  useEffect(() => {
    const onFocus = () => {
      const kept = readDraft();
      setDraft((now) => (now.text === "" || kept.text.startsWith(now.text) ? { ...kept, title: now.title || kept.title, day: now.day ?? kept.day } : now));
    };
    window.addEventListener("focus", onFocus);
    return () => window.removeEventListener("focus", onFocus);
  }, []);
  const load = async (chosen: File | undefined) => {
    if (chosen === undefined) return;
    if (chosen.size > LONGEST.text * 4) return setTrouble("That file is too big for one meeting's notes.");
    const text = plainTranscript(await chosen.text());
    if (text.includes("\u0000")) return setTrouble("That file isn't text. Copy the notes out of it and paste them here.");
    change({ text: draft.text.trim() === "" ? text : `${draft.text}\n\n${text}`, title: draft.title || chosen.name.replace(/\.\w+$/, "") });
  };
  const send = async () => {
    if (me.trim() === "") {
      setTrouble("Add your name as the notes write it, so your own promises can be told from other people's.");
      return document.getElementById(`${field}-me`)?.focus();
    }
    setSending(true);
    // Sent notes are no draft. Notes typed in a new form meanwhile are.
    keepDraft(NONE);
    const text = plainTranscript(draft.text);
    const done = await held.send("read", { id: id.current, title: draft.title.trim() || titleOf(text), day: draft.day ?? today, me, text });
    if (done === undefined && readDraft().text === "") keepDraft(draft);
    if (!here.current) return;
    setSending(false);
    if (done !== undefined) onSent();
  };
  const long = draft.text.length > LONGEST.text;
  return (
    <form
      className="fu-paste"
      onSubmit={(event) => {
        event.preventDefault();
        void send();
      }}
    >
      <label className="fu-hidden" htmlFor={`${field}-text`}>
        Meeting notes or transcript
      </label>
      <textarea id={`${field}-text`} data-paste className="fu-field" rows={9} placeholder="Paste meeting notes, a transcript or an email" value={draft.text} disabled={sending} onChange={(event) => change({ text: event.target.value })} />
      <div className="fu-fields">
        <label>
          <span>Meeting</span>
          <input className="fu-field" value={draft.title} maxLength={LONGEST.title} placeholder="Weekly sync" disabled={sending} onChange={(event) => change({ title: event.target.value })} />
        </label>
        <label>
          <span>Held on</span>
          <input className="fu-field" type="date" value={draft.day ?? today} max={today} disabled={sending} onChange={(event) => change({ day: event.target.value === "" || event.target.value === today ? null : event.target.value })} />
        </label>
        <label>
          <span>Your name in the notes (needed)</span>
          <input id={`${field}-me`} className="fu-field" value={me} placeholder="Alex, AK" disabled={sending} onChange={(event) => setMe(event.target.value)} />
        </label>
      </div>
      {trouble === undefined && !long ? null : (
        <p role="alert" className="fu-trouble">
          {long ? `That is ${(draft.text.length - LONGEST.text).toLocaleString("en")} characters too long. Split it in two.` : trouble}
        </p>
      )}
      <div className="fu-actions">
        <Button look="primary" type="submit" disabled={sending || long || draft.text.trim() === ""}>
          {sending ? "Reading your notes" : "Find follow-ups"}
        </Button>
        <Button disabled={sending} onClick={() => file.current!.click()}>
          Choose a file
        </Button>
        <input
          ref={file}
          type="file"
          hidden
          aria-label="Choose a notes file"
          accept=".txt,.md,.vtt,.srt,text/plain,text/markdown,text/vtt"
          onChange={(event) => {
            void load(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
        {onClose === undefined ? null : (
          <Button look="quiet" onClick={onClose}>
            {sending ? "Hide" : "Cancel"}
          </Button>
        )}
        {extra}
      </div>
    </form>
  );
}
