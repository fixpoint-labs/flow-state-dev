/** The report: one week at a time, a sample and one question when there is nothing yet. */
import { type FormEvent, useEffect, useMemo, useRef, useState } from "react";
import { Button, Loading, Problem, SampleNote, Welcome } from "./shared/parts";
import { useAsk, useOwnRepository, useReport, useShelf } from "./api";
import { Document } from "./document";
import { dueWeek, isMaking, type Shelf, shift, weekOf, WEEKS_BACK } from "./rules";
import { sampleReport } from "./sample";
import { weekDates, weekName } from "./words";
import "./weekly-report.css";

/** The time, moving on for a screen left open. */
function useNow(): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 20_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/** `week`: the one asked for, if any. */
export function Reports({ week: asked, onWeek }: { week: string | undefined; onWeek: (week: string) => void }) {
  const shelf = useShelf();
  const now = useNow();
  const [sample, setSample] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const current = weekOf(now);
  const weeks = useMemo(() => Array.from({ length: WEEKS_BACK + 1 }, (_, back) => shift(current, -back)), [current]);
  const chosen = asked !== undefined && weeks.includes(asked) ? asked : shift(current, -1);
  const { value } = shelf;

  if (sample) {
    return (
      <div className="wk-root">
        <SampleNote onRemove={() => setSample(false)}>A made-up project’s week. In your own report, every number opens its pull request.</SampleNote>
        <Document report={sampleReport(shift(current, -1))} />
      </div>
    );
  }
  return (
    <div className="wk-root">
      {shelf.failed === undefined ? null : <Problem onRetry={shelf.refresh}>{value === undefined ? "Your reports didn’t load." : "This may be out of date. Teammates isn’t answering."}</Problem>}
      {value === undefined ? (
        shelf.failed === undefined ? <Loading label="Loading your reports" /> : null
      ) : value.repository === null ? (
        <Welcome
          title="What did last week’s pull requests change?"
          body={<Choose label="Write last week’s report" onDone={shelf.refresh} />}
          actions={
            <Button look="quiet" onClick={() => setSample(true)}>
              Show me a sample
            </Button>
          }
        >
          One short report: what you can do now, what was broken and isn’t, and what may surprise you. Every line links to its pull requests, and none is left out without saying so.
        </Welcome>
      ) : (
        <>
          <Weeks weeks={weeks} week={chosen} current={current} onChoose={onWeek} />
          <Week key={`${value.repository} ${chosen}`} repository={value.repository} week={chosen} shelf={value} now={now} refresh={shelf.refresh} />
          {choosing ? (
            <Choose
              label="Use this repository"
              now={value.repository}
              onCancel={() => setChoosing(false)}
              onDone={() => {
                setChoosing(false);
                shelf.refresh();
              }}
            />
          ) : (
            <p className="wk-meta">
              Reads {value.repository} on GitHub. Each week’s report is made once the week is over.{" "}
              <button type="button" className="wk-link" onClick={() => setChoosing(true)}>
                Change repository
              </button>
            </p>
          )}
        </>
      )}
    </div>
  );
}

/** Which repository to read: the one the team works in, unless the user says another. */
function Choose({ label, now, onDone, onCancel }: { label: string; now?: string; onDone: () => void; onCancel?: () => void }) {
  const own = useOwnRepository();
  const [typed, setTyped] = useState<string>();
  const { ask, busy, problem } = useAsk();
  const value = typed ?? now ?? own ?? "";
  const send = (event: FormEvent) => {
    event.preventDefault();
    void ask("choose", { repository: value }).then((ok) => ok && onDone());
  };
  return (
    <form className="wk-choose" onSubmit={send}>
      <label>
        GitHub repository
        <input className="wk-field" value={value} placeholder={own === undefined ? "Looking for your project’s…" : "owner/name"} autoComplete="off" spellCheck={false} maxLength={300} onChange={(event) => setTyped(event.target.value)} />
      </label>
      <p className="wk-meta">Read with the GitHub sign-in this Teammates already has. Nothing is written to GitHub.</p>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="wk-buttons">
        <Button type="submit" look="primary" disabled={busy || value.trim() === ""}>
          {busy ? "Looking…" : label}
        </Button>
        {onCancel === undefined ? null : (
          <Button look="quiet" onClick={onCancel}>
            Cancel
          </Button>
        )}
      </div>
    </form>
  );
}

function Weeks({ weeks, week, current, onChoose }: { weeks: readonly string[]; week: string; current: string; onChoose: (week: string) => void }) {
  const at = weeks.indexOf(week);
  const go = (to: number, label: string, path: string) => (
    <button type="button" className="wk-step" aria-label={label} title={label} disabled={weeks[to] === undefined} onClick={() => onChoose(weeks[to]!)}>
      <svg viewBox="0 0 12 12" aria-hidden="true">
        <path d={path} />
      </svg>
    </button>
  );
  return (
    <nav className="wk-weeks" aria-label="Weeks">
      <h2>
        {weekName(week, current)}
        <small>{weekDates(week)}</small>
      </h2>
      {go(at + 1, "Earlier week", "M7.5 3 4.5 6l3 3")}
      {go(at - 1, "Later week", "M4.5 3l3 3-3 3")}
    </nav>
  );
}

function Week({ repository, week, shelf, now, refresh }: { repository: string; week: string; shelf: Shelf; now: number; refresh: () => void }) {
  const { value: report, failed, refresh: reread } = useReport(repository, week);
  const { ask, busy, problem } = useAsk();
  const started = useRef(false);
  const making = busy || (isMaking(shelf, now) && shelf.making!.week === week);
  const make = (which: string | null) =>
    void ask("make", { week: which }).then(() => {
      reread();
      refresh();
    });
  // Last week's report is there when the page is opened, also when the hourly run hasn't come round to it.
  const due = dueWeek(shelf, now) === week && shelf.trouble?.week !== week && !isMaking(shelf, now);
  useEffect(() => {
    if (!due || started.current) return;
    started.current = true;
    make(null);
  });

  const said = problem ?? (shelf.trouble?.week === week ? shelf.trouble.said : undefined);
  const trouble = said === undefined || making ? null : <Problem onRetry={() => make(week)}>{said}</Problem>;
  if (report === undefined) return failed === undefined ? <Loading label="Loading the report" /> : <Problem onRetry={reread}>This report didn’t load.</Problem>;
  if (report !== null) {
    return (
      <>
        {trouble}
        <Document report={report} again={{ busy: making, run: () => make(week) }} />
      </>
    );
  }
  if (making || due) {
    return (
      <div className="wk-start" role="status">
        <p>Reading the pull requests merged into {repository}, and writing up what they changed. This can take a minute.</p>
        <Loading label="Writing the report" />
      </div>
    );
  }
  if (trouble !== null) return trouble;
  return (
    <div className="wk-start">
      <p>There is no report for this week yet.</p>
      <div className="wk-buttons">
        <Button look="primary" onClick={() => make(week)}>
          Write it
        </Button>
      </div>
    </div>
  );
}
