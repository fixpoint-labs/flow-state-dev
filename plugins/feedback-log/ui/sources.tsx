/** Where the requests came from: each source's own text, with the words that were taken marked. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button, Loading, Problem, errorText } from "@flow-state-dev/workstation/plugin-ui";
import { dayWords, many, useLog, usePage, useReadOn } from "./api";
import { dayAt, type SourceLine, type SourcePage } from "./rules";
import { Quote } from "./quote";

const KIND = { paste: "Pasted", csv: "CSV file", reply: "From a conversation", team: "Passed on by a teammate" } as const;

export function Sources() {
  const { shown, go } = useLog();
  return (
    <ul className="fl-lines">
      {shown.sources.map((one) => (
        <li key={one.id}>
          <span>
            <button type="button" className="fl-title" onClick={() => go({ source: one.id })}>
              {one.title}
            </button>
            <small>
              {KIND[one.kind]}, {dayWords(dayAt(one.at))}
              {one.kind === "csv" ? `, ${many(one.entries, "row")}` : ""}
            </small>
          </span>
          <span className="fl-num">{one.state === "reading" && !one.stopped ? "Reading" : one.stopped ? "Not finished" : one.waiting > 0 ? `${one.waiting} to review` : many(one.counted, "request")}</span>
        </li>
      ))}
    </ul>
  );
}

/** A source that is being read, or that needs a push. */
export function Progress({ source }: { source: SourceLine }) {
  const { notice } = useLog();
  const readOn = useReadOn();
  const [asked, setAsked] = useState(false);
  const going = source.state === "reading" && !source.stopped;
  // It runs: the next time it stops, it can be asked for again.
  useEffect(() => {
    if (going) setAsked(false);
  }, [going]);
  if (going)
    return (
      <div className="fl-progress">
        <span>
          Reading “{source.title}”{source.read === source.parts ? ". Sorting into themes" : ""}
        </span>
        <span className="fl-num">
          {source.read} of {source.parts}
        </span>
        <progress max={source.parts + 1} value={source.read} aria-label={`Reading ${source.title}`} />
      </div>
    );
  return (
    <div className="wsp-note" data-tone="problem" role="alert">
      <span>
        “{source.title}”: {source.trouble ?? (source.state === "waiting" ? "not read yet." : "the reading stopped.")}
      </span>
      <Button
        disabled={asked}
        onClick={() => {
          setAsked(true);
          readOn(source.id).catch((error) => notice(errorText(error))).finally(() => setAsked(false));
        }}
      >
        {source.state === "waiting" ? "Read it" : source.read > 0 && source.trouble === null ? "Continue" : "Try again"}
      </Button>
    </div>
  );
}

const STATE = { suggested: "To review", counted: "", skipped: "Left out" } as const;
export function SourcePageView({ id, at, onGone }: { id: string; at?: string; onGone: () => void }) {
  const { page, failed, refresh } = usePage<SourcePage>("source", id);
  const { act, busy, go } = useLog();
  const [removing, setRemoving] = useState(false);
  const spot = useRef<HTMLElement>(null);
  const loaded = page != null;
  useEffect(() => {
    // After the sheet's own move to its beginning.
    if (loaded && at !== undefined) requestAnimationFrame(() => void spot.current?.scrollIntoView?.({ block: "center" }));
  }, [loaded, at]);
  if (page === undefined) return failed === undefined ? <Loading /> : <Problem onRetry={refresh}>This source didn’t load.</Problem>;
  if (page === null) return <p className="fl-none">This source isn’t in the log any more.</p>;
  const { source, entries } = page;
  const skipped = entries.flatMap((entry) => entry.requests).filter((one) => one.state === "skipped");
  const notes = [source.repeated === 0 ? null : `${many(source.repeated, "repeat was", "repeats were")} left out: already in the log.`, source.invented === 0 ? null : `${many(source.invented, "suggestion was", "suggestions were")} dropped: the words aren’t in the text.`].filter((one) => one !== null);
  return (
    <article className="fl-page">
      <header className="fl-page-head">
        <div>
          <h2>{source.title}</h2>
          <p className="fl-facts">
            {KIND[source.kind]} on {dayWords(dayAt(source.at))} · {many(source.found, "request")} found{source.waiting > 0 ? ` · ${source.waiting} to review` : ""}
          </p>
          {notes.map((one) => (
            <p key={one}>{one}</p>
          ))}
        </div>
        <div className="fl-group-acts">
          {source.waiting > 0 ? (
            <Button look="primary" onClick={() => go({ tab: "review" })}>
              Review {source.waiting}
            </Button>
          ) : null}
        </div>
      </header>
      {source.state !== "done" || source.trouble !== null ? <Progress source={source} /> : null}
      {entries.length === 0 ? <p className="fl-none">Its text isn’t here any more.</p> : null}
      {entries.map((entry, i) => (
        <section key={i} className="fl-entry" aria-label={entry.customer || `Entry ${i + 1}`}>
          {[entry.customer, entry.person, entry.date].some(Boolean) ? (
            <p className="fl-meta">
              {entry.customer === "" ? null : <strong>{entry.customer}</strong>}
              {entry.person === "" || entry.person === entry.customer ? null : <span>{entry.person}</span>}
              {entry.date === null ? null : <span>{dayWords(entry.date)}</span>}
            </p>
          ) : null}
          <p className="fl-text">
            {marked(entry.text, entry.requests, (one, words) => (
              <mark key={one.id} ref={one.id === at ? spot : undefined} data-state={one.state} data-here={one.id === at || undefined} title={[STATE[one.state], one.theme?.title].filter(Boolean).join(": ")}>
                {words}
              </mark>
            ))}
          </p>
        </section>
      ))}
      {skipped.length === 0 ? null : (
        <section aria-label="Left out">
          <h3 className="fl-heading">Left out</h3>
          <ul>
            {skipped.map((one) => (
              <Quote key={one.id} one={one} />
            ))}
          </ul>
        </section>
      )}
      <footer className="fl-manage">
        <Button look="quiet" aria-expanded={removing} onClick={() => setRemoving(!removing)}>
          Remove source
        </Button>
      </footer>
      {removing ? (
        <div className="fl-panel">
          <p>
            Its text and {many(source.found, "request")} leave the log, and the counts go down. This can’t be undone.
          </p>
          <Button look="danger" disabled={busy} onClick={() => void act({ do: "removeSource", id: source.id }, `Removed “${source.title}”.`).then((held) => held && onGone())}>
            Remove it
          </Button>
        </div>
      ) : null}
    </article>
  );
}
type Placed = SourcePage["entries"][number]["requests"][number];
/** `text` with each request's words wrapped. Where two overlap, the first keeps them. */
function marked(text: string, requests: readonly Placed[], wrap: (one: Placed, words: string) => ReactNode): ReactNode[] {
  const out: ReactNode[] = [];
  let from = 0;
  for (const one of [...requests].sort((a, b) => a.start - b.start)) {
    if (one.start < from) continue;
    out.push(text.slice(from, one.start), wrap(one, text.slice(one.start, one.end)));
    from = one.end;
  }
  out.push(text.slice(from));
  return out;
}
