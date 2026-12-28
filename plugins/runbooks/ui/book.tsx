/** One runbook: start it, read its steps, and see how the last runs went side by side. */
import { useState } from "react";
import type { Answered, Draft } from "./api";
import { Copy } from "./copy";
import { Prose } from "./prose";
import { ANYONE, asksFor, currentOf, dayOf, LONGEST, overruled, type Run, type Runbook, tookAll, tookOf, unchecked } from "./rules";
import { Button, Problem } from "./shared/parts";
import { errorText } from "./shared/calls";
import { newId, usePageClient, useRun } from "./shared/page";
import { nudge } from "./work";
import { count, day, daysWords, long, pressWords, runbookMarkdown, standing, waited, whoOf } from "./words";

const COLUMNS = 5;

export function Book({ runbook, runs, now, onEdit, onRework, onRun, onRemoved, unsaved, starting: first = false, sample = false }: { runbook: Runbook; runs: readonly Run[]; now: number; onEdit: () => void; /** A model has gone over it, so that the team does what the team can. */ onRework: (draft: Draft) => void; onRun: (id: string) => void; onRemoved: () => void; /** This browser holds changes to it that were never saved. */ unsaved: boolean; /** Open on the form that starts a run. */ starting?: boolean; sample?: boolean }) {
  const [starting, setStarting] = useState(first);
  const open = runs.filter((run) => run.ended === null);
  const ended = runs.filter((run) => run.ended !== null);
  return (
    <>
      {runbook.about === "" ? null : <p className="rb-about">{runbook.about}</p>}
      {starting ? <Start runbook={runbook} onRun={onRun} onCancel={() => setStarting(false)} /> : null}
      {sample || starting ? null : (
        <div className="rb-actions">
          <Button look="primary" onClick={() => setStarting(true)}>
            Start a run
          </Button>
          <Button onClick={onEdit}>{unsaved ? "Go on editing" : "Edit"}</Button>
          <Copy text={() => runbookMarkdown(runbook)}>Copy as text</Copy>
        </div>
      )}
      {sample || starting || unsaved || !runbook.steps.every((step) => step.owner === null) ? null : <Rework runbook={runbook} onRework={onRework} />}
      {open.length === 0 ? null : (
        <section className="rb-section">
          <h3>Under way</h3>
          <ul className="rb-list">
            {open.map((run) => (
              <li key={run.id}>
                <button type="button" className="rb-open" onClick={() => onRun(run.id)}>
                  <strong>{run.name}</strong>
                  <small>{standing(run, now)}</small>
                  <Pressing run={run} now={now} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {ended.length === 0 ? null : <Past runbook={runbook} runs={ended} onRun={onRun} />}
      <section className="rb-section">
        <h3>{count(runbook.steps.length, "step")}</h3>
        {asksFor(runbook).length === 0 ? null : <p className="rb-aside">Asks you for: {asksFor(runbook).join(", ")}.</p>}
        <ol className="rb-steps rb-plan">
          {runbook.steps.map((step, at) => (
            <li key={step.id}>
              <span className="rb-mark" aria-hidden="true">
                {at + 1}
              </span>
              <div className="rb-step">
                <div className="rb-step-line">
                  <strong>{step.title}</strong>
                  <small>
                    {whoOf(step)}
                    {step.approval ? ", then your approval" : ""}
                    {step.days === null ? "" : ` · ${daysWords(step.days)}`}
                    {step.proof === "" ? "" : ` · Done when: ${step.proof}`}
                  </small>
                </div>
                {step.how === "" ? null : <Prose text={step.how} />}
              </div>
            </li>
          ))}
        </ol>
      </section>
      {sample ? null : <Remove runbook={runbook} busyRuns={open.length > 0} runs={ended.length} onRemoved={onRemoved} />}
    </>
  );
}

/** For a runbook that leaves every step to the user. */
function Rework({ runbook, onRework }: { runbook: Runbook; onRework: (draft: Draft) => void }) {
  const send = useRun("runbooks");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const rework = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      onRework(await send<Draft>("draft", { notes: runbookMarkdown({ ...runbook, steps: runbook.steps.map((step) => ({ ...step, owner: ANYONE })) }).slice(0, LONGEST.notes) }));
    } catch (error) {
      setProblem(`It couldn’t be reworked. ${errorText(error)}`);
      setBusy(false);
    }
  };
  return (
    <div className="rb-note">
      <span>Every step of this one is yours to do. Your team can run it instead.</span>
      <Button disabled={busy} onClick={() => void rework()}>
        {busy ? "Reworking the steps" : "Let my team run it"}
      </Button>
      {problem === undefined ? null : <Problem>{problem}</Problem>}
    </div>
  );
}

/** What a run is called and what fills its blanks. */
function Start({ runbook, onRun, onCancel }: { runbook: Runbook; onRun: (id: string) => void; onCancel: () => void }) {
  const send = useRun("runbooks");
  const client = usePageClient();
  const names = asksFor(runbook);
  const [name, setName] = useState("");
  const [values, setValues] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  // One id for this form: pressed twice, or sent again after its answer was lost, it is still one run.
  const [id] = useState(() => newId("run"));
  const fallback = names.map((one) => values[one]?.trim() ?? "").filter(Boolean).join(", ") || day(Date.now());
  const start = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const { run, refused } = await send<Answered<{ run?: Run }>>("start", { runbook: runbook.id, id, name: (name.trim() || fallback).slice(0, LONGEST.name), values, zone: Intl.DateTimeFormat().resolvedOptions().timeZone });
      if (run === undefined) setProblem(refused ?? "That didn’t start. Try again.");
      else {
        nudge(client, run.id);
        onRun(run.id);
      }
    } catch (error) {
      setProblem(`That may not have started. ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="rb-card rb-form"
      onSubmit={(event) => {
        event.preventDefault();
        void start();
      }}
    >
      {names.map((one, i) => (
        <label key={one} className="rb-label">
          <span>{one.charAt(0).toUpperCase() + one.slice(1)}</span>
          <input className="rb-field" data-first={i === 0 || undefined} autoFocus={i === 0} value={values[one] ?? ""} maxLength={LONGEST.value} onChange={(event) => setValues({ ...values, [one]: event.target.value })} />
        </label>
      ))}
      {names.length > 0 ? null : (
        <label className="rb-label">
          <span>Name of this run</span>
          <input className="rb-field" data-first autoFocus value={name} maxLength={LONGEST.name} placeholder={fallback} onChange={(event) => setName(event.target.value)} />
        </label>
      )}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="rb-actions">
        <Button type="submit" look="primary" disabled={busy || names.some((one) => (values[one] ?? "").trim() === "")}>
          {busy ? "Starting" : "Start"}
        </Button>
        <Button look="quiet" onClick={onCancel}>
          Cancel
        </Button>
        <span className="rb-aside">It runs by itself. You can close this.</span>
      </div>
    </form>
  );
}

/** The last runs side by side, the newest first: how long each step took, and what was sent back. */
function Past({ runbook, runs, onRun }: { runbook: Runbook; runs: readonly Run[]; onRun: (id: string) => void }) {
  const shown = runs.slice(0, COLUMNS);
  const done = shown.filter((run) => run.ended?.how === "done");
  const all = done.map((run) => tookAll(run, 0));
  const latest = all[0];
  // The step that holds a finished run up most, by the middle of its times.
  const slowest = runbook.steps
    .map((step) => {
      const times = done.map((run) => tookOf(run, run.entries.findIndex((one) => one.step === step.id), 0)?.all).filter((one) => one !== undefined).sort((a, b) => a - b);
      return { step, middle: times[Math.floor(times.length / 2)] ?? 0 };
    })
    .sort((a, b) => b.middle - a.middle)[0];
  return (
    <section className="rb-section">
      <h3>{runs.length === 1 ? "The last run" : `The last ${Math.min(runs.length, COLUMNS)} runs`}</h3>
      {latest === undefined ? null : (
        <p className="rb-aside">
          The latest took {[long(latest.all), waited(latest)].filter(Boolean).join(", ")}.
          {done.length > 1 && slowest !== undefined ? ` The slowest step is usually “${slowest.step.title}”.` : ""}
        </p>
      )}
      <div className="rb-scroll" tabIndex={0} role="region" aria-label="The last runs, step by step">
        <table className="rb-table">
          <thead>
            <tr>
              <th scope="col">Step</th>
              {shown.map((run) => (
                <th key={run.id} scope="col">
                  <button type="button" className="rb-link" onClick={() => onRun(run.id)}>
                    {run.name}
                  </button>
                  <small>{run.ended!.how === "done" ? day(run.ended!.at) : "stopped"}</small>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {runbook.steps.map((step, at) => (
              <tr key={step.id}>
                <th scope="row">
                  {at + 1}. {step.title}
                </th>
                {shown.map((run) => {
                  const i = run.entries.findIndex((one) => one.step === step.id);
                  const took = i === -1 || run.entries[i]!.done === null ? undefined : tookOf(run, i, 0);
                  return (
                    <td key={run.id}>
                      {took === undefined ? <span className="rb-none">{i === -1 ? "not in it" : "not done"}</span> : long(took.all)}
                      {took !== undefined && took.back > 0 ? <small>sent back{took.back > 1 ? ` ×${took.back}` : ""}</small> : null}
                      {i !== -1 && overruled(run.steps[i]!, run.entries[i]!) !== undefined ? <small>approved anyway</small> : null}
                      {i !== -1 && unchecked(run.steps[i]!, run.entries[i]!) ? <small>not checked</small> : null}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <th scope="row">Whole run</th>
              {shown.map((run) => (
                <td key={run.id}>{long(tookAll(run, 0).all)}</td>
              ))}
            </tr>
            <tr>
              <th scope="row">Waited for you</th>
              {shown.map((run) => (
                <td key={run.id}>{tookAll(run, 0).you === 0 ? <span className="rb-none">not at all</span> : long(tookAll(run, 0).you)}</td>
              ))}
            </tr>
          </tfoot>
        </table>
      </div>
    </section>
  );
}

function Remove({ runbook, busyRuns, runs, onRemoved }: { runbook: Runbook; busyRuns: boolean; runs: number; onRemoved: () => void }) {
  const send = useRun("runbooks");
  const [sure, setSure] = useState(false);
  const [problem, setProblem] = useState<string>();
  const remove = async () => {
    try {
      const { refused } = await send<Answered<object>>("remove", { id: runbook.id });
      if (refused === undefined) onRemoved();
      else setProblem(refused);
    } catch (error) {
      setProblem(errorText(error));
    }
  };
  return (
    <footer className="rb-remove">
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      {sure ? (
        <div className="rb-actions">
          <span>
            Remove “{runbook.name}”{runs > 0 ? ` and the record of ${count(runs, "run")}` : ""}? This can’t be undone.
          </span>
          <Button look="danger" autoFocus onClick={() => void remove()}>
            Remove it
          </Button>
          <Button look="quiet" onClick={() => setSure(false)}>
            Keep it
          </Button>
        </div>
      ) : (
        <Button look="quiet" disabled={busyRuns} title={busyRuns ? "Finish or stop its run first" : undefined} onClick={() => setSure(true)}>
          Remove this runbook
        </Button>
      )}
    </footer>
  );
}

/** What is late or due today in a run, or nothing. */
export function Pressing({ run, now }: { run: Run; now: number }) {
  const words = pressWords(run, dayOf(now));
  return words === undefined ? null : <small className="rb-due">{words}.</small>;
}

/** Which step a run is at, for the bar under its name. */
export const reached = (run: Run): number => (run.ended?.how === "done" ? run.steps.length : currentOf(run) === -1 ? run.entries.filter((one) => one.done !== null).length : currentOf(run));
