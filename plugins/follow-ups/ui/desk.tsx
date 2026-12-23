/** Follow-ups' screen, drawn by the page and by the sheet. */
import { useEffect, useRef, useState, type Ref } from "react";
import { Button, Loading, Problem, SampleNote } from "./shared/parts";
import { PluginIcon } from "./shared/icon";
import { focusOn, type Held, useHeld, useToday, readDraft } from "./api";
import { type Done, NewPromises } from "./confirm";
import { EntryForm } from "./entry";
import { List, type Tab } from "./list";
import { Library, Source } from "./notes";
import { PasteForm } from "./paste";
import { type Book, isReading, isStuck, type Note as Notes, pressing, type Said } from "./rules";
import "./follow-ups.css";

interface Shown {
  /** What is open: a promise's id, or "add" for the paste box. */
  readonly item: string | undefined;
  /** Opens another item, where the address holds it. Without it the screen keeps it itself. */
  readonly onItem?: (item?: string) => void;
}

export function FollowUps({ item, onItem, top }: Shown & { top?: Ref<HTMLDivElement> }) {
  const held = useHeld();
  const today = useToday();
  const { book, failed, refresh } = held;
  const empty = book !== undefined && book.notes.length === 0 && book.promises.length === 0;
  // One screen gave way to the other, and took what had the keyboard with it.
  const was = useRef<boolean>(undefined);
  useEffect(() => {
    if (book === undefined) return;
    if (was.current !== undefined && was.current !== empty) focusOn(...(empty ? ["[data-paste]"] : ["[data-cards=\"news\"] [data-first]", "[data-cards] [data-first]", "[data-add]"]));
    was.current = empty;
  }, [book === undefined, empty]);
  return (
    // A new element when the first screen gives way, so the next one starts at its beginning too.
    <div key={empty ? "first" : "desk"} className="fu-root" ref={top}>
      {failed === undefined ? null : <Problem onRetry={refresh}>{book === undefined ? "This didn't load." : "This may be out of date."}</Problem>}
      {book === undefined ? failed === undefined ? <Loading /> : null : empty ? <First book={book} today={today} held={held} /> : <Desk book={book} today={today} held={held} item={item} onItem={onItem} />}
    </div>
  );
}

function First({ book, today, held }: { book: Book; today: string; held: Held }) {
  const [adding, setAdding] = useState(false);
  return (
    <div className="fu-first">
      <PluginIcon size={52} />
      <h2>Keep track of what people promised in your meetings</h2>
      <p>Paste your notes. You see who promised what and by when, and later notes tell you what is done.</p>
      <Trouble held={held} />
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

function Desk({ book, today, held: whole, item, onItem }: Shown & { book: Book; today: string; held: Held }) {
  const [kept, setKept] = useState(item);
  const open = onItem === undefined ? kept : item;
  const setOpen = onItem ?? setKept;
  const adding = item === "add";
  const [form, setForm] = useState<"notes" | "one">();
  const [source, setSource] = useState<Said>();
  const [done, setDone] = useState<{ said: string; of: number | undefined }>();
  const [tab, setTab] = useState<Tab>("all");
  const [person, setPerson] = useState("");
  const now = Date.now();
  const reading = book.notes.some((note) => isReading(note, now));
  const closeNotes = () => {
    setForm(undefined);
    if (open === "add") setOpen(undefined);
  };
  const asked = useRef(false);
  useEffect(() => {
    // Sent from the first screen, which this one has just replaced.
    if (adding && reading && readDraft().text === "") closeNotes();
    else if (adding) setForm("notes");
    // Back leaves the form it opened. What was typed is kept.
    else if (asked.current) setForm((now) => (now === "notes" ? undefined : now));
    asked.current = adding;
  }, [adding]);
  // A link can open a promise that the list doesn't show as it is now. Not when the user closes the one that is open.
  const status = book.promises.find((one) => one.id === open)?.status;
  const there = status !== undefined;
  useEffect(() => {
    if (there) setTab((now) => (status === "open" ? (now === "closed" ? "all" : now) : "closed"));
  }, [open, there]);
  const onDone: Done = (said, after) => setDone({ said, of: after?.undo?.of });
  // Nothing to take back: it was read, so it goes by itself.
  useEffect(() => {
    if (done === undefined || done.of !== undefined) return;
    const timer = setTimeout(() => setDone(undefined), 6_000);
    return () => clearTimeout(timer);
  }, [done]);
  // What was said about the last change goes when the next one is made.
  const held: Held = { ...whole, act: (act) => (setDone(undefined), whole.act(act)), send: (action, input) => (setDone(undefined), whole.send(action, input)) };
  const opener = useRef<HTMLElement>(null);
  const onOpen = (said: Said) => {
    opener.current = document.activeElement as HTMLElement | null;
    setSource(said);
  };
  const parts = { book, today, held, onDone, onOpen };
  const listing = book.changes.length > 0 || book.promises.some((one) => one.status !== "proposed" && one.status !== "skipped");
  const summary = pressing(book, today);
  const goTo = (group: string) => {
    setTab("all");
    setPerson("");
    const part = `[data-group="${group}"]`;
    focusOn(`${part} [data-first]`, `${part} .fu-main`, "[data-list-of] .fu-tabs button");
    setTimeout(() => document.querySelector(`.fu-root ${part}`)?.scrollIntoView({ block: "start" }), 40);
  };
  const undo = async (of: number) => {
    const back = book.undo?.changes[0]?.promise ?? book.undo?.promises[0]?.id;
    if ((await held.act({ do: "undo", of })) !== undefined) focusOn(`[data-id="${back}"] [data-first]`, `[data-id="${back}"] .fu-main`, "[data-add]");
  };
  return (
    <>
      {source === undefined ? null : <Source said={source} book={book} today={today} onBack={() => (setSource(undefined), setTimeout(() => opener.current?.focus(), 30))} />}
      {/* Kept while notes are open, so Back lands where the user was. */}
      <div className="fu-all" hidden={source !== undefined}>
        {book.sample ? <SampleNote busy={held.busy} onRemove={() => void held.act({ do: "clear" })}>Three made-up meetings. Your own notes replace them.</SampleNote> : null}
        <div className="fu-actions">
          <Button data-add look="primary" aria-expanded={form === "notes"} onClick={() => (form === "notes" ? closeNotes() : (setForm("notes"), focusOn("[data-paste]")))}>
            Add notes
          </Button>
          <Button aria-expanded={form === "one"} onClick={() => setForm(form === "one" ? undefined : "one")}>
            Add one by hand
          </Button>
        </div>
        <Trouble held={held} />
        {form === "notes" ? <PasteForm book={book} today={today} held={held} onSent={() => (closeNotes(), focusOn("[data-cards=\"news\"] [data-first]", "[data-cards] [data-first]", "[data-add]"))} onClose={() => (closeNotes(), focusOn("[data-add]"))} /> : null}
        {form === "one" ? <EntryForm book={book} submit="Add" onClose={() => (setForm(undefined), focusOn("[data-add]"))} onSubmit={(values) => held.act({ do: "add", ...values, day: today })} /> : null}
        <Reads book={book} now={now} held={held} />
        {!listing || summary.length === 0 ? null : (
          <p className="fu-summary">
            {summary.map(({ group, text }) => (
              <button key={group} type="button" className="fu-link" onClick={() => goTo(group)}>
                {text}
              </button>
            ))}
          </p>
        )}
        <div className="fu-desk" data-list={listing || undefined}>
          {/* In a column beside the list where there is room. */}
          <NewPromises {...parts} />
          {listing ? <List {...parts} tab={tab} person={person} onTab={setTab} onPerson={setPerson} opened={open} onOpened={setOpen} /> : null}
          <Library book={book} today={today} held={held} open={onItem !== undefined} onOpen={onOpen} onDone={onDone} />
        </div>
        <div role="status" className="fu-done" data-shown={done !== undefined || undefined}>
          {done === undefined ? null : (
            <>
              <span>{done.said}</span>
              {done.of === undefined ? null : (
                <Button data-undo disabled={held.busy} onClick={() => void undo(done.of!)}>
                  Undo
                </Button>
              )}
              <Button look="quiet" onClick={() => (setDone(undefined), focusOn("[data-add]"))}>
                Dismiss
              </Button>
            </>
          )}
        </div>
      </div>
    </>
  );
}

/** Why the last thing wasn't done. Not beside "this may be out of date", which says it already. */
function Trouble({ held: { problem, refused, failed } }: { held: Held }) {
  if (problem === undefined || (failed !== undefined && !refused)) return null;
  return refused ? (
    <p role="alert" className="fu-note">
      {problem}
    </p>
  ) : (
    <Problem>{problem}</Problem>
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
        {reading !== undefined ? <p className="fu-note fu-reading">Reading “{reading.title}”. It carries on if you leave.</p> : last?.state === "read" && now - last.at < 3_600_000 ? <Outcome note={last} /> : null}
      </div>
      {stuck.map((note) => (
        <Problem key={note.id} onRetry={() => void held.send("again", { id: note.id })}>
          “{note.title}” couldn't be read. The notes are saved.
        </Problem>
      ))}
    </>
  );
}
function Outcome({ note }: { note: Notes }) {
  const { fresh, changes, again, left } = note.found!;
  const parts = [
    fresh + changes === 0 ? "nothing new" : [changes > 0 ? `${changes} ${changes === 1 ? "update" : "updates"}` : "", fresh > 0 ? `${fresh} new` : ""].filter((part) => part !== "").join(" and "),
    again > 0 ? `${again} mentioned again` : "",
    left > 0 ? `${left} left out, because the words weren't in the notes` : "",
  ].filter((part) => part !== "");
  return (
    <p className="fu-faint">
      Last read, “{note.title}”: {parts.join(", ")}.
    </p>
  );
}
