/** Writing a runbook. Nothing is stored until Save; until then it is kept in this browser. */
import { useEffect, useRef, useState } from "react";
import { type Answered, type Draft, type Hand } from "./api";
import { ANYONE, blanks, checked, learned, LONGEST, MOST, type Run, type Runbook, type Step } from "./rules";
import { Announce, Button, Problem } from "./shared/parts";
import { daysWords, whoOf } from "./words";
import { errorText } from "./shared/calls";
import { newId, useRun } from "./shared/page";

/** A runbook being written. `seen` is the version it was opened at, 0 for a new one; `from` holds the notes' words for each drafted step. */
export interface Writing {
  readonly id: string;
  readonly name: string;
  readonly about: string;
  readonly needs: readonly string[];
  readonly steps: readonly Step[];
  readonly seen: number;
  readonly from?: Readonly<Record<string, string>>;
  /** A model has gone over it, and the user hasn't kept that yet. */
  readonly reworked?: boolean;
}
const keyOf = (which: string) => `runbooks.writing.${which}`;
/** Which kept writing `writing` is: one for a new runbook, and one for each that is being changed. */
const which = (writing: Writing) => (writing.seen === 0 ? "new" : writing.id);
const emptyStep = (): Step => ({ id: newId("step"), title: "", how: "", owner: ANYONE, ownerName: "", proof: "", approval: false, days: null });

export const blankWriting = (): Writing => ({ id: newId("book"), name: "", about: "", needs: [], steps: [emptyStep()], seen: 0 });
export const writingOf = ({ id, name, about, needs, steps, version }: Runbook): Writing => ({ id, name, about, needs, steps, seen: version });
const stepFrom = (step: Draft["steps"][number]): Step => ({ ...emptyStep(), title: step.title, how: step.how, proof: step.proof, owner: step.owner });
export function writingFrom(draft: Draft): Writing {
  const steps = draft.steps.map((step) => ({ step: stepFrom(step), from: step.from }));
  return { id: newId("book"), name: draft.name, about: draft.about, needs: draft.needs, steps: steps.map((one) => one.step), seen: 0, from: Object.fromEntries(steps.map((one) => [one.step.id, one.from])) };
}
/** `runbook` as `draft` would have it. A step that keeps its words keeps its past. */
export const reworked = ({ id, name, about, version, steps }: Runbook, draft: Draft): Writing => ({
  id,
  name,
  about: about || draft.about,
  needs: draft.needs,
  steps: draft.steps.map((step) => {
    const before = steps.find((one) => one.title === step.title);
    return { ...stepFrom(step), ...(before === undefined ? {} : { id: before.id, days: before.days }) };
  }),
  seen: version,
  reworked: true,
});
/** What was being written when this browser last left the editor: `new`, or a runbook's id. */
export function keptWriting(of: string): Writing | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(keyOf(of)) ?? "null") as Writing | null;
    return kept !== null && Array.isArray(kept.steps) ? { ...kept, needs: kept.needs ?? [] } : undefined; // An older version kept none.
  } catch {
    return undefined;
  }
}
export const keepWriting = (writing: Writing) => localStorage.setItem(keyOf(which(writing)), JSON.stringify(writing));
export const dropWriting = (of: string) => localStorage.removeItem(keyOf(of));

export function Editor({ first, hands, runs, onSaved, onCancel }: { first: Writing; hands: readonly Hand[]; runs: readonly Run[]; onSaved: (runbook: Runbook) => void; onCancel: () => void }) {
  const run = useRun("runbooks");
  const [writing, setWriting] = useState(first);
  const [open, setOpen] = useState<string | null>(first.steps.length === 1 ? first.steps[0]!.id : null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [said, setSaid] = useState("");
  /** The step that kept it from being saved. */
  const [wrong, setWrong] = useState<string>();
  const [leaving, setLeaving] = useState<boolean>();
  const form = useRef<HTMLFormElement>(null);
  const focus = useRef<string>(undefined);
  const touched = useRef(false);

  const change = (next: Partial<Writing>) => {
    touched.current = true;
    setProblem(undefined);
    setWriting((now) => ({ ...now, ...next }));
  };
  useEffect(() => {
    if (touched.current) keepWriting(writing);
  }, [writing]);
  // After a step is added, moved or removed, the keyboard goes where the user is working.
  useEffect(() => {
    if (focus.current === undefined) return;
    form.current?.querySelector<HTMLElement>(focus.current)?.focus();
    focus.current = undefined;
  });

  const { steps } = writing;
  const setStep = (id: string, next: Partial<Step>) => change({ steps: steps.map((step) => (step.id === id ? { ...step, ...next } : step)) });
  const add = (after: number) => {
    const step = emptyStep();
    change({ steps: [...steps.slice(0, after), step, ...steps.slice(after)] });
    setOpen(step.id);
    focus.current = `[data-step="${step.id}"] input`;
  };
  const move = (from: number, by: number) => {
    const to = from + by;
    const next = [...steps];
    const [step] = next.splice(from, 1);
    next.splice(to, 0, step!);
    change({ steps: next });
    setSaid(`Step ${from + 1} is now step ${to + 1}.`);
    // At the end of the list the button that was pressed is off, so the other one takes the keyboard.
    const off = by < 0 ? to === 0 : to === steps.length - 1;
    focus.current = `[data-step="${step!.id}"] [data-move="${(by < 0) !== off ? "up" : "down"}"]`;
  };
  const remove = (at: number) => {
    change({ steps: steps.filter((_, i) => i !== at) });
    setSaid(`Step ${at + 1} removed.`);
    const near = steps[at + 1] ?? steps[at - 1];
    if (near !== undefined) focus.current = `[data-step="${near.id}"] .rb-step-open`;
  };
  const save = async () => {
    setProblem(undefined);
    const { id, name, about, needs } = writing;
    try {
      checked({ id, name, about, needs, steps });
    } catch (error) {
      setProblem(errorText(error));
      const bad = steps.find((step) => step.title.trim() === "");
      if (name.trim() === "") focus.current = '[data-field="name"]';
      else if (bad !== undefined) {
        setOpen(bad.id);
        setWrong(bad.id);
        focus.current = `[data-step="${bad.id}"] [data-field="title"]`;
      }
      return;
    }
    setBusy(true);
    try {
      const { runbook, refused } = await run<Answered<{ runbook?: Runbook }>>("save", { runbook: { id, name, about, needs, steps }, seen: writing.seen });
      if (refused !== undefined || runbook === undefined) setProblem(refused ?? "That wasn’t saved. Try again.");
      else {
        dropWriting(which(writing));
        onSaved(runbook);
      }
    } catch (error) {
      setProblem(`That may not have been saved. What you wrote is still here. ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };

  const { needs } = writing;
  const names = blanks(steps).filter((name) => !needs.some((need) => need.toLowerCase() === name.toLowerCase()));
  const drafted = writing.from !== undefined;
  const unsourced = drafted ? steps.filter((step) => writing.from![step.id] === "").length : 0;
  return (
    <form
      ref={form}
      className="rb-form"
      onSubmit={(event) => {
        event.preventDefault();
        void save();
      }}
    >
      {writing.reworked ? <p className="rb-note"><span>Reworked so that your team runs it. Look it over: nothing is saved yet.</span></p> : null}
      {drafted ? (
        <p className="rb-note">
          <span>
            Drafted from your notes. Nothing is saved yet.{unsourced > 0 ? ` ${unsourced === 1 ? "One step isn’t" : `${unsourced} steps aren’t`} in your notes, marked below.` : " Every step has its words from the notes beside it."}
          </span>
        </p>
      ) : null}
      <label className="rb-label">
        <span>Name</span>
        <input className="rb-field" value={writing.name} autoFocus={writing.name === ""} data-first={writing.name === "" || undefined} data-field="name" placeholder="Month end, New client, Product release" onChange={(event) => change({ name: event.target.value })} />
      </label>
      <label className="rb-label">
        <span>When is it for?</span>
        <input className="rb-field" value={writing.about} placeholder="Optional, one line" onChange={(event) => change({ about: event.target.value })} />
      </label>
      <Needs first={writing.needs} onChange={(needs) => change({ needs })} />

      <div className="rb-heading">
        <h3>Steps</h3>
        <small>They run by themselves, in this order. It stops only where you have to do or approve something.</small>
      </div>
      <ol className="rb-edit">
        {steps.map((step, at) => (
          <EditStep
            key={step.id}
            step={step}
            at={at}
            last={at === steps.length - 1}
            only={steps.length === 1}
            open={open === step.id}
            wrong={wrong === step.id}
            full={steps.length >= MOST.steps}
            onAddBelow={() => add(at + 1)}
            hands={hands}
            from={writing.from?.[step.id]}
            lessons={learned(runs, step.id).lines}
            onOpen={() => setOpen(open === step.id ? null : step.id)}
            onChange={(next) => setStep(step.id, next)}
            onMove={(by) => move(at, by)}
            onRemove={() => remove(at)}
          />
        ))}
      </ol>
      <div>
        <Button disabled={steps.length >= MOST.steps} onClick={() => add(steps.length)}>
          Add a step
        </Button>
      </div>
      {names.length === 0 ? null : (
        <p className="rb-aside">
          A run asks for these too, because the steps use them: {names.map((name, i) => [i > 0 ? ", " : "", <code key={name}>{`{${name}}`}</code>])}.
        </p>
      )}
      <div className="rb-actions rb-bar">
        {problem === undefined ? null : <Problem>{problem}</Problem>}
        <Button type="submit" look="primary" disabled={busy}>
          {busy ? "Saving" : writing.seen === 0 ? "Save the runbook" : "Save changes"}
        </Button>
        {leaving ? (
          <>
            <Button
              look="danger"
              autoFocus
              onClick={() => {
                dropWriting(which(writing));
                onCancel();
              }}
            >
              Discard what you wrote
            </Button>
            <Button look="quiet" onClick={() => setLeaving(false)}>
              Keep it
            </Button>
          </>
        ) : (
          <Button look="quiet" autoFocus={leaving === false} disabled={busy} onClick={() => (touched.current || keptWriting(which(writing)) !== undefined ? setLeaving(true) : onCancel())}>
            Discard
          </Button>
        )}
        {writing.seen > 0 ? <span className="rb-aside">Runs under way keep the steps they started with.</span> : null}
      </div>
      <Announce>{said}</Announce>
    </form>
  );
}

/** What the user is asked for at the start of each run. */
function Needs({ first, onChange }: { first: readonly string[]; onChange: (needs: readonly string[]) => void }) {
  const [text, setText] = useState(() => first.join(", "));
  return (
    <label className="rb-label">
      <span>What does it need from you to start?</span>
      <small>Each run asks for these, and every step is told. Put a comma between two.</small>
      <input
        className="rb-field"
        value={text}
        maxLength={MOST.needs * LONGEST.need}
        placeholder="Pull request number"
        onChange={(event) => {
          setText(event.target.value);
          onChange(event.target.value.split(",").map((need) => need.trim()).filter(Boolean));
        }}
      />
    </label>
  );
}

function EditStep(props: { step: Step; at: number; last: boolean; only: boolean; open: boolean; wrong: boolean; full: boolean; onAddBelow: () => void; hands: readonly Hand[]; from: string | undefined; lessons: readonly { from: string; text: string }[]; onOpen: () => void; onChange: (next: Partial<Step>) => void; onMove: (by: number) => void; onRemove: () => void }) {
  const { step, at, open, hands, from, lessons, onChange } = props;
  const gone = step.owner !== null && step.owner !== ANYONE && hands.length > 0 && !hands.some((one) => one.id === step.owner);
  const number = at + 1;
  return (
    <li data-step={step.id} data-open={open || undefined}>
      <div className="rb-edit-top">
        <button type="button" className="rb-step-open" aria-expanded={open} onClick={props.onOpen}>
          <b>{number}</b>
          <span>
            <strong>{step.title.trim() === "" ? "New step" : step.title}</strong>
            <small>
              {whoOf(step)}
              {step.approval ? ", then your approval" : ""}
              {step.days == null ? "" : `, ${daysWords(step.days)}`}
              {from === "" ? <em> Not in your notes</em> : null}
              {gone ? <em> No longer on your team</em> : null}
            </small>
          </span>
        </button>
        <Button look="quiet" data-move="up" aria-label={`Move step ${number} up`} disabled={at === 0} onClick={() => props.onMove(-1)}>
          ↑
        </Button>
        <Button look="quiet" data-move="down" aria-label={`Move step ${number} down`} disabled={props.last} onClick={() => props.onMove(1)}>
          ↓
        </Button>
      </div>
      {from ? <p className="rb-from">From your notes: “{from}”</p> : null}
      {lessons.map(({ from: run, text }, i) => (
        <div key={i} className="rb-lesson">
          From {run}: {text}
        </div>
      ))}
      {open ? (
        <div className="rb-edit-body">
          <label className="rb-label">
            <span>What has to be done?</span>
            <input className="rb-field" value={step.title} data-field="title" aria-invalid={props.wrong && step.title.trim() === ""} placeholder="Start with a verb" onChange={(event) => onChange({ title: event.target.value })} />
          </label>
          <label className="rb-label">
            <span>Who does it?</span>
            <select
              className="rb-field"
              value={step.owner ?? ""}
              onChange={(event) => {
                const to = event.target.value;
                onChange({ owner: to === "" ? null : to, ownerName: hands.find((one) => one.id === to)?.name ?? "", approval: to !== "" && step.approval });
              }}
            >
              <option value={ANYONE}>Whoever on my team fits</option>
              <option value="">You</option>
              {gone ? <option value={step.owner!}>{step.ownerName} (no longer on your team)</option> : null}
              {hands.map((one) => (
                <option key={one.id} value={one.id}>
                  {one.name}
                </option>
              ))}
            </select>
            {step.owner === ANYONE ? <small>Chosen when the step starts, by what came before. You see who, and why.</small> : step.owner === null ? <small>The run stops here until you have done it.</small> : null}
          </label>
          <label className="rb-label">
            <span>What shows that it’s done?</span>
            <small>{step.owner === null ? "Optional. A reminder for yourself." : "Optional. The result is checked against this, or against the step itself, and goes back when something is missing."}</small>
            <input className="rb-field" data-field="proof" value={step.proof} placeholder="Every change, each with its link" onChange={(event) => onChange({ proof: event.target.value })} />
          </label>
          <label className="rb-label">
            <span>Details</span>
            <textarea className="rb-field" rows={3} value={step.how} placeholder="Optional. Where to look, what to avoid, who may not do it." onChange={(event) => onChange({ how: event.target.value })} />
          </label>
          <label className="rb-label">
            <span>Due how many days after the start?</span>
            <small>Optional. 0 is the day the run starts. You can change the date in each run.</small>
            <input className="rb-field rb-short" type="number" inputMode="numeric" min={0} max={MOST.days} value={step.days ?? ""} onChange={(event) => onChange({ days: event.target.value === "" ? null : Number(event.target.value) })} />
          </label>
          {step.owner === null ? null : (
            <label className="rb-check">
              <input type="checkbox" checked={step.approval} onChange={(event) => onChange({ approval: event.target.checked })} />
              <span>
                Stop for my approval
                <small>{step.approval ? "The run stops after this step until you approve the result." : "The run goes on by itself when the result holds up."}</small>
              </span>
            </label>
          )}
          <div className="rb-actions">
            <Button disabled={props.full} onClick={props.onAddBelow}>
              Add a step below
            </Button>
            <Button look="danger" disabled={props.only} onClick={props.onRemove}>
              Remove this step
            </Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}
