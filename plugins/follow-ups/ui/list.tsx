/** The list: what is late, due and open, by you and by others, and what is closed. */
import { useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import { copy, focusOn, useEscape } from "./api";
import { News, type Props } from "./confirm";
import { changedIn, EntryForm, Owner, plainQuote, Quote } from "./entry";
import { type Book, capital, closedOf, dayText, dueText, groupOf, isWhose, listed, ME, nudge, people, type Promised, settled, toNudge, type Whose } from "./rules";

export type Tab = "all" | "mine" | "theirs" | "nobody" | "closed";
const TABS: readonly (readonly [Tab, string])[] = [
  ["all", "All open"],
  ["mine", "You owe"],
  ["theirs", "Others owe"],
  ["nobody", "No owner"],
  ["closed", "Closed"],
];

/** Up to this many, the eye is quicker than a search. */
const FEW = 12;

export function List(props: Props & { tab: Tab; person: string; onTab: (tab: Tab) => void; onPerson: (person: string) => void; opened: string | undefined; onOpened: (id?: string) => void }) {
  const { book, today, held, tab, onTab, onPerson, opened, onOpened } = props;
  const names = people(book);
  const person = names.includes(props.person) ? props.person : "";
  const [renaming, setRenaming] = useState(false);
  const [find, setFind] = useState("");
  const wanted = find.trim().toLowerCase();
  const within = book.promises.filter((one) => (person === "" || isWhose(one, { name: person })) && (wanted === "" || `${one.what} ${one.who ?? ""} ${one.to ?? ""}`.toLowerCase().includes(wanted)));
  const narrowed: Book = { ...book, promises: within };
  const count = (which: Tab) => (which === "closed" ? closedOf(narrowed, "all").length : within.filter((one) => one.status === "open" && isWhose(one, which as Whose)).length);
  const groups = tab === "closed" ? [] : listed(settled(narrowed), tab, today);
  const news = tab === "closed" ? [] : book.changes.filter((change) => within.some((one) => one.id === change.promise && isWhose(one, tab)));
  const closed = tab === "closed" ? closedOf(narrowed, "all") : [];
  const entry = (one: Promised) => <Entry key={one.id} promise={one} {...props} open={opened === one.id} onToggle={(to = ".fu-main") => (onOpened(opened === one.id ? undefined : one.id), focusOn(`[data-id="${one.id}"] ${to}`))} />;
  return (
    <section className="fu-section" data-list-of aria-label="Your list">
      <div className="fu-filters">
        <div className="fu-tabs" role="group" aria-label="Show">
          {TABS.filter(([which]) => which !== "nobody" || tab === which || count(which) > 0).map(([which, name]) => (
            <button key={which} type="button" aria-pressed={tab === which} onClick={() => onTab(which)}>
              {name} <span className="fu-count">{count(which)}</span>
            </button>
          ))}
        </div>
        <div className="fu-narrow">
          {book.promises.length <= FEW && find === "" ? null : (
            <input type="search" className="wsp-field fu-find" aria-label="Find in the list" placeholder="Find" value={find} onChange={(event) => setFind(event.target.value)} />
          )}
          {names.length === 0 ? null : (
            <select className="wsp-field fu-select" aria-label="Person" value={person} onChange={(event) => onPerson(event.target.value)}>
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
      </div>
      {person === "" || !renaming ? null : (
        <Rename
          key={person}
          person={person}
          onClose={() => setRenaming(false)}
          onRename={async (to) => {
            if ((await held.act({ do: "rename", from: person, to })) === undefined) return;
            setRenaming(false);
            onPerson(to.trim());
          }}
        />
      )}
      {news.length === 0 ? null : (
        <div className="fu-group" data-group="Updates">
          <h3>
            Updates from your notes <span className="fu-count">{news.length}</span>
          </h3>
          <ul className="fu-cards" data-cards="news">
            {news.map((change, at) => (
              <News key={change.id} change={change} at={at} {...props} />
            ))}
          </ul>
        </div>
      )}
      {groups.map(({ group, promises }) => (
        <div key={group} className="fu-group" data-group={group} data-late={group === "Late" || undefined}>
          <h3>
            {group} <span className="fu-count">{promises.length}</span>
          </h3>
          <ul className="fu-list">{promises.map(entry)}</ul>
        </div>
      ))}
      {closed.length === 0 ? null : <ul className="fu-list">{closed.map(entry)}</ul>}
      {groups.length + closed.length + news.length > 0 ? null : (
        <p className="fu-empty">
          {wanted !== "" || person !== "" ? "Nothing here matches." : tab === "closed" ? "Nothing closed yet." : tab === "mine" ? "You owe nobody anything." : tab === "theirs" ? "You aren't waiting on anyone." : tab === "nobody" ? "Everything has an owner." : "Nothing is open."}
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
        <input className="wsp-field" autoFocus value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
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

function Entry({ promise, book, today, held, onDone, onOpen, open, onTab, onToggle }: Props & { promise: Promised; open: boolean; onTab: (tab: Tab) => void; onToggle: (to?: string) => void }) {
  const [mode, setMode] = useState<"edit" | "nudge">();
  const { id, who, due, moves, nudged, said, closed, status } = promise;
  const what = capital(promise.what);
  const isOpen = status === "open";
  const late = isOpen && groupOf(promise, today) === "Late";
  const theirs = who !== null && who !== ME;
  const close = async (as: "done" | "dropped") => {
    const after = await held.act({ do: "close", id, as, day: today });
    if (after === undefined) return;
    onDone(`${as === "done" ? "Closed" : "Dropped"}: ${what}.`, after);
    focusOn("[data-undo]");
  };
  // Said again since, with nothing changed: often the thing to know.
  const lately = isOpen && said.length > 1 ? said.at(-1)! : undefined;
  const nudgedToday = nudged.at(-1) === today;
  return (
    <li className="fu-entry" data-open={open || undefined} data-id={id}>
      <div className="fu-line">
        {isOpen ? (
          <button type="button" className="fu-tick" aria-label={`Done: ${what}`} title="Mark as done" disabled={held.busy} onClick={() => void close("done")}>
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M4 8.500l2.700 2.700L12 5.500" />
            </svg>
          </button>
        ) : null}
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
            {isOpen ? null : <span>{status === "done" ? "Done" : "Dropped"}</span>}
            <Owner who={who} />
            {moves.length === 0 ? null : <span>moved {times(moves.length)}</span>}
            {!isOpen || nudged.length === 0 ? null : <span>nudged {nudgedToday ? "today" : dayText(nudged.at(-1)!, today)}</span>}
            {!isOpen || due !== null ? null : <span>since {dayText(promise.day, today)}</span>}
          </span>
          {lately === undefined || open ? null : (
            <span className="fu-lately">
              {dayText(lately.day, today)}: “{plainQuote(lately.quote)}”
            </span>
          )}
        </button>
        {late && theirs && !open && !nudgedToday ? (
          <Button className="fu-nudge" aria-label={`Nudge ${who} about: ${what}`} onClick={() => (setMode("nudge"), onToggle(".fu-message textarea"))}>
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
            onSubmit={(values, opened) => held.act({ do: "edit", id, ...changedIn(opened!, values) })}
          />
        </div>
      ) : mode === "nudge" && who !== null ? (
        <Nudge id={id} who={who} book={book} today={today} held={held} onDone={onDone} onClose={() => (setMode(undefined), focusOn(`[data-id="${id}"] .fu-main`))} />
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
              <Button disabled={held.busy} onClick={async () => {
                  if ((await held.act({ do: "reopen", id })) === undefined) return;
                  onDone(`Open again: ${what}.`);
                  onTab("all");
                  focusOn(`[data-id="${id}"] .fu-main`);
                }}>
                Reopen
              </Button>
            )}
          </div>
        </div>
      )}
    </li>
  );
}

/** One message about promise `id` and everything else `who` should hear about. The user sends it; this only writes it. */
function Nudge({ id, who, book, today, held, onDone, onClose }: Omit<Props, "onOpen"> & { id: string; who: string; onClose: () => void }) {
  const [about] = useState(() => toNudge(book, who, today, id));
  const [text, setText] = useState(() => nudge(who, about, today, book.me[0]));
  const [copied, setCopied] = useState<boolean>();
  const mail = `mailto:?subject=${encodeURIComponent("Checking in")}&body=${encodeURIComponent(text)}`;
  return (
    <div className="fu-more" ref={useEscape<HTMLDivElement>(onClose)}>
      <label className="fu-message">
        <span>
          {about.length === 1 ? `A message for ${who}.` : `One message for ${who}, about ${about.length} things.`} Nothing is sent from here.
        </span>
        <textarea className="wsp-field" autoFocus rows={Math.min(14, text.split("\n").length + 1)} value={text} onChange={(event) => (setText(event.target.value), setCopied(undefined))} />
      </label>
      <div className="fu-actions">
        <Button look="primary" onClick={async () => setCopied(await copy(text))}>
          {copied === true ? "Copied" : "Copy"}
        </Button>
        {/* Longer than this, some mail apps cut it. */}
        {mail.length > 1_900 ? null : (
          <a className="wsp-btn" href={mail}>
            Open in email
          </a>
        )}
        <Button
          disabled={held.busy}
          onClick={async () => {
            const after = await held.act({ do: "nudged", ids: about.map((one) => one.id), day: today });
            if (after === undefined) return;
            onDone(`Noted: you nudged ${who} today.`, after);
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
