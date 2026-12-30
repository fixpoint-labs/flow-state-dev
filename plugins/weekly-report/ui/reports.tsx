/** The report: one week at a time, a sample and one question when there is nothing yet. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Button, Loading, Problem, SampleNote, Screen, Welcome } from "@flow-state-dev/workstation/plugin-ui";
import { PluginIcon } from "./icon";
import { useAsk, useArtifacts, useNow, useOwnRepository, useReport, useShelf } from "./api";
import { Document } from "./document";
import { dueWeek, isMaking, openWeeks, type Shelf, shift, shownWeek, weekOf } from "./rules";
import { sampleReport } from "./sample";
import { weekDates, weekName } from "./words";
import "./weekly-report.css";

/** `week`: the one asked for, if any. */
export function Reports({ week: asked, onArtifact }: { week: string | undefined; onArtifact: (id: string) => void }) {
  const shelf = useShelf();
  const now = useNow();
  const [sample, setSample] = useState(false);
  const [choosing, setChoosing] = useState(false);
  const current = weekOf(now);
  const { value } = shelf;
  const chosen = value === undefined ? "" : shownWeek(asked, value, current);

  if (sample) {
    return (
      <Screen accent="slate" className="wk-root">
        <SampleNote onRemove={() => setSample(false)}>A made-up project’s week. In your own report, every number opens its pull request.</SampleNote>
        <Document report={sampleReport(shift(current, -1))} />
      </Screen>
    );
  }
  return (
    <Screen accent="slate" className="wk-root">
      {shelf.failed === undefined ? null : <Problem onRetry={shelf.refresh}>{value === undefined ? "Your reports didn’t load." : "This may be out of date. Workstation isn’t answering."}</Problem>}
      {value === undefined ? (
        shelf.failed === undefined ? <Loading label="Loading your reports" /> : null
      ) : value.repository === null ? (
        <Welcome
          icon={<PluginIcon size={64} />}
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
          <h2 className="wk-week">
            {weekName(chosen, current)}
            <small>{weekDates(chosen)}</small>
          </h2>
          <Week key={`${value.repository} ${chosen}`} repository={value.repository} week={chosen} shelf={value} now={now} refresh={shelf.refresh} onArtifact={onArtifact} />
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
    </Screen>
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
    void ask("choose", { repository: value }).then((given) => given.ok && onDone());
  };
  return (
    <form className="wk-choose" onSubmit={send}>
      <label>
        GitHub repository
        <input className="wsp-field" value={value} placeholder={own === undefined ? "Looking for your project’s…" : "owner/name"} autoComplete="off" spellCheck={false} maxLength={300} onChange={(event) => setTyped(event.target.value)} />
      </label>
      <p className="wk-meta">Read with the GitHub sign-in this Workstation already has. Nothing is written to GitHub.</p>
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

function Week({ repository, week, shelf, now, refresh, onArtifact }: { repository: string; week: string; shelf: Shelf; now: number; refresh: () => void; onArtifact: (id: string) => void }) {
  const { value: report, failed, refresh: reread } = useReport(repository, week);
  const { ask, busy, problem } = useAsk();
  const sharing = useAsk();
  const { hasArtifacts, isThere } = useArtifacts();
  const [gone, setGone] = useState<string>();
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
    const { artifact } = report;
    const saved = artifact !== null && artifact !== gone;
    // Only a press saves it. Opening adds no version, so one that was changed there stays the newest.
    const save = async () => {
      const { ok } = await sharing.ask("share", { repository, week });
      reread();
      return !ok ? "" : saved ? "Saved to Artifacts as a new version." : "Saved to Artifacts.";
    };
    const open = async () => {
      if (await isThere(artifact)) return onArtifact(artifact!), "";
      setGone(artifact!);
      return "It was deleted in Artifacts. You can save it again.";
    };
    return (
      <>
        {trouble}
        {sharing.problem === undefined ? null : <Problem onRetry={() => void save()}>{sharing.problem}</Problem>}
        <Document report={report} artifact={hasArtifacts ? { busy: sharing.busy, wait: making, ...(saved && !report.behind ? { open } : { save }) } : undefined} again={{ busy: making, run: openWeeks(weekOf(now)).includes(week) ? () => make(week) : undefined }} />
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
