/** Start from notes: paste how it went, and a model drafts the steps. */
import { useState } from "react";
import { type Draft, type Hand, useKept } from "./api";
import { LONGEST } from "./rules";
import { Button, Problem } from "./shared/parts";
import { errorText } from "./shared/calls";
import { useRun } from "./shared/page";

/** Where half-written notes are kept in this browser. */
export const NOTES = "runbooks.notes";

export function Notes({ hands, replaces, onDraft, onBlank }: { hands: readonly Hand[]; /** The name of a new runbook that isn't saved, which a draft takes the place of. */ replaces: string | undefined; onDraft: (draft: Draft) => void; onBlank: () => void }) {
  const run = useRun("runbooks");
  const [notes, setNotes] = useKept(NOTES);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const draft = async () => {
    setBusy(true);
    setProblem(undefined);
    try {
      const made = await run<Draft>("draft", { notes, team: hands.slice(0, 40).map((one) => ({ id: one.id, name: one.name.slice(0, 80), does: one.does.slice(0, 300) })) });
      if (made.steps.length === 0) setProblem("There were no steps in these notes. Say what was done, in order.");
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
        <span>How did it go last time?</span>
        <small>A checklist, an email, a chat, or a few lines from memory. Say what was forgotten too.</small>
        <textarea className="rb-field" rows={12} value={notes} autoFocus data-first disabled={busy} onChange={(event) => setNotes(event.target.value)} placeholder={"Pulled the list of changes, wrote the notes. Forgot to warn support, so they got questions they couldn’t answer. Published Tuesday…"} />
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
