/** Dry Run (`teammates.sheets`): a sample already stopped at its worst step and a place for a plan, then the user's own on stage. */
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { useStartAtTop } from "./shared/page";
import { Button, Loading, Problem } from "./shared/parts";
import { DRAFT, type Held, useKept, useModel, useSamplePlan, useStoredPlan, WRITING } from "./api";
import { asText, called, type Fall, falls, fixed, isCovered, known, type Known, LONGEST, MOST, type Plan, reason, roleOf, running, sceneOf, type Step, unanswered, whoFor } from "./rules";
import { useShow } from "./show";
import { Stage } from "./stage";
import "./dry-run.css";

type Stored = ReturnType<typeof useStoredPlan>;

export default function StageSheet() {
  const held = useStoredPlan();
  const toTop = useStartAtTop();
  const watch = useRef<MutationObserver>(null);
  // Tab goes on from here, not from the button that opened it.
  const top = useCallback(
    (node: HTMLDivElement | null) => {
      toTop(node);
      node?.focus({ preventScroll: true });
      watch.current?.disconnect();
      if (node !== null) watch.current = keepFocus(node);
    },
    [toTop],
  );
  const [writing, setWriting] = useKept(WRITING, "no");
  const { plan } = held;
  const again = (text?: string) => {
    if (text !== undefined) localStorage.setItem(DRAFT, text);
    setWriting("yes");
  };
  return (
    <div className="dr-root" ref={top} tabIndex={-1}>
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn't answering." : "Your plan didn't load."}</Problem>}
      {!held.loaded ? (
        held.failed === undefined ? (
          <Loading label="Loading your plan" />
        ) : null
      ) : plan.phase === "none" ? (
        <Start held={held} onStarted={() => setWriting("no")} />
      ) : plan.phase !== "acting" && !running(plan, Date.now()) ? (
        <Unread held={held} />
      ) : writing === "yes" && !running(plan, Date.now()) ? (
        <Write held={held} onStarted={() => setWriting("no")} onBack={() => setWriting("no")} />
      ) : (
        <Own held={held} onWrite={again} />
      )}
    </div>
  );
}

/** When the control in use goes away (a pressed “That's covered”), the keyboard goes on from the field or the step on stage, not from the top of the page. */
function keepFocus(root: HTMLElement): MutationObserver {
  let last: Element | null = null;
  root.addEventListener("focusin", (event) => {
    last = event.target as Element;
  });
  const watch = new MutationObserver(() => {
    if (last === null || last.isConnected || document.activeElement !== document.body) return;
    (root.querySelector<HTMLElement>(".dr-planks [tabindex='0'], textarea") ?? root).focus({ preventScroll: true });
  });
  watch.observe(root, { childList: true, subtree: true });
  return watch;
}

/** Before there is a plan: the sample, stopped at step 7, and the form that starts a real one. */
function Start({ held, onStarted }: { held: Stored; onStarted: () => void }) {
  const [hidden, setHidden] = useKept("dry-run.sample", "shown");
  const [written, setWritten] = useState(() => (localStorage.getItem(DRAFT) ?? "").trim() !== "");
  const shown = hidden === "shown";
  return (
    <>
      <header className="dr-intro">
        <h2>See where your plan falls apart, before you do it</h2>
        <p>
          Each role acts out its steps, knowing only what the plan tells it.{" "}
          {shown ? (
            <button type="button" className="dr-link" onClick={() => document.getElementById("dr-plan")?.focus()}>
              Try your own plan
            </button>
          ) : null}
        </p>
      </header>
      {shown ? <Sample primary={!written} onHide={() => setHidden("hidden")} /> : null}
      <Form held={held} onStarted={onStarted} onWritten={setWritten}>
        {shown ? null : (
          <Button look="quiet" onClick={() => setHidden("shown")}>
            Show me the sample
          </Button>
        )}
      </Form>
    </>
  );
}
function Sample({ primary, onHide }: { primary: boolean; onHide: () => void }) {
  return (
    <>
      <p className="dr-sample">
        <span>
          <strong>Sample.</strong> A made-up price launch.
        </span>
        <Button look="quiet" onClick={onHide} aria-label="Hide sample">
          Hide
        </Button>
      </p>
      <Acted held={useSamplePlan()} primary={primary ? "play" : "none"} />
    </>
  );
}

/** The form over a plan that is already on stage. */
function Write({ held, onStarted, onBack }: { held: Stored; onStarted: () => void; onBack: () => void }) {
  return (
    <>
      <header className="dr-top">
        <h2>Act out another plan</h2>
        <Button look="quiet" onClick={onBack}>
          Back to “{held.plan.title || "your plan"}”
        </Button>
      </header>
      <Form held={held} onStarted={onStarted}>
        <span className="dr-hint">It takes the place of the one on stage.</span>
      </Form>
    </>
  );
}
function Form({ held, onStarted, onWritten, focus = false, children }: { held: Stored; focus?: boolean; onStarted: () => void; onWritten?: (written: boolean) => void; children?: React.ReactNode }) {
  const [text, setText] = useKept(DRAFT, "");
  const model = useModel();
  const some = text.trim() !== "";
  useEffect(() => onWritten?.(some), [some, onWritten]);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!some || model === undefined) return;
    const taken = held.start(text, model.id);
    onStarted();
    // Another draft may have been put there meanwhile.
    if ((await taken) && localStorage.getItem(DRAFT) === text) localStorage.removeItem(DRAFT);
  };
  const over = text.trim().length - LONGEST.text;
  return (
    <form className="dr-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="dr-plan">What's your plan?</label>
      <textarea id="dr-plan" autoFocus={focus} className="dr-field" rows={6} value={text} aria-describedby="dr-plan-hint" placeholder={"1. Nora picks the date and tells Piet\n2. Piet books the hall\n3. Nora sends the invitations"} onChange={(event) => setText(event.target.value)} />
      <p id="dr-plan-hint" className="dr-hint" data-over={over > 0 || undefined}>
        {over > 0 ? `${over} characters too long. Try one part of it.` : `One step a line, and who does it. Up to ${MOST.steps} steps.`}
      </p>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {model?.ready === false ? <Problem>The model your teammates use isn't set up yet. Add its key in Settings first.</Problem> : null}
      <div className="dr-acts">
        <Button type="submit" look="primary" disabled={!some || over > 0 || model === undefined || model.ready === false}>
          Act it out
        </Button>
        {children}
      </div>
    </form>
  );
}

/** The plan couldn't be read. */
function Unread({ held }: { held: Stored }) {
  const { plan } = held;
  // The form opens with the draft, so the plan goes there unless something newer is in it.
  useState(() => {
    if ((localStorage.getItem(DRAFT) ?? "").trim() === "") localStorage.setItem(DRAFT, plan.text);
  });
  return (
    <>
      <header className="dr-top">
        <h2>This plan needs a change</h2>
      </header>
      <Problem>{plan.phase === "unread" ? plan.problem : "Reading the plan stopped halfway. Try it again."}</Problem>
      <Form held={held} onStarted={() => {}} focus>
        <Button look="quiet" onClick={held.clear}>
          Clear it
        </Button>
      </Form>
    </>
  );
}

/** The user's plan, from the moment it is being read: one stage throughout, so the curtain opens on step 1. */
function Own({ held, onWrite }: { held: Stored; onWrite: (text?: string) => void }) {
  const model = useModel();
  return (
    <>
      <header className="dr-top">
        <h2>{held.plan.title || "Your plan"}</h2>
        <Button look="quiet" disabled={running(held.plan, Date.now())} onClick={() => onWrite()}>
          New plan
        </Button>
      </header>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {model === undefined || model.id === held.plan.model ? null : <p className="dr-hint">Acted out on {held.plan.model}, not on the model your teammates use.</p>}
      <Acted held={held} primary="fix" onEdit={onWrite} />
    </>
  );
}

/** A plan on stage, why it stops, and the plan put right. */
function Acted({ held, primary, onEdit }: { held: Held; primary: "play" | "fix" | "none"; onEdit?: (text: string) => void }) {
  const { plan } = held;
  const control = useShow(plan);
  const { show, go } = control;
  const now = Date.now();
  const busy = running(plan, now);
  const stops = falls(plan);
  const here = stops.find((fall) => fall.index === show.at);
  const missing = unanswered(plan, now);
  const step = plan.steps[show.at];
  return (
    <div className="dr-acted">
      <Stage plan={plan} control={control} reading={plan.phase === "reading"} primary={primary === "play"} />
      {here !== undefined && show.found ? <Stopped held={held} fall={here} primary={primary === "fix"} ready={show.told && !busy && missing.length === 0} /> : null}
      {step !== undefined && isCovered(plan, step.id) ? (
        <div className="dr-note">
          <span>Missing, but you said it's not a problem: {sceneOf(plan, step.id)!.stop!.what}.</span>
          <Button onClick={() => held.cover(step.id, false)}>Undo</Button>
        </div>
      ) : null}
      {missing.length === 0 ? null : (
        <Problem onRetry={held.again}>{`${missing.length === 1 ? "Step" : "Steps"} ${missing.map((one) => plan.steps.indexOf(one) + 1).join(", ")} got no answer.`}</Problem>
      )}
      {!show.told ? null : busy ? (
        <p className="dr-hint" role="status">
          The rest is still being played.
        </p>
      ) : missing.length > 0 ? null : stops.length > 0 ? (
        <Fixes held={held} primary={primary === "fix"} at={show.found && here !== undefined ? show.at : null} go={go} onEdit={onEdit} />
      ) : (
        <Clear plan={plan} onEdit={onEdit} />
      )}
    </div>
  );
}

/** Why it stops, what puts it right, and what the two of them knew. `ready`: every step has its answer, so the fix is known. */
function Stopped({ held, fall, primary, ready }: { held: Held; fall: Fall; primary: boolean; ready: boolean }) {
  const { plan } = held;
  const actor = roleOf(plan, fall.step.who);
  const other = roleOf(plan, fall.stop.role);
  const number = fall.index + 1;
  const pages = [actor, other].map((role) => ({ role, lines: known(plan, role.id, fall.index) }));
  const { steps, changes } = fixed(plan);
  const change = changes.find((one) => one.forSteps.includes(fall.step.id));
  const put = steps.find((one) => one.id === change?.step);
  return (
    <section className="dr-stopped" aria-label={`Why it stops at step ${number}`}>
      <div>
        <h3>
          Step {number} falls apart. {reason(plan, fall)}
        </h3>
        <p>
          Missing: {fall.stop.what}.
        </p>
        {ready && put !== undefined ? (
          <p className="dr-put">
            <strong>The fix:</strong> {change!.kind === "added" ? `a new step ${steps.indexOf(put) + 1}. ${put.text}.` : `do “${put.text}” as step ${steps.indexOf(put) + 1}.`}
          </p>
        ) : null}
        <div className="dr-acts">
          {ready ? (
            <Button look={primary ? "primary" : undefined} onClick={held.rerun}>
              Act out the fixed plan
            </Button>
          ) : null}
          <Button onClick={() => held.cover(fall.step.id, true)}>Not a problem</Button>
        </div>
      </div>
      {pages.every((page) => page.lines.length === 0) ? (
        <p className="dr-hint">Nobody has been told anything by then.</p>
      ) : (
        pages.map(({ role, lines }) => <Page key={role.id} title={`What ${called(role)} knew by then`} lines={lines} />)
      )}
    </section>
  );
}
function Page({ title, lines }: { title: string; lines: readonly Known[] }) {
  return (
    <div className="dr-page" data-blank={lines.length === 0 || undefined}>
      <h4>{title}</h4>
      {lines.length === 0 ? (
        <p>Nothing. No earlier step tells {title.includes(" you ") ? "you" : "them"} anything.</p>
      ) : (
        <ul>
          {lines.map((line, i) => (
            <li key={i}>
              <b>{line.number ?? "✓"}</b> {line.text}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** The plan with its fixes in, and the button that plays it again. */
function Fixes({ held, primary, at, go, onEdit }: { held: Held; primary: boolean; at: number | null; go: (at: number) => void; onEdit?: (text: string) => void }) {
  const { plan } = held;
  const { steps, changes } = fixed(plan);
  const stops = falls(plan);
  const others = stops.filter((fall) => fall.index !== at);
  // As numbered in the list below, not as they were.
  const numberOf = (id: string) => steps.findIndex((step) => step.id === id) + 1;
  return (
    <section className="dr-fixed" aria-label="The fixed plan">
      {others.length === 0 ? null : (
        <p className="dr-others">
          {stops.length === others.length ? "It stops at" : "It also stops at"}
          {others.map((fall) => (
            <Button key={fall.step.id} onClick={() => go(fall.index)}>
              Step {fall.index + 1}
            </Button>
          ))}
        </p>
      )}
      <header>
        <h3>The fixed plan</h3>
        <span className="dr-hint">{changes.length === 1 ? "One change." : `${changes.length} changes.`} Not acted out yet.</span>
      </header>
      <Steps plan={plan} steps={steps} note={(step) => changes.find((change) => change.step === step.id && change.forSteps.length > 0)} numberOf={numberOf} />
      <div className="dr-acts">
        {at !== null ? null : (
          <Button look={primary ? "primary" : undefined} onClick={held.rerun}>
            Act out the fixed plan
          </Button>
        )}
        <Copy text={asText(plan, steps)} />
        {onEdit === undefined ? null : (
          <Button look="quiet" onClick={() => onEdit(asText(plan, steps))}>
            Edit it first
          </Button>
        )}
      </div>
    </section>
  );
}
type Change = ReturnType<typeof fixed>["changes"][number];
function Steps({ plan, steps, note, numberOf }: { plan: Plan; steps: readonly Step[]; note?: (step: Step) => Change | undefined; numberOf?: (id: string) => number }) {
  return (
    <ol className="dr-steps">
      {steps.map((step) => {
        const change = note?.(step);
        const who = whoFor(plan, step);
        return (
          <li key={step.id} data-change={change?.kind ?? step.change ?? undefined}>
            <span>
              {who === null ? null : <strong>{who}: </strong>}
              {step.text}
              {change === undefined ? null : <small>So that {change.forSteps.length > 1 ? "steps" : "step"} {change.forSteps.map((id) => numberOf!(id)).join(" and ")} can go ahead</small>}
            </span>
            {change !== undefined || step.change !== null ? <em>{(change?.kind ?? step.change) === "added" ? "Added" : "Moved"}</em> : null}
          </li>
        );
      })}
    </ol>
  );
}

/** Nothing stops it. */
function Clear({ plan, onEdit }: { plan: Plan; onEdit?: (text: string) => void }) {
  const freed = plan.steps.find((step) => step.id === plan.before);
  const who = freed && called(roleOf(plan, freed.who));
  return (
    <section className="dr-fixed" aria-label="The plan">
      <div className="dr-clear">
        <h3>{who === undefined ? "" : `${who.charAt(0).toUpperCase()}${who.slice(1)} can go ahead now. `}It runs to the end.</h3>
        <p>{plan.facts.length > 0 ? "That leaves out what you said isn't a problem. " : ""}Nobody was left waiting for something the plan forgot. Real life can still surprise you.</p>
      </div>
      <Steps plan={plan} steps={plan.steps} />
      <div className="dr-acts">
        <Copy text={asText(plan)} />
        {onEdit === undefined ? null : (
          <Button look="quiet" onClick={() => onEdit(asText(plan))}>
            Change the plan
          </Button>
        )}
      </div>
    </section>
  );
}

/** Copies the plan. Where the browser has no clipboard to give, it shows the text, selected. */
function Copy({ text }: { text: string }) {
  const [state, setState] = useState<"ready" | "copied" | "by hand">("ready");
  const field = useRef<HTMLTextAreaElement>(null);
  useEffect(() => setState("ready"), [text]);
  useEffect(() => {
    if (state === "by hand") field.current?.select();
  }, [state]);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("by hand");
    }
  };
  return (
    <>
      <Button onClick={() => void copy()}>{state === "copied" ? "Copied" : "Copy the plan"}</Button>
      {state === "by hand" ? <textarea ref={field} className="dr-field" readOnly rows={5} value={text} aria-label="The plan, to copy by hand" /> : null}
    </>
  );
}
