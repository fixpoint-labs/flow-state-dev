/** The list: what is late, due and open, by you and by others, and what is closed. */
import { useState } from "react";
import { Button } from "./shared/parts";
import { copy, focusOn, type Held, useEscape } from "./api";
import type { Undo } from "./confirm";
import { EntryForm, Owner, Quote } from "./entry";
import { type Book, capital, closedOf, dayText, dueText, groupOf, isWhose, listed, ME, nudge, people, type Promised, type Said, toNudge, type Whose } from "./rules";

interface Props {
  readonly book: Book;
  readonly today: string;
  readonly held: Held;
  readonly onDone: Undo;
  readonly onOpen: (said: Said) => void;
}
type Tab = "all" | "mine" | "theirs" | "closed";
const TABS: readonly (readonly [Tab, string])[] = [
  ["all", "All open"],
  ["mine", "You owe"],
  ["theirs", "Waiting on others"],
  ["closed", "Closed"],
];

export function List(props: Props & { tab: Tab; person: string; onTab: (tab: Tab) => void; onPerson: (person: string) => void; opened: string | undefined; onOpened: (id?: string) => void }) {
  const { book, today, held, tab, onTab, onPerson, opened, onOpened } = props;
  const names = people(book);
  const person = names.includes(props.person) ? props.person : "";
  const [renaming, setRenaming] = useState(false);
  const within = book.promises.filter((one) => person === "" || isWhose(one, { person }));
  const narrowed: Book = person === "" ? book : { ...book, promises: within };
  const count = (which: Tab) => (which === "closed" ? closedOf(narrowed, "all").length : within.filter((one) => one.status === "open" && isWhose(one, which as Whose)).length);
  const groups = tab === "closed" ? [] : listed(narrowed, tab, today);
  const closed = tab === "closed" ? closedOf(narrowed, "all") : [];
  const entry = (one: Promised) => <Entry key={one.id} promise={one} {...props} open={opened === one.id} onToggle={() => onOpened(opened === one.id ? undefined : one.id)} />;
  return (
    <section className="fu-section" data-list-of aria-label="Your list">
      <div className="fu-filters">
        <div className="fu-tabs" role="group" aria-label="Show">
          {TABS.map(([which, name]) => (
            <button key={which} type="button" aria-pressed={tab === which} onClick={() => onTab(which)}>
              {name} <span className="fu-count">{count(which)}</span>
            </button>
          ))}
        </div>
        {names.length === 0 ? null : (
          <select className="fu-field fu-select" aria-label="Person" value={person} onChange={(event) => onPerson(event.target.value)}>
            <option value="">Everyone</option>
            {names.map((name) => (
              <option key={name}>{name}</option>
            ))}
          </select>
        )}
        {person === "" ? null : (
          <Button look="quiet" onClick={() => setRenaming(!renaming)}>
            Rename
          </Button>
        )}
      </div>
      {person === "" || !renaming ? null : (
        <Rename
          key={person}
          person={person}
          onClose={() => setRenaming(false)}
          onRename={async (to) => {
            if (!(await held.act({ do: "rename", from: person, to }))) return;
            setRenaming(false);
            onPerson(to.trim());
          }}
        />
      )}
      {groups.map(({ group, promises }) => (
        <div key={group} className="fu-group" data-late={group === "Late" || undefined}>
          <h3>
            {group} <span className="fu-count">{promises.length}</span>
          </h3>
          <ul className="fu-list">{promises.map(entry)}</ul>
        </div>
      ))}
      {closed.length === 0 ? null : <ul className="fu-list">{closed.map(entry)}</ul>}
      {groups.length + closed.length > 0 ? null : (
        <p className="fu-empty">
          {tab === "closed" ? "Nothing closed yet." : tab === "mine" ? "You owe nobody anything." : tab === "theirs" ? "You aren't waiting on anyone." : "Nothing is open."}
        </p>
      )}
    </section>
  );
}

function Rename({ person, onRename, onClose }: { person: string; onRename: (to: string) => Promise<void>; onClose: () => void }) {
  const [name, setName] = useState(person);
  return (
    <form
      className="fu-rename"
      ref={useEscape<HTMLFormElement>(onClose)}
      onSubmit={(event) => {
        event.preventDefault();
        void onRename(name);
      }}
    >
      <label>
        <span>Name everywhere. The name of someone already here merges the two.</span>
        <input className="fu-field" autoFocus value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
      </label>
      <Button type="submit" disabled={name.trim() === "" || name.trim() === person}>
        Rename
      </Button>
      <Button look="quiet" onClick={onClose}>
        Cancel
      </Button>
    </form>
  );
}

const times = (n: number) => (n === 1 ? "once" : n === 2 ? "twice" : `${n} times`);

function Entry({ promise, book, today, held, onDone, onOpen, open, onToggle }: Props & { promise: Promised; open: boolean; onToggle: () => void }) {
  const [mode, setMode] = useState<"edit" | "nudge">();
  const { id, who, due, moves, nudged, said, closed, status } = promise;
  const what = capital(promise.what);
  const isOpen = status === "open";
  const late = isOpen && groupOf(promise, today) === "Late";
  const theirs = who !== null && who !== ME;
  const close = async (as: "done" | "dropped") => {
    if (!(await held.act({ do: "close", id, as, day: today }))) return;
    onDone(`${as === "done" ? "Closed" : "Dropped"}: ${what}.`, { do: "reopen", id });
    focusOn("[data-undo]");
  };
  const openWith = (next: "nudge") => {
    setMode(next);
    onToggle();
  };
  return (
    <li className="fu-entry" data-open={open || undefined} data-id={id}>
      <div className="fu-line">
        {isOpen ? (
          <button type="button" className="fu-tick" aria-label={`Done: ${what}`} title="Mark as done" disabled={held.busy} onClick={() => void close("done")}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 8.500l2.700 2.700L12 5.500" />
            </svg>
          </button>
        ) : (
          <span className="fu-mark">{status === "done" ? "Done" : "Dropped"}</span>
        )}
        <button
          type="button"
          className="fu-main"
          aria-expanded={open}
          onClick={() => {
            setMode(undefined);
            onToggle();
          }}
        >
          <span className="fu-what">{what}</span>
          <span className="fu-meta">
            <Owner who={who} />
            {moves.length === 0 ? null : <span>moved {times(moves.length)}</span>}
            {!isOpen || nudged.length === 0 ? null : <span>nudged {dayText(nudged.at(-1)!, today)}</span>}
            {!isOpen || due !== null ? null : <span>since {dayText(promise.day, today)}</span>}
          </span>
        </button>
        {late && theirs && !open ? (
          <Button className="fu-nudge" aria-label={`Nudge ${who} about: ${what}`} onClick={() => openWith("nudge")}>
            Nudge
          </Button>
        ) : null}
        <span className="fu-due" data-late={late || undefined} title={isOpen && due !== null ? dayText(due, today) : undefined}>
          {isOpen ? (due === null ? "" : dueText(due, today)) : dayText(closed!.day, today)}
        </span>
      </div>
      {!open ? null : mode === "edit" ? (
        <div className="fu-more">
          <EntryForm
            book={book}
            from={promise}
            submit="Save"
            onClose={() => {
              setMode(undefined);
              focusOn(`[data-id="${id}"] .fu-main`);
            }}
            onSubmit={(values) => held.act({ do: "edit", id, ...values })}
          />
        </div>
      ) : mode === "nudge" && who !== null ? (
        <Nudge who={who} book={book} today={today} held={held} onDone={onDone} onClose={() => (setMode(undefined), focusOn(`[data-id="${id}"] .fu-main`))} />
      ) : (
        <div className="fu-more">
          {closed?.said == null ? null : <Quote said={closed.said} today={today} onOpen={onOpen} label={status === "done" ? "Done" : "Dropped"} />}
          {said.length === 0 ? <p className="fu-faint">You added this on {dayText(promise.day, today)}.</p> : said.map((one, i) => <Quote key={`${one.note} ${i}`} said={one} today={today} onOpen={onOpen} label={i === 0 ? "Promised" : "Said again"} />)}
          {moves.length === 0 ? null : (
            <ol className="fu-moves" aria-label="Changes of date">
              {moves.map((move, i) => (
                <li key={i}>
                  {move.from === null ? "No date" : dayText(move.from, today)} to {move.to === null ? "no date" : dayText(move.to, today)}
                  {move.said === null ? ", by you" : <Quote said={move.said} today={today} onOpen={onOpen} />}
                </li>
              ))}
            </ol>
          )}
          <div className="fu-actions">
            {isOpen ? (
              <>
                {theirs ? <Button onClick={() => setMode("nudge")}>Nudge {who}</Button> : null}
                <Button onClick={() => setMode("edit")}>Edit</Button>
                <Button look="quiet" disabled={held.busy} onClick={() => void close("dropped")}>
                  No longer needed
                </Button>
              </>
            ) : (
              <Button disabled={held.busy} onClick={async () => (await held.act({ do: "reopen", id })) && focusOn("[data-add]")}>
                Reopen
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** One message about everything `who` should hear about. The user sends it; this only writes it. */
function Nudge({ who, book, today, held, onDone, onClose }: Omit<Props, "onOpen"> & { who: string; onClose: () => void }) {
  const [about] = useState(() => toNudge(book, who, today));
  const [text, setText] = useState(() => nudge(who, about, today, book.me[0]));
  const [copied, setCopied] = useState<boolean>();
  const mail = `mailto:?subject=${encodeURIComponent("Checking in")}&body=${encodeURIComponent(text)}`;
  return (
    <div className="fu-more" ref={useEscape<HTMLDivElement>(onClose)}>
      <label className="fu-message">
        <span>
          {about.length === 1 ? `A message for ${who}.` : `One message for ${who}, about ${about.length} things.`} Nothing is sent from here.
        </span>
        <textarea className="fu-field" autoFocus rows={Math.min(14, text.split("\n").length + 1)} value={text} onChange={(event) => (setText(event.target.value), setCopied(undefined))} />
      </label>
      <div className="fu-actions">
        <Button look="primary" onClick={async () => setCopied(await copy(text))}>
          {copied === true ? "Copied" : "Copy"}
        </Button>
        {/* Longer than this, some mail apps cut it. */}
        {mail.length > 1_900 ? null : (
          <a className="fu-btn" href={mail}>
            Open in email
          </a>
        )}
        <Button
          disabled={held.busy}
          onClick={async () => {
            if (!(await held.act({ do: "nudged", ids: about.map((one) => one.id), day: today }))) return;
            onDone(`Noted: you nudged ${who} today.`);
            onClose();
          }}
        >
          I sent it
        </Button>
        <Button look="quiet" onClick={onClose}>
          Cancel
        </Button>
      </div>
      <p role="status" className="fu-faint">
        {copied === false ? "Couldn't copy. Select the text and copy it yourself." : ""}
      </p>
    </div>
  );
}
