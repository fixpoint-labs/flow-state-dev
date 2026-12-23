/** What waits for a yes: news about promises on the list, and new promises. */
import { useState } from "react";
import { Button } from "./shared/parts";
import { focusOn, type Held, nextCard } from "./api";
import { changedIn, EntryForm, Owner, plainQuote, Quote } from "./entry";
import { type Book, capital, type Change, dayText, type Promised, type Said, waiting } from "./rules";

/** Says what was done. With the record after it, the user can take it back. */
export type Done = (said: string, after?: Book) => void;
export interface Props {
  readonly book: Book;
  readonly today: string;
  readonly held: Held;
  readonly onDone: Done;
  readonly onOpen: (said: Said) => void;
}
/** More new promises than this, and the rest wait behind a press: the list below them matters too. */
const AT_ONCE = 5;

export function NewPromises(props: Props) {
  const { book, held, onDone } = props;
  const [all, setAll] = useState(false);
  const { fresh } = waiting(book);
  if (fresh.length === 0) return null;
  const owned = fresh.filter((one) => one.who !== null);
  const shown = all ? fresh : fresh.slice(0, AT_ONCE);
  const isAll = shown.length === fresh.length;
  return (
    <section className="fu-section" data-confirm>
      <div className="fu-head">
        <h2>
          New promises <span className="fu-count">{fresh.length}</span>
        </h2>
        {/* Nothing is added that the user hasn't had in front of them. */}
        {owned.length < 2 ? null : !isAll ? (
          <Button onClick={() => setAll(true)}>Show all {fresh.length}</Button>
        ) : (
          <Button
            disabled={held.busy}
            onClick={async () => {
              const after = await held.act({ do: "confirm", ids: owned.map((one) => one.id) });
              if (after === undefined) return;
              onDone(`Added ${owned.length}.`, after);
              focusOn(...nextCard("fresh", 0));
            }}
          >
            {owned.length === fresh.length ? `Add all ${owned.length}` : `Add the ${owned.length} with an owner`}
          </Button>
        )}
      </div>
      <ul className="fu-cards" data-cards="fresh">
        {shown.map((promise, at) => (
          <Fresh key={promise.id} promise={promise} at={at} {...props} />
        ))}
      </ul>
      {isAll ? null : (
        <button type="button" className="fu-link" onClick={() => (setAll(true), focusOn(...nextCard("fresh", AT_ONCE)))}>
          Show {fresh.length - shown.length} more
        </button>
      )}
    </section>
  );
}

const SAYS = { done: "Looks done", dropped: "No longer needed", moved: "New date" } as const;

/** News about one promise, in place of its row: until it is answered, the row would say what may no longer be true. */
export function News({ change, at, book, today, held, onDone, onOpen }: Props & { change: Change; at: number }) {
  const promise = book.promises.find((one) => one.id === change.promise);
  if (promise === undefined) return null;
  const { kind, due } = change;
  const what = capital(promise.what);
  const [yes, no] = {
    done: ["Close it", "Still open"],
    dropped: ["Drop it", "Keep it"],
    moved: [`Move to ${due === null ? "" : dayText(due, today)}`, promise.due === null ? "Keep it without a date" : `Keep ${dayText(promise.due, today)}`],
  }[kind] as [string, string];
  // The model can take one for the other.
  const other = { done: ["dropped", "No longer needed"], dropped: ["done", "It's done"], moved: undefined }[kind] as ["done" | "dropped", string] | undefined;
  const answer = async (act: Parameters<Held["act"]>[0], said: string) => {
    const after = await held.act(act);
    if (after === undefined) return;
    onDone(`${said}: ${what}.`, after);
    focusOn(...nextCard("news", at));
  };
  const accept = (as?: "done" | "dropped") => answer({ do: "accept", change: change.id, ...(as === undefined ? {} : { as }) }, { done: "Closed", dropped: "Dropped", moved: "Moved" }[as ?? kind]);
  const first = promise.said[0];
  // What was said of it later, without settling it. From the same notes, only what came after the news is kept.
  const last = promise.said.at(-1);
  const since = last !== undefined && (last.day > change.said.day || last.note === change.said.note) ? last : undefined;
  return (
    <li className="fu-card" data-kind={kind} data-id={promise.id}>
      <div className="fu-top">
        <p className="fu-what">{what}</p>
        <p className="fu-says">{SAYS[kind]}</p>
      </div>
      <p className="fu-meta">
        <Owner who={promise.who} />
        {promise.due === null ? null : <span>due {dayText(promise.due, today)}</span>}
      </p>
      <div className="fu-pair">
        {first === undefined ? null : <Quote said={first} today={today} onOpen={onOpen} label="Promised" />}
        <Quote said={change.said} today={today} onOpen={onOpen} label="Now" />
      </div>
      {since === undefined ? null : <Quote said={since} today={today} onOpen={onOpen} label="Said since" />}
      <div className="fu-actions">
        <Button data-first aria-label={`${yes}: ${what}`} disabled={held.busy} onClick={() => void accept()}>
          {yes}
        </Button>
        <Button look="quiet" aria-label={`${no}: ${what}`} disabled={held.busy} onClick={() => void answer({ do: "dismiss", change: change.id }, "Kept")}>
          {no}
        </Button>
        {other === undefined ? null : (
          <Button look="quiet" aria-label={`${other[1]}: ${what}`} disabled={held.busy} onClick={() => void accept(other[0])}>
            {other[1]}
          </Button>
        )}
      </div>
    </li>
  );
}

function Fresh({ promise, at, book, today, held, onDone, onOpen }: Props & { promise: Promised; at: number }) {
  const [editing, setEditing] = useState(false);
  const { id, who, due, words, said } = promise;
  const what = capital(promise.what);
  if (editing)
    return (
      <li className="fu-card">
        <EntryForm
          book={book}
          from={promise}
          submit="Save"
          onClose={() => (setEditing(false), focusOn(...nextCard("fresh", at)))}
          onSubmit={(values, opened) => held.act({ do: "edit", id, ...changedIn(opened!, values) })}
        />
      </li>
    );
  const answer = async (act: "confirm" | "skip") => {
    const after = await held.act(act === "confirm" ? { do: "confirm", ids: [id] } : { do: "skip", id });
    if (after === undefined) return;
    onDone(`${act === "confirm" ? "Added" : "Skipped"}: ${what}.`, after);
    focusOn(...nextCard("fresh", at));
  };
  return (
    <li className="fu-card" data-fresh data-id={id}>
      <p className="fu-what">{what}</p>
      <p className="fu-meta">
        <Owner who={who} />
        {due === null ? <span>no date</span> : <span>due {dayText(due, today)}</span>}
        {due === null || words === null ? null : <span className="fu-faint">“{plainQuote(words)}”</span>}
      </p>
      {said[0] === undefined ? null : <Quote said={said[0]} today={today} onOpen={onOpen} />}
      <div className="fu-actions">
        <Button data-first aria-label={`Add: ${what}`} disabled={held.busy} onClick={() => void answer("confirm")}>
          Add
        </Button>
        <Button look="quiet" aria-label={`${who === null ? "Give it an owner" : "Edit"}: ${what}`} onClick={() => setEditing(true)}>
          {who === null ? "Give it an owner" : "Edit"}
        </Button>
        <Button look="quiet" aria-label={`Skip: ${what}`} disabled={held.busy} onClick={() => void answer("skip")}>
          Skip
        </Button>
      </div>
    </li>
  );
}
