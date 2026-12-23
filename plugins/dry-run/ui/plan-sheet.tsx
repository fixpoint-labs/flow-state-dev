/** Dry Run (`teammates.sheets`): a place for a plan and an example, then the user's own plan with what it still lacks. */
import { type FormEvent, type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { type Links, useStartAtTop } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { DRAFT, type Held, useExample, useKept, useModel, useStoredPlan, WRITING } from "./api";
import { Gaps } from "./gaps";
import { HandOver } from "./hand-over";
import { asText, LONGEST, MOST, openGaps, people, type Plan, running, stepsAsText, unowned } from "./rules";
import { Copy } from "./copy";
import { Steps } from "./steps";
import "./dry-run.css";

type Stored = ReturnType<typeof useStoredPlan>;

export default function PlanSheet({ openTeammate }: Links) {
  const held = useStoredPlan();
  const toTop = useStartAtTop();
  // Tab goes on from here, not from the button that opened it.
  const top = useCallback(
    (node: HTMLDivElement | null) => {
      toTop(node);
      node?.focus({ preventScroll: true });
    },
    [toTop],
  );
  const [writing, setWriting] = useKept(WRITING, "no");
  const { plan } = held;
  const busy = running(plan, Date.now());
  const write = (what: "new" | "edit") => {
    localStorage.setItem(DRAFT, what === "edit" ? stepsAsText(plan.steps) : "");
    setWriting(what);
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
      ) : plan.phase !== "checked" && plan.steps.length === 0 && !busy ? (
        <Unread held={held} />
      ) : writing !== "no" && !busy ? (
        <Write held={held} edit={writing === "edit"} onDone={() => setWriting("no")} />
      ) : (
        <Own held={held} busy={busy} onWrite={write} openTeammate={openTeammate} />
      )}
    </div>
  );
}

/** Before there is a plan: the form, and an example of what comes of it. */
function Start({ held, onStarted }: { held: Stored; onStarted: () => void }) {
  const [hidden, setHidden] = useKept("dry-run.example", "shown");
  const shown = hidden === "shown";
  return (
    <>
      <header className="dr-intro">
        <h2>Find what your plan forgot</h2>
        <p>Paste a plan. You get the approvals, permits, hand-overs and checks it's missing, and where each one belongs.</p>
      </header>
      <Form held={held} keep={false} onStarted={onStarted}>
        {shown ? null : (
          <Button look="quiet" onClick={() => setHidden("shown")}>
            Show an example
          </Button>
        )}
      </Form>
      {shown ? <Example onHide={() => setHidden("hidden")} /> : null}
    </>
  );
}
function Example({ onHide }: { onHide: () => void }) {
  const held = useExample();
  return (
    <section className="dr-example" aria-label="Example">
      <header>
        <span className="dr-tag">Example</span>
        <h3>{held.plan.title}</h3>
        <Button look="quiet" onClick={onHide}>
          Hide
        </Button>
      </header>
      <Checked held={held} />
    </section>
  );
}

/** The form over a plan that is there already: for another plan, or for this one in other words. */
function Write({ held, edit, onDone }: { held: Stored; edit: boolean; onDone: () => void }) {
  return (
    <>
      <header className="dr-top">
        <h2>{edit ? "Edit the plan" : "Check another plan"}</h2>
      </header>
      <Form held={held} keep={edit} focus onStarted={onDone}>
        <Button look="quiet" onClick={onDone}>
          Cancel
        </Button>
        <span className="dr-hint">{edit ? "What you settled stays settled." : `It replaces “${held.plan.title || "your plan"}”.`}</span>
      </Form>
    </>
  );
}
/** The plan couldn't be read. */
function Unread({ held }: { held: Stored }) {
  const { plan } = held;
  return (
    <>
      <header className="dr-top">
        <h2>This plan needs a change</h2>
      </header>
      <Problem>{plan.phase === "unread" ? plan.problem : "Reading the plan stopped halfway. Try it again."}</Problem>
      <Form held={held} keep={false} first={plan.text} onStarted={() => {}} focus>
        <Button look="quiet" onClick={held.clear}>
          Clear it
        </Button>
      </Form>
    </>
  );
}
function Form({ held, keep, first = "", onStarted, focus = false, children }: { held: Stored; keep: boolean; first?: string; focus?: boolean; onStarted: () => void; children?: ReactNode }) {
  const [text, setText] = useKept(DRAFT, first);
  const model = useModel();
  const some = text.trim() !== "";
  const over = text.trim().length - LONGEST.text;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!some || model === undefined) return;
    const taken = held.start(text, model.id, keep);
    onStarted();
    // Another draft may have been put there meanwhile.
    if ((await taken) && localStorage.getItem(DRAFT) === text) localStorage.removeItem(DRAFT);
  };
  return (
    <form className="dr-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="dr-plan">Your plan</label>
      <textarea id="dr-plan" autoFocus={focus} className="dr-field" rows={9} value={text} aria-describedby="dr-plan-hint" placeholder={"1. Nora picks the date\n2. Piet books the hall\n3. Nora sends the invitations"} onChange={(event) => setText(event.target.value)} />
      <p id="dr-plan-hint" className="dr-hint" data-over={over > 0 || undefined}>
        {over > 0 ? `${over} characters too long. Try one part of it.` : `One step a line, with who does it. Add what's already agreed, too. Up to ${MOST.steps} steps.`}
      </p>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {model?.ready === false ? <Problem>There's no model to check it with yet. Add a key in Settings first.</Problem> : null}
      <div className="dr-acts">
        <Button type="submit" look="primary" disabled={!some || over > 0 || model === undefined || !model.ready}>
          Check the plan
        </Button>
        {children}
      </div>
    </form>
  );
}

/** The user's plan, from the moment it is being read. */
function Own({ held, busy, onWrite, openTeammate }: { held: Stored; busy: boolean; onWrite: (what: "new" | "edit") => void } & Links) {
  const { plan } = held;
  const model = useModel();
  const lost = plan.problem !== "" || (plan.phase !== "checked" && !busy);
  const again = () => {
    if (model !== undefined) held.again(model.id);
  };
  return (
    <>
      <header className="dr-top">
        <div>
          <h2>{plan.title || "Your plan"}</h2>
          {plan.steps.length === 0 ? null : <p className="dr-hint">{facts(plan)}</p>}
        </div>
        <div className="dr-acts">
          <Button look="quiet" disabled={busy} onClick={() => onWrite("edit")}>
            Edit
          </Button>
          <Button look="quiet" disabled={busy} onClick={() => onWrite("new")}>
            New plan
          </Button>
        </div>
      </header>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {busy ? (
        <p className="dr-busy" role="status">
          <i aria-hidden="true" />
          {plan.phase === "reading" ? "Reading the plan" : `Checking ${plan.steps.length} steps for what's missing`}
        </p>
      ) : lost ? (
        <Problem onRetry={again}>{plan.problem || "The check stopped halfway."}</Problem>
      ) : null}
      {plan.steps.length === 0 ? <Loading label="Reading the plan" /> : <Checked held={held} busy={busy} lost={lost} />}
      {busy || lost ? null : (
        <footer className="dr-foot">
          {plan.changed ? (
            <Button look={openGaps(plan).length === 0 ? "primary" : undefined} disabled={model?.ready !== true} onClick={again}>
              Check it again
            </Button>
          ) : null}
          <Copy text={asText(plan)} label="Copy the plan" />
          <HandOver plan={plan} primary={openGaps(plan).length === 0 && !plan.changed} openTeammate={openTeammate} />
        </footer>
      )}
    </>
  );
}
function facts(plan: Plan): string {
  const [who, nobody] = [people(plan).length, unowned(plan).length];
  return [`${plan.steps.length} steps`, who === 0 ? "" : `${who} ${who === 1 ? "owner" : "owners"}`, nobody === 0 || who === 0 ? "" : `${nobody} without an owner`].filter((part) => part !== "").join(", ");
}

/** What the plan lacks, then its steps. */
function Checked({ held, busy = false, lost = false }: { held: Held; busy?: boolean; lost?: boolean }) {
  const { plan } = held;
  const open = openGaps(plan);
  // Focus would fall to the top of the page when the gap in use leaves the list.
  const list = useRef<HTMLElement>(null);
  const count = useRef(open.length);
  useEffect(() => {
    if (open.length < count.current && document.activeElement === document.body) list.current?.focus({ preventScroll: true });
    count.current = open.length;
  }, [open.length]);
  return (
    <>
      {busy || lost ? null : (
        <section ref={list} tabIndex={-1} className="dr-gaps" aria-label="What's missing">
          <Summary plan={plan} />
          <Gaps held={held} />
        </section>
      )}
      <Steps held={held} busy={busy} />
      <Announce>{busy || lost ? "" : summary(plan)}</Announce>
    </>
  );
}
function summary(plan: Plan): string {
  const open = openGaps(plan);
  const stops = open.filter((gap) => gap.kind === "stops").length;
  const confirm = open.length - stops;
  if (open.length === 0) return plan.gaps.some((gap) => gap.state !== "dismissed") ? "Everything is sorted out" : "Nothing is missing";
  return [stops === 0 ? "" : `${stops} ${stops === 1 ? "thing" : "things"} would stop this plan`, confirm === 0 ? "" : `${confirm} to confirm`].filter((part) => part !== "").join(", ");
}
function Summary({ plan }: { plan: Plan }) {
  const clear = openGaps(plan).length === 0;
  return (
    <div className="dr-summary" data-clear={clear || undefined}>
      <h3>{summary(plan)}</h3>
      {clear ? <p>{plan.changed ? "The plan has changed since the last check, so check it once more." : "Every step gets what it needs from the steps before it. A check can miss what only you know."}</p> : null}
    </div>
  );
}
