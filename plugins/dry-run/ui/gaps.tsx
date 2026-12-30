/** What the plan lacks, one entry each, and what was done about the rest. */
import { useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";
import type { Held } from "./api";
import { Copy } from "./copy";
import { dealtWith, type Gap, headline, isUser, openGaps, placeOf, type Plan, request } from "./rules";

const numberOf = (plan: Plan, id: string) => plan.steps.findIndex((step) => step.id === id) + 1;

export function Open({ held }: { held: Held }) {
  const open = openGaps(held.plan);
  if (open.length === 0) return null;
  return (
    <ul className="dr-open">
      {open.map((gap) => (
        <Entry key={gap.id} held={held} gap={gap} />
      ))}
    </ul>
  );
}
function Entry({ held, gap }: { held: Held; gap: Gap }) {
  const { plan } = held;
  const [asking, setAsking] = useState(false);
  const number = numberOf(plan, gap.step);
  const fix = placeOf(plan, gap);
  return (
    <li data-kind={gap.kind}>
      <p className="dr-kind">
        {gap.kind === "stops" ? "Stops" : "Confirm before"} step {number}
        <span>{plan.steps[number - 1]!.text}</span>
      </p>
      <h4>{headline(gap)}</h4>
      <p>{gap.why}</p>
      <div className="dr-acts">
        <Button onClick={() => held.settle(gap.id, "planned")}>{fix.kind === "add" ? `Add as step ${fix.number}` : `Move step ${numberOf(plan, fix.step.id)} to ${fix.number}`}</Button>
        {isUser(gap.who) ? null : (
          <Button aria-expanded={asking} onClick={() => setAsking(!asking)}>
            Write a request
          </Button>
        )}
        <span>
          <Button look="quiet" onClick={() => held.settle(gap.id, "settled")}>
            Already settled
          </Button>
          <Button look="quiet" onClick={() => held.settle(gap.id, "dismissed")}>
            Not needed
          </Button>
        </span>
      </div>
      {asking ? <Request plan={plan} gap={gap} /> : null}
    </li>
  );
}
/** A message the user can change and send themselves. */
function Request({ plan, gap }: { plan: Plan; gap: Gap }) {
  const [text, setText] = useState(() => request(plan, gap));
  return (
    <div className="dr-request">
      <textarea autoFocus className="wsp-field" rows={9} value={text} aria-label={`Request to ${gap.who}`} onChange={(event) => setText(event.target.value)} />
      <Copy text={text} label="Copy the request" />
    </div>
  );
}

/** What the user has dealt with, each to be undone. */
export function Dealt({ held }: { held: Held }) {
  const { plan } = held;
  const dealt = dealtWith(plan);
  if (dealt.length === 0) return null;
  return (
    <section className="dr-dealt" aria-label="Dealt with">
      <h3>Dealt with</h3>
      <ul>
        {dealt.map((gap) => (
          <li key={gap.id}>
            <span>
              {headline(gap)} <b>{WORD[gap.state]}</b>
            </span>
            <Button look="quiet" onClick={() => held.settle(gap.id, "open")} aria-label={`Undo: ${headline(gap)}`}>
              Undo
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
const WORD = { open: "", planned: "In the plan", settled: "Already settled", dismissed: "Not needed" } as const;
