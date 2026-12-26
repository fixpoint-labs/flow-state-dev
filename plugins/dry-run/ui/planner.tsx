/** What the page and the sheet draw: a place for a plan and an example, then the user's own plan with what it still lacks. */
import { type ReactNode, useEffect, useRef, useState } from "react";
import type { Links } from "./shared/page";
import { Announce, Button, Loading, Problem } from "./shared/parts";
import { DRAFT, type Held, useExample, useKept, useModel, useStoredPlan, WRITING } from "./api";
import { Copy } from "./copy";
import { Form, type Stored, Unread, Write } from "./form";
import { Dealt, Open } from "./gaps";
import { HandedOver, HandOver, useHandedOver } from "./hand-over";
import { asDraft, asText, dealtWith, openGaps, people, type Plan, running, unowned } from "./rules";
import { Steps } from "./steps";
import "./dry-run.css";

export function Planner({ openTeammate }: Links) {
  const held = useStoredPlan();
  const [writing, setWriting] = useKept(WRITING, "no");
  const { plan } = held;
  const busy = running(plan, Date.now());
  const write = (what: "new" | "edit") => {
    localStorage.setItem(DRAFT, what === "edit" ? asDraft(plan) : "");
    setWriting(what);
  };
  const taking = { held, onStarted: () => setWriting("no") };
  const back = () => setWriting(writing);
  return (
    <div className="dr-root">
      {held.failed === undefined ? null : <Problem onRetry={held.refresh}>{held.loaded ? "This may be out of date. Teammates isn't answering." : "Your plan didn't load."}</Problem>}
      {!held.loaded ? (
        held.failed === undefined ? (
          <Loading label="Loading your plan" />
        ) : null
      ) : plan.phase === "none" ? (
        <Start {...taking} onRefused={() => {}} />
      ) : plan.phase !== "checked" && plan.steps.length === 0 && !busy ? (
        <Unread {...taking} onRefused={() => {}} />
      ) : writing !== "no" && !busy ? (
        <Write {...taking} edit={writing === "edit"} onRefused={back} onCancel={() => setWriting("no")} />
      ) : (
        <Own held={held} busy={busy} onWrite={write} openTeammate={openTeammate} />
      )}
    </div>
  );
}

/** Before there is a plan: the form, and an example of what comes of it. */
function Start(taking: { held: Stored; onStarted: () => void; onRefused: () => void }) {
  const [hidden, setHidden] = useKept("dry-run.example", "shown");
  const shown = hidden === "shown";
  return (
    <div className="dr-start" data-example={shown || undefined}>
      <div>
        <header className="dr-intro">
          <h2>Find what your plan forgot</h2>
          <p>Paste a plan. You get the approvals, permits, hand-overs and checks it's missing, and where each one belongs.</p>
        </header>
        <Form {...taking} keep={false}>
          {shown ? null : (
            <Button look="quiet" onClick={() => setHidden("shown")}>
              Show an example
            </Button>
          )}
        </Form>
      </div>
      {shown ? <Example onHide={() => setHidden("hidden")} /> : null}
    </div>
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

/** The user's plan, from the moment it is being read. */
function Own({ held, busy, onWrite, openTeammate }: { held: Stored; busy: boolean; onWrite: (what: "new" | "edit") => void } & Links) {
  const { plan } = held;
  const model = useModel();
  const handed = useHandedOver(plan);
  const [handing, setHanding] = useState(false);
  const lost = !busy && (plan.problem !== "" || plan.phase !== "checked");
  // A check that failed leaves what an earlier one found.
  const usable = !busy && (!lost || plan.gaps.length > 0);
  const clear = usable && openGaps(plan).length === 0 && !plan.changed;
  const again = () => {
    if (model !== undefined) held.again(model.id);
  };
  return (
    <>
      <header className="dr-top">
        <div>
          <h2>{plan.title || "Your plan"}</h2>
          {plan.steps.length === 0 ? null : <p className="dr-hint">{facts(plan)}</p>}
          {plan.background.length === 0 ? null : <p className="dr-hint">Already agreed: {plan.background.join("; ")}</p>}
        </div>
        <div className="dr-acts">
          <Button look="quiet" disabled={busy} onClick={() => onWrite("edit")}>
            Edit
          </Button>
          <Button look="quiet" disabled={busy} onClick={() => onWrite("new")}>
            New plan
          </Button>
          {usable ? <Copy text={asText(plan)} label="Copy the plan" /> : null}
          {usable && !handing && handed.state !== "now" ? (
            <Button look={clear ? "primary" : undefined} onClick={() => setHanding(true)}>
              Hand to Chief of Staff
            </Button>
          ) : null}
        </div>
      </header>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {handing && usable ? (
        <HandOver
          plan={plan}
          again={handed.state !== "never"}
          onSent={() => {
            handed.keep();
            setHanding(false);
          }}
          onCancel={() => setHanding(false)}
        />
      ) : handed.state === "now" ? (
        <HandedOver openTeammate={openTeammate} />
      ) : null}
      {plan.steps.length === 0 ? (
        <>
          <Busy>Reading the plan</Busy>
          <Loading label="Reading the plan" />
        </>
      ) : (
        <Checked
          held={held}
          lost={lost}
          onAgain={plan.changed && model?.ready === true ? again : undefined}
          status={busy ? <Busy>{`Checking ${plan.steps.length} steps for what's missing`}</Busy> : lost ? <Problem onRetry={again}>{plan.problem || "The check stopped halfway."}</Problem> : undefined}
        />
      )}
    </>
  );
}
function Busy({ children }: { children: string }) {
  return (
    <div className="dr-busy" role="status">
      <i aria-hidden="true" />
      <div>
        <p>{children}</p>
        <p className="dr-hint">Usually under half a minute. It goes on when you leave this screen.</p>
      </div>
    </div>
  );
}
function facts(plan: Plan): string {
  const [who, nobody] = [people(plan).length, unowned(plan).length];
  return [plan.deadline === "" ? "" : `Deadline: ${plan.deadline}`, `${plan.steps.length} steps`, who === 0 ? "" : `${who} ${who === 1 ? "owner" : "owners"}`, nobody === 0 || who === 0 ? "" : `${nobody} without an owner`].filter((part) => part !== "").join(" · ");
}

/** What the plan lacks beside its steps. `status`: a check is on, or it failed. */
function Checked({ held, status, lost = false, onAgain }: { held: Held; status?: ReactNode; lost?: boolean; onAgain?: () => void }) {
  const { plan } = held;
  const open = openGaps(plan);
  const busy = status !== undefined && !lost;
  // Focus would fall to the top of the page when the gap in use leaves the list.
  const list = useRef<HTMLElement>(null);
  const count = useRef(open.length);
  useEffect(() => {
    if (open.length < count.current && document.activeElement === document.body) list.current?.focus({ preventScroll: true });
    count.current = open.length;
  }, [open.length]);
  // Without an answer there is nothing good to say of the plan.
  const known = !busy && (!lost || open.length > 0);
  return (
    <div className="dr-checked">
      <section ref={list} tabIndex={-1} className="dr-gaps" aria-label="What's missing">
        {status}
        {known ? <Summary plan={plan} onAgain={lost ? undefined : onAgain} /> : null}
        {busy ? null : <Open held={held} />}
      </section>
      <section className="dr-plan" aria-label="The plan">
        <Steps held={held} busy={busy} />
        {busy ? null : <Dealt held={held} />}
      </section>
      <Announce>{known ? summary(plan) : ""}</Announce>
    </div>
  );
}
function summary(plan: Plan): string {
  const open = openGaps(plan);
  const stops = open.filter((gap) => gap.kind === "stops").length;
  const confirm = open.length - stops;
  if (open.length === 0) return dealtWith(plan).length === 0 ? "Nothing is missing" : "Nothing left open";
  return [stops === 0 ? "" : `${stops} ${stops === 1 ? "thing" : "things"} would stop this plan`, confirm === 0 ? "" : `${confirm} to confirm`].filter((part) => part !== "").join(", ");
}
function Summary({ plan, onAgain }: { plan: Plan; onAgain?: () => void }) {
  const clear = openGaps(plan).length === 0;
  return (
    <div className="dr-summary" data-clear={(clear && !plan.changed) || undefined}>
      <div>
        <h3>{summary(plan)}</h3>
        {plan.changed ? <p>The plan has changed since the last check.</p> : clear ? <p>{sorted(plan)} A check can miss what only you know.</p> : null}
      </div>
      {onAgain === undefined ? null : (
        <Button look={clear ? "primary" : undefined} onClick={onAgain}>
          Check it again
        </Button>
      )}
    </div>
  );
}
/** What became of the gaps: "2 in the plan, 1 settled." */
function sorted(plan: Plan): string {
  const dealt = dealtWith(plan);
  if (dealt.length === 0) return "Every step gets what it needs from the steps before it.";
  const parts = ([["planned", "in the plan"], ["settled", "settled"], ["dismissed", "not needed"]] as const).map(([state, word]) => [dealt.filter((gap) => gap.state === state).length, word] as const);
  return `${parts.filter(([n]) => n > 0).map(([n, word]) => `${n} ${word}`).join(", ")}.`;
}
