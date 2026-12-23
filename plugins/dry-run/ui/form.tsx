/** The forms a plan is written in: the first one, another plan over it, and one that couldn't be read. */
import { type FormEvent, type ReactNode, useState } from "react";
import { DRAFT, useKept, useModel, type useStoredPlan } from "./api";
import { LONGEST, MOST } from "./rules";
import { Button, Problem } from "./shared/parts";

export type Stored = ReturnType<typeof useStoredPlan>;
interface Taking {
  readonly held: Stored;
  /** The check has begun: the form can go. */
  readonly onStarted: () => void;
  /** It wasn't taken after all: the form has to come back, with what was written. */
  readonly onRefused: () => void;
}

export function Form({ held, keep, first = "", focus = false, onStarted, onRefused, children }: Taking & { keep: boolean; first?: string; focus?: boolean; children?: ReactNode }) {
  const [text, setText] = useKept(DRAFT, first);
  // The plan this was opened over. If another window starts one meanwhile, that one isn't replaced unseen.
  const [over] = useState(held.plan.id);
  const model = useModel();
  const some = text.trim() !== "";
  const extra = text.trim().length - LONGEST.text;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (!some || model === undefined) return;
    const taken = held.start(text, model.id, keep, over);
    onStarted();
    if (!(await taken)) onRefused();
    // Another draft may have been put there meanwhile.
    else if (localStorage.getItem(DRAFT) === text) localStorage.removeItem(DRAFT);
  };
  return (
    <form className="dr-form" onSubmit={(event) => void submit(event)}>
      <label htmlFor="dr-plan">Your plan</label>
      <textarea id="dr-plan" autoFocus={focus} className="dr-field" rows={11} value={text} aria-describedby="dr-plan-hint" placeholder={"1. Nora picks the date\n2. Piet books the hall\n3. Nora sends the invitations"} onChange={(event) => setText(event.target.value)} />
      <p id="dr-plan-hint" className="dr-hint" data-over={extra > 0 || undefined}>
        {extra > 0 ? `${extra} characters too long. Try one part of it.` : `One step a line, with who does it. Add the deadline and what's already agreed, too. Up to ${MOST.steps} steps.`}
      </p>
      {held.problem === undefined ? null : <Problem>{held.problem}</Problem>}
      {model?.ready === false ? <Problem>There's no model to check it with yet. Add a key in Settings first.</Problem> : null}
      <div className="dr-acts">
        <Button type="submit" look="primary" disabled={!some || extra > 0 || model === undefined || !model.ready}>
          Check the plan
        </Button>
        {children}
      </div>
    </form>
  );
}

/** The form over a plan that is there already: for another plan, or for this one in other words. */
export function Write({ edit, onCancel, ...taking }: Taking & { edit: boolean; onCancel: () => void }) {
  return (
    <div className="dr-write">
      <h2>{edit ? "Edit the plan" : "Check another plan"}</h2>
      <Form {...taking} keep={edit} focus>
        <Button look="quiet" onClick={onCancel}>
          Cancel
        </Button>
        <span className="dr-hint">{edit ? "What you settled stays settled." : `It replaces “${taking.held.plan.title || "your plan"}”.`}</span>
      </Form>
    </div>
  );
}
/** The plan couldn't be read. */
export function Unread(taking: Taking) {
  const { held } = taking;
  const { plan } = held;
  const clear = () => {
    localStorage.removeItem(DRAFT);
    held.clear();
  };
  return (
    <div className="dr-write">
      <h2>This can't be checked yet</h2>
      <Problem>{plan.phase === "unread" ? plan.problem : "Reading the plan stopped halfway. Try it again."}</Problem>
      {/* Gaps are only here when this is an edit, and what was settled in them stays. */}
      <Form {...taking} keep={plan.gaps.length > 0} first={plan.text} focus>
        <Button look="quiet" onClick={clear}>
          Clear it
        </Button>
      </Form>
    </div>
  );
}
