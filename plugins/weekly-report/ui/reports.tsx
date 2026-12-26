/** The report: one week at a time, a sample when there is nothing yet. */
import { useEffect, useMemo, useRef, useState } from "react";
import { type Links, useStartAtTop } from "./shared/page";
import { Button, Loading, Problem, SampleNote, Welcome } from "./shared/parts";
import { type OnRecord, type Shelf, useHold, usePageReport, useRecord, useShelf, useStoredReport } from "./api";
import { Document } from "./document";
import { before, type Fact, factsOf, forDraft, type Kept, shift, stretchOf, WEEKS_BACK, weekOf, unfinished } from "./rules";
import { sampleName, sampleWeek } from "./sample";
import { counted, many, weekDates, weekName } from "./words";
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

/** The week to open on: on a Monday or Tuesday last week's report, while it is under way or was never written though the one before was. */
function firstWeek(reports: readonly Kept[], now: number): string {
  const current = weekOf(now);
  const last = shift(current, -1);
  const status = (week: string) => reports.find((one) => one.week === week)?.status ?? "none";
  const early = [1, 2].includes(new Date(now).getDay());
  return early && status(current) === "none" && (status(last) === "draft" || (status(last) === "none" && before(reports, last) !== undefined)) ? last : current;
}

/** `week`: the one asked for, if any. `inSheet`: Teammates opens a tall sheet at its end, and a page at its start. */
export function Reports({ week: asked, onWeek, openTask, inSheet = false }: Links & { week: string | undefined; onWeek: (week: string) => void; inSheet?: boolean }) {
  const shelf = useShelf();
  const record = useRecord();
  const now = useNow();
  const top = useStartAtTop();
  const [first, setFirst] = useState<string>();
  const [sample, setSample] = useState(false);
  const reports = shelf.value?.reports.filter((one) => one.status !== "none");
  const current = weekOf(now);
  // Held once known: the screen must not change weeks under the user when a report is approved.
  useEffect(() => {
    if (reports !== undefined && first === undefined) setFirst(firstWeek(reports, Date.now()));
  }, [reports, first]);
  // Weeks still open to a draft, and any that has a report. The address can ask for others.
  const weeks = useMemo(() => [...new Set([...Array.from({ length: WEEKS_BACK + 1 }, (_, back) => shift(current, -back)), ...(reports ?? []).map((one) => one.week)])].sort().reverse(), [reports, current]);
  const chosen = asked !== undefined && weeks.includes(asked) ? asked : first;
  const failed = shelf.failed ?? record.failed;

  return (
    <div className="wk-root" ref={inSheet ? top : undefined} data-sheet={inSheet || undefined}>
      {sample ? (
        <Sample inSheet={inSheet} week={shift(current, -1)} onClose={() => setSample(false)} />
      ) : (
        <>
          {failed === undefined ? null : (
            <Problem
              onRetry={() => {
                shelf.refresh();
                record.refresh();
              }}
            >
              {shelf.value === undefined ? "Your reports didn’t load." : "This may be out of date. Teammates isn’t answering."}
            </Problem>
          )}
          {shelf.value === undefined || chosen === undefined ? (
            failed === undefined ? <Loading label="Loading your reports" /> : null
          ) : (
            <>
              <Weeks weeks={weeks} week={chosen} current={current} onChoose={onWeek} />
              <Week key={chosen} week={chosen} shelf={shelf.value} record={record} now={now} openTask={openTask} inSheet={inSheet} onWeek={onWeek} fresh={reports!.length === 0} onSample={() => setSample(true)} />
            </>
          )}
        </>
      )}
    </div>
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
      {weeks.length < 6 ? null : (
        <select className="wk-field" aria-label="Go to a week" value={week} onChange={(event) => onChoose(event.target.value)}>
          {weeks.map((one) => (
            <option key={one} value={one}>
              {weekDates(one)}
            </option>
          ))}
        </select>
      )}
      {go(at + 1, "Earlier week", "M7.5 3 4.5 6l3 3")}
      {go(at - 1, "Later week", "M4.5 3l3 3-3 3")}
    </nav>
  );
}

function Week({ week, shelf, record, now, openTask, inSheet, onWeek, fresh, onSample }: { inSheet: boolean; onWeek: (week: string) => void;  week: string; shelf: Shelf; record: OnRecord; now: number; fresh: boolean; onSample: () => void } & Links) {
  const held = useStoredReport(week);
  const hold = useHold();
  const made = useRef(false);
  const { report } = held;
  const { history } = record;
  const kept = useMemo(() => shelf.reports.filter((one) => one.status !== "none"), [shelf.reports]);
  const stretch = stretchOf(kept, week, now);
  const from = report?.status === "draft" ? report.from : stretch.from;
  const { until } = stretch;
  const facts = useMemo((): readonly Fact[] => {
    if (history === undefined) return [];
    return [...shelf.held.filter((one) => one.week === null || one.week === week).map((one) => one.fact), ...factsOf(history, from, until)];
  }, [history, shelf.held, week, from, until]);
  const unread = record.unread === 0 ? null : <Problem onRetry={record.refresh}>{many(record.unread, "conversation")} couldn’t be read, so something may be missing here.</Problem>;

  if (report === undefined) return held.failed === undefined ? <Loading label="Loading the report" /> : <Problem onRetry={held.refresh}>This report didn’t load.</Problem>;
  if (report !== null) {
    return (
      <>
        {report.status === "draft" ? unread : null}
        <Document inSheet={inSheet} name={week} now={now} arrived={made.current} followed={kept.some((one) => one.week > week)} report={report} held={held} facts={facts} until={until} history={history} nameOf={record.nameOf} openTask={openTask} onForget={(fact) => void hold(week, fact, false).catch(() => undefined)} />
      </>
    );
  }
  const problem = held.problem === undefined ? null : <Problem>{held.problem}</Problem>;
  if (held.drafting) {
    return (
      <div className="wk-start" role="status">
        <p>Writing up {counted(facts) || "your promises"}.</p>
        <Loading label="Writing the draft" />
      </div>
    );
  }
  if (history === undefined) {
    if (record.failed !== undefined) return problem;
    return (
      <>
        <Loading label="Reading what your team did" />
        {record.progress === undefined || record.progress.of < 2 ? null : (
          <p className="wk-meta">
            Reading conversation {Math.min(record.progress.done + 1, record.progress.of)} of {record.progress.of}
          </p>
        )}
      </>
    );
  }
  if (kept.some((one) => one.status === "approved" && one.week > week)) return <p className="wk-meta">There is no report for this week, and a later one is already approved.</p>;
  const last = before(kept, week);
  const other = unfinished(kept, week);
  if (other !== undefined) {
    return (
      <div className="wk-start">
        <p>The report for {weekDates(other.week)} is still a draft. Approve or discard it first, so its promises are followed up.</p>
        <div className="wk-buttons">
          <Button look="primary" onClick={() => onWeek(other.week)}>
            Open that draft
          </Button>
        </div>
      </div>
    );
  }
  const start = () => {
    made.current = true;
    void held.draft({ from, until, facts: forDraft(facts) });
  };
  const found = counted(facts);
  const action = (
    <Button look={found === "" && fresh ? "quiet" : "primary"} onClick={start}>
      {found === "" && last === undefined ? "Start a blank report" : "Draft the report"}
    </Button>
  );
  if (fresh) {
    return (
      <>
        {unread}
        {problem}
        <Welcome
          title="The weekly report that remembers what you promised"
          body={<p className="wk-found">{found === "" ? (unread === null ? "Nothing is on record for this week yet." : "Nothing was found for this week.") : `Ready to draft: ${found}.`}</p>}
          actions={
            <>
              {found === "" ? null : action}
              <Button look={found === "" ? "primary" : "quiet"} onClick={onSample}>
                Show me a sample
              </Button>
              {found === "" ? action : null}
            </>
          }
        >
          Your team’s finished work, problems and open questions, drafted into a report you can edit and send. The next one starts with what became of your promises.
        </Welcome>
      </>
    );
  }
  return (
    <div className="wk-start">
      {unread}
      {problem}
      <p>{found === "" ? (unread === null ? "Nothing finished, failed or needs an answer in this time." : "Nothing was found for this week.") : `On record: ${found}.`}</p>
      {last === undefined ? null : <p className="wk-meta">It starts from what you said in the report of {weekDates(last.week)}.</p>}
      <div className="wk-buttons">{action}</div>
    </div>
  );
}

function Sample({ week, onClose, inSheet }: { inSheet: boolean; week: string; onClose: () => void }) {
  const sample = useMemo(() => sampleWeek(week), [week]);
  const held = usePageReport(() => sample.report, sample.now);
  const report = held.report!;
  const facts = useMemo(() => factsOf(sample.history, sample.report.from, sample.now), [sample]);
  return (
    <>
      <SampleNote onRemove={onClose}>A made-up Friday, with last week’s promises followed up. Try it: nothing is saved.</SampleNote>
      {report.status === "none" ? <p className="wk-meta">You discarded the sample’s draft.</p> : <Document inSheet={inSheet} name="sample" now={sample.now} report={report} held={held} facts={facts} until={sample.now} history={sample.history} nameOf={sampleName} openTask={undefined} />}
    </>
  );
}
