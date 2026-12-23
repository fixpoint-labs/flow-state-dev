/** The log of changes, newest first: filter it, open one for its details, and take it with you. */
import { useEffect, useId, useRef, useState } from "react";
import { type Change, headlineOf, isNews, sameRival, type Watch } from "./rules";
import { focusOn, type Held, type Teammate, useCopy } from "./api";
import { KIND_NAMES, kindOf, toCsv, toMarkdown } from "./export";
import { Details } from "./details";
import type { MainPage } from "./screen";
import { Button } from "./shared/parts";
import type { Links } from "./shared/page";
import { dateOf, inLine, stampOf } from "./times";

const DAY = 86_400_000;
const PERIODS = { all: "Any time", "7": "Last 7 days", "30": "Last 30 days", "90": "Last 90 days" };
const SHORT = 10;

type Shown = { readonly held: Held; readonly writer: Teammate | undefined; readonly sample: boolean; readonly open: string | undefined; readonly onOpen: (id: string | null) => void; /** The open change stands beside the log, not in it. */ readonly beside: boolean } & Links;

function Entry({ change, open, onOpen, beside, ...rest }: { change: Change } & Shown) {
  const details = useId();
  const shown = change.id === open;
  const kind = kindOf(change);
  const status = change.handover?.state === "answered" ? "Draft ready" : !change.seen && isNews(change) ? "New" : "";
  return (
    <li className="rw-entry" data-open={shown || undefined}>
      <button type="button" {...(beside ? { "aria-current": shown || undefined } : { "aria-expanded": shown, "aria-controls": shown ? details : undefined })} onClick={() => onOpen(shown && !beside ? null : change.id)}>
        <time dateTime={new Date(change.at).toISOString()}>{dateOf(change.at)}</time>
        <span className="rw-entry-what">{headlineOf(change)}</span>
        <span className="rw-entry-kind">{kind}</span>
        <span className="rw-entry-status" data-new={status === "New" || undefined}>
          {status}
        </span>
      </button>
      {shown && !beside ? <Details id={details} change={change} {...rest} /> : null}
    </li>
  );
}

function save(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob(["\uFEFF", text], { type: "text/csv;charset=utf-8" }));
  const link = Object.assign(document.createElement("a"), { href: url, download: name });
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function Changes({ held, writer, sample, openTeammate, page }: { held: Held; writer: Teammate | undefined; sample: boolean; page: MainPage | undefined } & Pick<Links, "openTeammate">) {
  const { watch, act } = held;
  const news = watch.changes.filter(isNews);
  const newest = news.find((one) => !one.seen) ?? news[0];
  // The first one open is the newest nobody has seen. It stays open when another comes in; `null` is closed by hand.
  const [chosen, setOpen] = useState<string | null | undefined>(newest?.id);
  useEffect(() => {
    if (chosen === undefined && newest !== undefined) setOpen(newest.id);
  }, [chosen, newest]);
  // On a page the address says which one is open; without one it is that same newest.
  const named = watch.changes.find((one) => one.id === page?.item);
  const open = named?.id ?? chosen;
  const pane = useRef<HTMLElement>(null);
  // Seen once it was open for a moment, not by being listed.
  const opened = watch.changes.find((one) => one.id === open);
  const unseen = opened !== undefined && !opened.seen && opened.reading !== null ? opened.id : undefined;
  useEffect(() => {
    if (unseen === undefined) return;
    const timer = setTimeout(() => {
      // On a narrow page the log can stand in front of it.
      if (pane.current === null || getComputedStyle(pane.current).display !== "none") void act({ do: "seen", id: unseen });
    }, 1_500);
    return () => clearTimeout(timer);
  }, [unseen, act, named]);

  const [rival, setRival] = useState("");
  const [kind, setKind] = useState("");
  const [period, setPeriod] = useState<keyof typeof PERIODS>("all");
  const [all, setAll] = useState(false);
  const [copied, copy] = useCopy();
  const rivals = news.filter((one, i) => news.findIndex((other) => sameRival(other.rival, one.rival)) === i).map((one) => one.rival).sort();
  const from = period === "all" ? 0 : Date.now() - Number(period) * DAY;
  const found = news.filter((one) => one.at >= from && (rival === "" || sameRival(one.rival, rival)) && (kind === "" || one.reading?.kind === kind));
  const listed = all ? found : found.slice(0, Math.max(SHORT, found.findIndex((one) => one.id === open) + 1));
  const shown: Shown = { held, writer, sample, openTeammate, open: open ?? undefined, onOpen: page === undefined ? setOpen : (id) => (page.open(id ?? undefined), focusOn(".rw-back")), beside: page !== undefined };
  const log = (
    <section className="rw-section" aria-labelledby="rw-changes">
      <header className="rw-section-head">
        <h3 id="rw-changes" tabIndex={-1}>
          Changes
        </h3>
        {found.length === 0 ? null : (
          <>
            <span role="status">{copied}</span>
            <Button onClick={() => void copy(toMarkdown(found))}>Copy as Markdown</Button>
            <Button onClick={() => save("competitor-changes.csv", toCsv(found))}>Export CSV</Button>
          </>
        )}
      </header>
      {news.length < 2 ? null : (
        <div className="rw-filters">
          <select className="rw-field" aria-label="Competitor" value={rival} onChange={(event) => setRival(event.target.value)}>
            <option value="">All competitors</option>
            {rivals.map((one) => (
              <option key={one}>{one}</option>
            ))}
          </select>
          <select className="rw-field" aria-label="Type" value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="">All types</option>
            {Object.entries(KIND_NAMES).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
          <select className="rw-field" aria-label="Found" value={period} onChange={(event) => setPeriod(event.target.value as keyof typeof PERIODS)}>
            {Object.entries(PERIODS).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        </div>
      )}
      {found.length > 0 ? (
        <ol className="rw-log">
          {listed.map((change) => (
            <Entry key={change.id} change={change} {...shown} />
          ))}
        </ol>
      ) : (
        <p className="rw-quiet">{news.length > 0 ? "No changes match these filters." : page === undefined ? "No changes yet. What each page says now is listed below." : "No changes yet. The pages are read every morning."}</p>
      )}
      {listed.length < found.length || (all && found.length > SHORT) ? (
        <Button look="quiet" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${found.length}`}
        </Button>
      ) : null}
      <Minor watch={watch} shown={shown} />
    </section>
  );
  if (page === undefined || opened === undefined) return log;
  return (
    <div className="rw-split" data-item={named === undefined ? undefined : "yes"}>
      {log}
      <article className="rw-pane" ref={pane} aria-labelledby="rw-headline">
        <button type="button" className="rw-link rw-back" onClick={() => (page.open(), focusOn(".rw-entry[data-open] > button"))}>
          Back to all changes
        </button>
        <header>
          <h2 id="rw-headline">{headlineOf(opened)}</h2>
          <p>
            {opened.rival}
            {kindOf(opened) === "" ? "" : `, ${kindOf(opened).toLowerCase()}`}. Found {inLine(stampOf(opened.at))}.
          </p>
        </header>
        <Details key={opened.id} id="rw-open" change={opened} held={held} writer={writer} sample={sample} openTeammate={openTeammate} />
      </article>
    </div>
  );
}

/** What was left out of the log, each with the reason. */
function Minor({ watch, shown }: { watch: Watch; shown: Shown }) {
  const read = watch.changes.filter((change) => !isNews(change));
  const count = read.length + watch.small.length;
  if (count === 0) return null;
  return (
    <details className="rw-minor">
      <summary>
        {count} minor {count === 1 ? "change" : "changes"} left out
      </summary>
      {read.length === 0 ? null : (
        <ol className="rw-log">
          {read.map((change) => (
            <Entry key={change.id} change={change} {...shown} />
          ))}
        </ol>
      )}
      <ul>
        {watch.small.map((one, i) => (
          <li key={i}>
            <span>{one.before === "" ? one.after : one.after === "" ? one.before : `${one.before} → ${one.after}`}</span>
            <small>
              {one.rival}, {dateOf(one.at)}. {one.why}.
            </small>
          </li>
        ))}
      </ul>
    </details>
  );
}
