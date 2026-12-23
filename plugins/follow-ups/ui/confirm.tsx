/** What the notes say, waiting for a yes: news about promises on the list first, then new ones. */
import { useState } from "react";
import { Button } from "./shared/parts";
import { focusOn, type Held } from "./api";
import { EntryForm, Owner, Quote } from "./entry";
import { type Book, capital, type Change, dayText, type Promised, type Said, waiting } from "./rules";

export type Undo = (said: string, back?: Parameters<Held["act"]>[0]) => void;
interface Props {
  readonly book: Book;
  readonly today: string;
  readonly held: Held;
  readonly onDone: Undo;
  readonly onOpen: (said: Said) => void;
}
const NEXT = ["[data-confirm] [data-first]", "[data-undo]", "[data-add]"];

export function ToConfirm(props: Props) {
  const { book, held, onDone } = props;
  const { changes, fresh } = waiting(book);
  if (changes.length + fresh.length === 0) return null;
  const owned = fresh.filter((one) => one.who !== null);
  return (
    <section className="fu-section" data-confirm aria-label="To confirm">
      {changes.length === 0 ? null : (
        <>
          <h3>
            Updates from your notes <span className="fu-count">{changes.length}</span>
          </h3>
          <ul className="fu-cards">
            {changes.map((change) => (
              <News key={change.id} change={change} {...props} />
            ))}
          </ul>
        </>
      )}
      {fresh.length === 0 ? null : (
        <>
          <div className="fu-head">
            <h3>
              New promises <span className="fu-count">{fresh.length}</span>
            </h3>
            {owned.length < 2 ? null : (
              <Button
                disabled={held.busy}
                onClick={async () => {
                  if (!(await held.act({ do: "confirm", ids: owned.map((one) => one.id) }))) return;
                  onDone(`Added ${owned.length}.`);
                  focusOn(...NEXT);
                }}
              >
                {owned.length === fresh.length ? `Add all ${owned.length}` : `Add the ${owned.length} with an owner`}
              </Button>
            )}
          </div>
          <ul className="fu-cards">
            {fresh.map((promise) => (
              <Fresh key={promise.id} promise={promise} {...props} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

const SAYS = { done: "Looks done", dropped: "No longer needed", moved: "New date" } as const;

function News({ change, book, today, held, onDone, onOpen }: Props & { change: Change }) {
  const promise = book.promises.find((one) => one.id === change.promise);
  if (promise === undefined) return null;
  const { kind, due } = change;
  const what = capital(promise.what);
  const [yes, no, said] = {
    done: ["Close it", "Still open", "Closed"],
    dropped: ["Drop it", "Keep it", "Dropped"],
    moved: [`Move to ${due === null ? "" : dayText(due, today)}`, promise.due === null ? "Keep it without a date" : `Keep ${dayText(promise.due, today)}`, "Moved"],
  }[kind] as [string, string, string];
  const first = promise.said[0];
  return (
    <li className="fu-card" data-kind={kind}>
      <p className="fu-says">{SAYS[kind]}</p>
      <p className="fu-what">{what}</p>
      <p className="fu-meta">
        <Owner who={promise.who} />
        {promise.due === null ? null : <span>due {dayText(promise.due, today)}</span>}
      </p>
      <div className="fu-pair">
        {first === undefined ? null : <Quote said={first} today={today} onOpen={onOpen} label="Promised" />}
        <Quote said={change.said} today={today} onOpen={onOpen} label="Now" />
      </div>
      <div className="fu-actions">
        <Button
          data-first
          disabled={held.busy}
          onClick={async () => {
            if (!(await held.act({ do: "accept", change: change.id }))) return;
            onDone(`${said}: ${what}.`, { do: kind === "moved" ? "unmove" : "reopen", id: promise.id });
            focusOn(...NEXT);
          }}
        >
          {yes}
        </Button>
        <Button look="quiet" disabled={held.busy} onClick={async () => (await held.act({ do: "dismiss", change: change.id })) && focusOn(...NEXT)}>
          {no}
        </Button>
      </div>
    </li>
  );
}

function Fresh({ promise, book, today, held, onDone, onOpen }: Props & { promise: Promised }) {
  const [editing, setEditing] = useState(false);
  const { id, who, what, due, words, said } = promise;
  if (editing)
    return (
      <li className="fu-card">
        <EntryForm book={book} from={promise} submit="Save" onClose={() => setEditing(false)} onSubmit={(values) => held.act({ do: "edit", id, ...values })} />
      </li>
    );
  return (
    <li className="fu-card" data-fresh>
      <p className="fu-what">{capital(what)}</p>
      <p className="fu-meta">
        <Owner who={who} />
        {due === null ? <span>no date</span> : <span>due {dayText(due, today)}</span>}
        {due === null || words === null ? null : <span className="fu-faint">“{words}”</span>}
      </p>
      {said[0] === undefined ? null : <Quote said={said[0]} today={today} onOpen={onOpen} />}
      <div className="fu-actions">
        <Button
          data-first
          disabled={held.busy}
          onClick={async () => {
            if (await held.act({ do: "confirm", ids: [id] })) focusOn(...NEXT);
          }}
        >
          Add
        </Button>
        <Button look="quiet" onClick={() => setEditing(true)}>
          {who === null ? "Give it an owner" : "Edit"}
        </Button>
        <Button
          look="quiet"
          disabled={held.busy}
          onClick={async () => {
            if (!(await held.act({ do: "skip", id }))) return;
            onDone(`Skipped: ${capital(what)}.`, { do: "reopen", id });
            focusOn(...NEXT);
          }}
        >
          Skip
        </Button>
      </div>
    </li>
  );
}
