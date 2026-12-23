/** Follow-ups' screen (`teammates.sheets`). */
import { useEffect, useState, type ReactNode } from "react";
import { Button, Loading, Problem, SampleNote } from "./shared/parts";
import { PluginIcon } from "./shared/icon";
import { useStartAtTop } from "./shared/page";
import { focusOn, type Held, useHeld, useToday } from "./api";
import { ToConfirm } from "./confirm";
import { EntryForm } from "./entry";
import { List } from "./list";
import { Library, Source } from "./notes";
import { PasteForm } from "./paste";
import { type Act, type Book, isReading, isStuck, type Note as Notes, type Said } from "./rules";
import "./follow-ups.css";

export default function MainSheet({ item }: { item?: string }) {
  const held = useHeld();
  const today = useToday();
  const { book, failed, refresh, problem } = held;
  const empty = book !== undefined && book.notes.length === 0 && book.promises.length === 0;
  const top = useStartAtTop();
  return (
    // A new element when the first screen gives way, so the next one starts at its beginning too.
    <div key={empty ? "first" : "desk"} className="fu-root" ref={top}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{book === undefined ? "This didn't load." : "This may be out of date."}</Problem>}
      {book === undefined ? failed === undefined ? <Loading /> : null : empty ? <First book={book} today={today} held={held} problem={problem} /> : <Desk book={book} today={today} held={held} adding={item === "add"} />}
    </div>
  );
}

function First({ book, today, held, problem }: { book: Book; today: string; held: Held; problem: string | undefined }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="fu-first">
      <PluginIcon size={52} />
      <h2>Keep track of what people promised in your meetings</h2>
      <p>Paste your notes. You see who promised what and by when, and later notes tell you what is done.</p>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <PasteForm
        book={book}
        today={today}
        held={held}
        onSent={() => undefined}
        extra={
          <Button look="quiet" disabled={held.busy} onClick={() => void held.send("loadSample", { today })}>
            Show me a sample
          </Button>
        }
      />
      {adding ? (
        <EntryForm book={book} submit="Add" onClose={() => setAdding(false)} onSubmit={(values) => held.act({ do: "add", ...values, day: today })} />
      ) : (
        <button type="button" className="fu-link" onClick={() => setAdding(true)}>
          Or add one promise by hand
        </button>
      )}
    </div>
  );
}

function Desk({ book, today, held: whole, adding }: { book: Book; today: string; held: Held; adding: boolean }) {
  const [form, setForm] = useState<"notes" | "one" | undefined>(adding ? "notes" : undefined);
  const [source, setSource] = useState<Said>();
  const [done, setDone] = useState<{ said: string; back?: Act }>();
  const [tab, setTab] = useState<"all" | "mine" | "theirs" | "closed">("all");
  const [person, setPerson] = useState("");
  useEffect(() => {
    if (adding) setForm("notes");
  }, [adding]);
  // What was said about the last change goes when the next one is made.
  const held: Held = { ...whole, act: (act) => (setDone(undefined), whole.act(act)) };
  const onDone = (said: string, back?: Act) => setDone({ said, back });
  if (source !== undefined) return <Source said={source} book={book} today={today} onBack={() => (setSource(undefined), focusOn("[data-add]"))} />;
  const parts = { book, today, held, onDone, onOpen: setSource };
  const now = Date.now();
  return (
    <>
      {book.sample ? <SampleNote busy={held.busy} onRemove={() => void held.act({ do: "clear" })}>Three made-up meetings. Your own notes replace them.</SampleNote> : null}
      <div className="fu-actions">
        <Button data-add look="primary" aria-expanded={form === "notes"} onClick={() => (setForm(form === "notes" ? undefined : "notes"), focusOn("[data-paste]"))}>
          Add notes
        </Button>
        <Button aria-expanded={form === "one"} onClick={() => setForm(form === "one" ? undefined : "one")}>
          Add one by hand
        </Button>
      </div>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {form === "notes" ? <PasteForm book={book} today={today} held={held} onSent={() => (setForm(undefined), focusOn("[data-confirm] [data-first]", "[data-add]"))} onClose={() => setForm(undefined)} /> : null}
      {form === "one" ? <EntryForm book={book} submit="Add" onClose={() => (setForm(undefined), focusOn("[data-add]"))} onSubmit={(values) => held.act({ do: "add", ...values, day: today })} /> : null}
      <Reads book={book} now={now} held={held} />
      <ToConfirm {...parts} />
      {book.promises.every((one) => one.status === "proposed" || one.status === "skipped") ? null : <List {...parts} tab={tab} person={person} onTab={setTab} onPerson={setPerson} />}
      <Library book={book} today={today} held={held} />
      <div role="status" className="fu-done" data-shown={done !== undefined || undefined}>
        {done === undefined ? null : (
          <>
            <span>{done.said}</span>
            {done.back === undefined ? null : (
              <Button data-undo disabled={held.busy} onClick={async () => (await held.act(done.back!)) && (setDone(undefined), focusOn("[data-confirm] [data-first]", "[data-add]"))}>
                Undo
              </Button>
            )}
            <Button look="quiet" onClick={() => (setDone(undefined), focusOn("[data-add]"))}>
              Dismiss
            </Button>
          </>
        )}
      </div>
    </>
  );
}

/** How the last reading went. */
function Reads({ book, now, held }: { book: Book; now: number; held: Held }) {
  const reading = book.notes.find((note) => isReading(note, now));
  const stuck = book.notes.filter((note) => isStuck(note, now));
  const last = book.sample ? undefined : [...book.notes].sort((a, b) => b.at - a.at)[0];
  return (
    <>
      <div role="status" className="fu-reads">
        {reading !== undefined ? <Note reading>Reading “{reading.title}”. You can close this, it carries on.</Note> : last?.state === "read" && now - last.at < 3_600_000 ? <Outcome note={last} /> : null}
      </div>
      {stuck.map((note) => (
        <Problem key={note.id} onRetry={() => void held.send("again", { id: note.id })}>
          “{note.title}” couldn't be read. The notes are saved.
        </Problem>
      ))}
    </>
  );
}
const Note = ({ children, reading }: { children: ReactNode; reading?: boolean }) => (
  <p className="fu-faint" data-reading={reading || undefined}>
    {children}
  </p>
);
function Outcome({ note }: { note: Notes }) {
  const { fresh, changes, again, left } = note.found!;
  const parts = [
    fresh + changes === 0 ? "nothing new" : [changes > 0 ? `${changes} ${changes === 1 ? "update" : "updates"}` : "", fresh > 0 ? `${fresh} new` : ""].filter((part) => part !== "").join(" and "),
    again > 0 ? `${again} mentioned again` : "",
    left > 0 ? `${left} left out, because the words weren't in the notes` : "",
  ].filter((part) => part !== "");
  return (
    <Note>
      Last read, “{note.title}”: {parts.join(", ")}.
    </Note>
  );
}
