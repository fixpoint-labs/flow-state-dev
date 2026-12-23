/** The history: a lane per rival over the months, a mark per change, and the same changes as a list. */
import { useMemo, useState } from "react";
import { type Change, headlineOf, isNews, sameRival, type Watch } from "./rules";
import { Button } from "./shared/parts";
import { dateOf } from "./times";

const DAY = 86_400_000;
interface Lane {
  readonly rival: string;
  readonly from: number;
  readonly watched: boolean;
  readonly changes: readonly Change[];
}

/** One lane per rival, by name: a rival's pages share it. The busiest first. */
export function lanesOf(watch: Watch): Lane[] {
  const lanes: { rival: string; from: number; watched: boolean; changes: Change[] }[] = [];
  const lane = (rival: string, from: number) => {
    const found = lanes.find((one) => sameRival(one.rival, rival));
    if (found !== undefined) return (found.from = Math.min(found.from, from)), found;
    const made = { rival, from, watched: false, changes: [] };
    lanes.push(made);
    return made;
  };
  for (const page of watch.pages) lane(page.rival, page.added).watched = true;
  for (const change of watch.changes) lane(change.rival, change.since).changes.push(change);
  return lanes.sort((a, b) => b.changes.filter(isNews).length - a.changes.filter(isNews).length);
}

/** How near two marks may stand, in percent of the lane, before one covers for both: 24 pixels at the sheet's width. */
const LEAST = 5;
/** `changes` as marks, newest first; those too close to press apart share one. */
function marksOf(changes: readonly Change[], from: number, to: number): { at: number; changes: Change[] }[] {
  const found: { at: number; changes: Change[] }[] = [];
  for (const change of [...changes].sort((a, b) => b.at - a.at)) {
    const at = ((change.at - from) / (to - from)) * 100;
    const last = found.at(-1);
    if (last !== undefined && last.at - at < LEAST) last.changes.push(change);
    else found.push({ at, changes: [change] });
  }
  return found;
}

/** The first of each month between `from` and `to`; fewer when they would crowd. */
function monthsBetween(from: number, to: number): number[] {
  const months: number[] = [];
  const at = new Date(from);
  at.setDate(1);
  at.setHours(0, 0, 0, 0);
  for (at.setMonth(at.getMonth() + 1); at.getTime() < to; at.setMonth(at.getMonth() + 1)) months.push(at.getTime());
  const step = Math.ceil(months.length / 6);
  return months.filter((_, i) => (months.length - 1 - i) % step === 0);
}

const SHORT = 6;
export function History({ watch, open, onOpen }: { watch: Watch; open: string | undefined; onOpen: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const lanes = useMemo(() => lanesOf(watch).map((lane) => ({ ...lane, changes: lane.changes.filter(isNews) })).filter((lane) => lane.changes.length > 0), [watch]);
  const now = Date.now();
  const from = Math.min(now - 30 * DAY, ...lanes.map((lane) => lane.from));
  const news = watch.changes.filter(isNews);
  // A few days make no picture; the list says it all.
  const drawn = news.length > 0 && news[0]!.at - news.at(-1)!.at >= 14 * DAY;
  const listed = all ? news : news.slice(0, SHORT);
  // One change is already told in full above.
  if (news.length < 2) return null;
  return (
    <section className="rw-section" aria-labelledby="rw-history">
      <h3 id="rw-history">History</h3>
      <div className="rw-lanes" hidden={!drawn}>
        <div className="rw-months" aria-hidden="true">
          {monthsBetween(from, now).map((at) => (
            <span key={at} style={{ left: `${((at - from) / (now - from)) * 100}%` }}>
              {new Intl.DateTimeFormat(undefined, { month: "short" }).format(at)}
            </span>
          ))}
        </div>
        {lanes.map((lane) => {
          return (
            <div key={lane.rival} className="rw-lane">
              <span className="rw-lane-name">
                {lane.rival}
                {lane.watched ? null : <small>not watched now</small>}
              </span>
              <span className="rw-track">
                <i style={{ left: `${((lane.from - from) / (now - from)) * 100}%` }} />
                {marksOf(lane.changes, from, now).map(({ at, changes }) => {
                  const [newest] = changes;
                  const words = `${dateOf(newest!.at)}: ${headlineOf(newest!)}${changes.length === 1 ? "" : `, and ${changes.length - 1} more just before`}`;
                  return (
                    <button
                      key={newest!.id}
                      type="button"
                      className="rw-dot"
                      data-fresh={changes.some((change) => !change.seen) || undefined}
                      data-many={changes.length > 1 || undefined}
                      aria-pressed={changes.some((change) => change.id === open)}
                      aria-label={words}
                      title={words}
                      style={{ left: `${at}%` }}
                      onClick={() => onOpen(newest!.id)}
                    >
                      {changes.length > 1 ? changes.length : null}
                    </button>
                  );
                })}
              </span>
            </div>
          );
        })}
      </div>
      <ol className="rw-list">
        {listed.map((change) => (
          <li key={change.id}>
            <button type="button" aria-current={change.id === open || undefined} onClick={() => onOpen(change.id)}>
              <time dateTime={new Date(change.at).toISOString()}>{dateOf(change.at)}</time>
              <span>{headlineOf(change)}</span>
              {change.handover?.state === "answered" ? <small>{change.handover.name} answered</small> : null}
            </button>
          </li>
        ))}
      </ol>
      {news.length > SHORT ? (
        <Button look="quiet" aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `Show all ${news.length}`}
        </Button>
      ) : null}
    </section>
  );
}

/** What was left out of the news, each with the rule that did it. */
export function Ignored({ watch, onOpen }: { watch: Watch; onOpen: (id: string) => void }) {
  const read = watch.changes.filter((change) => !isNews(change));
  const count = read.length + watch.small.length;
  if (count === 0) return null;
  return (
    <details className="rw-ignored">
      <summary>
        {count} small {count === 1 ? "change" : "changes"} left out
      </summary>
      <ul>
        {read.map((change) => (
          <li key={change.id}>
            <span>
              <button type="button" className="rw-link" onClick={() => onOpen(change.id)}>
                {headlineOf(change)}
              </button>
            </span>
            <small>
              {dateOf(change.at)}. {change.reading?.why}
            </small>
          </li>
        ))}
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
