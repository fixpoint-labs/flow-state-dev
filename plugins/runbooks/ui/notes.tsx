/** Start from notes: say what has to happen, and a model drafts the steps. */
import { useState } from "react";
import { type Draft, useKept } from "./api";
import { LONGEST } from "./rules";
import { Button, Problem } from "./shared/parts";
import { errorText } from "./shared/calls";
import { useRun } from "./shared/page";

/** Where half-written notes are kept in this browser. */
export const NOTES = "runbooks.notes";

export function Notes({ replaces, onDraft, onBlank }: { /** The name of a new runbook that isn't saved, which a draft takes the place of. */ replaces: string | undefined; onDraft: (draft: Draft) => void; onBlank: () => void }) {
  const run = useRun("runbooks");
  const [notes, setNotes] = useKept(NOTES);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const draft = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const made = await run<Draft>("draft", { notes });
      if (made.steps.length === 0) setProblem("There were no steps in these notes. Say what has to be done, in order.");
      else {
        setNotes("");
        onDraft(made);
      }
    } catch (error) {
      setProblem(`The steps couldn’t be drafted. Your notes are still here. ${errorText(error)}`);
    } finally {
      setBusy(false);
    }
  };
  const over = notes.length > LONGEST.notes;
  return (
    <form
      className="rb-form"
      onSubmit={(event) => {
        event.preventDefault();
        void draft();
      }}
    >
      <label className="rb-label">
        <span>What should your team do each time?</span>
        <small>Say it in your own words, or paste a checklist or how it went last time.</small>
        <textarea className="rb-field" rows={12} value={notes} autoFocus data-first disabled={busy} onChange={(event) => setNotes(event.target.value)} placeholder={"Review a pull request. Two coding agents look at it, neither of them the one that wrote it. One list of findings at the end, the worst first."} />
      </label>
      {over ? <Problem>That is {(notes.length - LONGEST.notes).toLocaleString("en")} characters too long.</Problem> : null}
      {problem === undefined ? null : <Problem>{problem}</Problem>}
      <div className="rb-actions">
        <Button type="submit" look="primary" disabled={busy || over || notes.trim() === ""}>
          {busy ? "Drafting the steps" : "Draft the steps"}
        </Button>
        <Button look="quiet" disabled={busy} onClick={onBlank}>
          Write them myself
        </Button>
        <span className="rb-aside" role="status">{busy ? "This takes a few seconds." : replaces !== undefined ? `This replaces “${replaces.trim() || "a new runbook"}”, which you haven’t saved.` : "You check and change the draft before anything is saved."}</span>
      </div>
    </form>
  );
}
