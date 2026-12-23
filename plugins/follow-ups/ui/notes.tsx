/** The notes themselves: one meeting's text with a sentence marked, and the list of all of them with the ways out. */
import { useEffect, useRef, useState } from "react";
import { Button, Loading, Problem } from "./shared/parts";
import type { Done } from "./confirm";
import { copy, download, type Held, useEscape, useNoteText } from "./api";
import { type Book, dayText, locate, type Said, toCsv, toMarkdown } from "./rules";

export function Source({ said, book, today, onBack }: { said: Said; book: Book; today: string; onBack: () => void }) {
  const { value, failed, refresh } = useNoteText(said.note);
  const mark = useRef<HTMLElement>(null);
  const note = book.notes.find((one) => one.id === said.note);
  const text = value?.text ?? undefined;
  useEffect(() => {
    if (text !== undefined) mark.current?.scrollIntoView?.({ block: "center" });
  }, [text]);
  const place = text === undefined ? undefined : locate(text, said.quote);
  return (
    <div className="fu-source" ref={useEscape<HTMLDivElement>(onBack)}>
      <div className="fu-head">
        <Button autoFocus onClick={onBack}>
          Back
        </Button>
        <h2>{note === undefined ? "Deleted notes" : `${note.title}, ${dayText(note.day, today)}`}</h2>
      </div>
      {failed === undefined || value !== undefined ? null : <Problem onRetry={refresh}>These notes didn't load.</Problem>}
      {value === undefined ? failed === undefined ? <Loading /> : null : text === undefined ? (
        <p className="fu-empty">You deleted these notes. {said.quote === "" ? "" : `The sentence is kept: “${said.quote}”`}</p>
      ) : (
        <p className="fu-text">
          {place === undefined ? (
            text
          ) : (
            <>
              {text.slice(0, place.start)}
              <mark ref={mark}>{text.slice(place.start, place.end)}</mark>
              {text.slice(place.end)}
            </>
          )}
        </p>
      )}
    </div>
  );
}

/** Everything read so far, export, and deleting. */
export function Library({ book, today, held, open, onOpen, onDone }: { book: Book; today: string; held: Held; open: boolean; onOpen: (said: Said) => void; onDone: Done }) {
  const [asking, setAsking] = useState<string>();
  const [said, setSaid] = useState("");
  const closed = book.promises.filter((one) => one.status === "done" || one.status === "dropped").length;
  const kept = book.promises.filter((one) => one.status !== "proposed" && one.status !== "skipped").length;
  return (
    <details className="fu-library" open={open}>
      <summary>Notes and export</summary>
      <div className="fu-actions">
        <Button disabled={kept === 0} onClick={async () => setSaid((await copy(toMarkdown(book, "all", today))) ? "Copied the open list." : "Couldn't copy.")}>
          Copy open list
        </Button>
        <Button disabled={kept === 0} onClick={() => download(`follow-ups-${today}.csv`, toCsv(book))}>
          Download all as CSV
        </Button>
        <span role="status" className="fu-faint">
          {said}
        </span>
      </div>
      <ul className="fu-notes">
        {[...book.notes].sort((a, b) => b.day.localeCompare(a.day)).map((note) => (
          <li key={note.id}>
            <button type="button" className="fu-link" onClick={() => onOpen({ note: note.id, day: note.day, quote: "" })}>
              {note.title}, {dayText(note.day, today)}
            </button>
            {asking === note.id ? (
              <>
                <span className="fu-faint">Your list keeps its promises and their sentences.</span>
                <Button look="danger" autoFocus disabled={held.busy} onClick={() => void held.act({ do: "forget", id: note.id })}>
                  Delete the text
                </Button>
                <Button look="quiet" onClick={() => setAsking(undefined)}>
                  Cancel
                </Button>
              </>
            ) : (
              <Button look="quiet" aria-label={`Delete notes: ${note.title}, ${dayText(note.day, today)}`} onClick={() => setAsking(note.id)}>
                Delete
              </Button>
            )}
          </li>
        ))}
      </ul>
      <div className="fu-actions">
        {asking === "all" ? (
          <>
            <span>Take every promise and all notes off your list? This can't be undone. The app's own log of past requests keeps what you sent.</span>
            <Button look="danger" autoFocus disabled={held.busy} onClick={() => void held.act({ do: "clear" })}>
              Delete everything
            </Button>
            <Button look="quiet" onClick={() => setAsking(undefined)}>
              Cancel
            </Button>
          </>
        ) : asking === "closed" ? (
          <>
            <span>Delete {closed === 1 ? "the closed promise" : `all ${closed} closed promises`}? This can't be undone.</span>
            <Button
              look="danger"
              autoFocus
              disabled={held.busy}
              onClick={async () => {
                if ((await held.act({ do: "prune" })) === undefined) return;
                setAsking(undefined);
                onDone(`Deleted ${closed} closed.`);
              }}
            >
              Delete closed
            </Button>
            <Button look="quiet" onClick={() => setAsking(undefined)}>
              Cancel
            </Button>
          </>
        ) : (
          <>
            {closed === 0 ? null : (
              <Button look="quiet" onClick={() => setAsking("closed")}>
                Delete closed
              </Button>
            )}
            <Button look="quiet" onClick={() => setAsking("all")}>
              Delete everything
            </Button>
          </>
        )}
      </div>
    </details>
  );
}
