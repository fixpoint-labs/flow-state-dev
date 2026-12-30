/** The plan's steps as a table: who does each, and what holds it up. */
import { type FormEvent, useEffect, useRef, useState } from "react";
import type { Held } from "./api";
import { LONGEST, openGaps, type Step } from "./rules";

export function Steps({ held, busy }: { held: Held; busy: boolean }) {
  const { plan } = held;
  const open = busy ? [] : openGaps(plan);
  return (
    <table className="dr-steps">
      <thead>
        <tr>
          <th scope="col">
            <span className="wsp-hidden">Number</span>
          </th>
          <th scope="col">Step</th>
          <th scope="col">Owner</th>
        </tr>
      </thead>
      <tbody>
        {plan.steps.map((step, i) => {
          const gaps = open.filter((gap) => gap.step === step.id);
          return (
            <tr key={`${plan.id} ${step.id}`} data-kind={gaps[0]?.kind} data-change={step.change ?? undefined}>
              <td>{i + 1}</td>
              <td>
                {step.text}
                {step.change === null ? null : <span className="dr-tag">{step.change === "added" ? "Added" : "Moved"}</span>}
                {gaps.length === 0 ? null : (
                  <small>
                    {gaps[0]!.kind === "stops" ? "Waits for" : "Confirm with"} {[...new Set(gaps.map((gap) => gap.who))].join(", ")}
                  </small>
                )}
              </td>
              <td>
                <Owner step={step} busy={busy} onName={(who) => held.own(plan.id, step.id, who)} />
              </td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}

function Owner({ step, busy, onName }: { step: Step; busy: boolean; onName: (who: string) => void }) {
  const [naming, setNaming] = useState(false);
  // The keyboard goes back to the button, unless the user has moved on.
  const back = useRef(false);
  const done = (name: string | undefined, keyboard: boolean) => {
    if (name !== undefined && name.trim() !== step.who) onName(name.trim());
    back.current = keyboard;
    setNaming(false);
  };
  if (naming) return <Naming step={step} onDone={done} />;
  return (
    <button
      type="button"
      ref={(node) => {
        if (node !== null && back.current) node.focus();
        back.current = false;
      }}
      className="dr-owner"
      data-none={step.who === "" || undefined}
      disabled={busy}
      onClick={() => setNaming(true)}
      aria-label={step.who === "" ? `Name an owner for “${step.text}”` : `${step.who}, change the owner`}
    >
      {step.who || "Name an owner"}
    </button>
  );
}
function Naming({ step, onDone }: { step: Step; onDone: (name: string | undefined, keyboard: boolean) => void }) {
  const [name, setName] = useState(step.who);
  const cancel = useRef(onDone);
  cancel.current = onDone;
  // On the window, before Workstation hears it: Escape means other things there.
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      cancel.current(undefined, true);
    };
    window.addEventListener("keydown", escape, true);
    return () => window.removeEventListener("keydown", escape, true);
  }, []);
  const keep = (event: FormEvent) => {
    event.preventDefault();
    onDone(name, true);
  };
  return (
    <form onSubmit={keep}>
      <input autoFocus className="wsp-field" value={name} maxLength={LONGEST.name} aria-label={`Who does “${step.text}”?`} onChange={(event) => setName(event.target.value)} onBlur={() => onDone(name, false)} />
    </form>
  );
}
