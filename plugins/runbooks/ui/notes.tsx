/** Start from notes: say what has to happen, and a model drafts the steps. */
import { Button, Problem } from "@flow-state-dev/workstation/plugin-ui";
import { useKept } from "./api";
import { useDrafting } from "./drafting";
import { writingFrom } from "./editor";
import { LONGEST } from "./rules";

/** Where half-written notes are kept in this browser. */
export const NOTES = "runbooks.notes";

export function Notes({ replaces, onReady, onBlank }: { /** The name of a new runbook that isn't saved, which a draft takes the place of. */ replaces: string | undefined; /** The draft is kept as the new runbook. */ onReady: () => void; onBlank: () => void }) {
  const [notes, setNotes] = useKept(NOTES);
  const { busy, problem, draft: ask } = useDrafting("new", onReady);
  const draft = () =>
    ask(notes, (made) => {
      // Gone back to and changed in the meantime, they are notes for another one.
      if (localStorage.getItem(NOTES) === notes) localStorage.removeItem(NOTES);
      return writingFrom(made);
    });
  const over = notes.length > LONGEST.notes;
  return (
    <form
      className="rb-form"
      onSubmit={(event) => {
        event.preventDefault();
        draft();
      }}
    >
      <label className="rb-label">
        <span>What should your team do each time?</span>
        <small>Say it in your own words, or paste a checklist or how it went last time.</small>
        <textarea className="wsp-field" rows={12} value={notes} autoFocus data-first disabled={busy} onChange={(event) => setNotes(event.target.value)} placeholder={"Review a pull request. Two coding agents look at it, neither of them the one that wrote it. One list of findings at the end, the worst first."} />
      </label>
      {over ? <Problem>That is {(notes.length - LONGEST.notes).toLocaleString("en")} characters too long.</Problem> : null}
      {problem === undefined ? null : <Problem>{problem} Your notes are still here.</Problem>}
      <div className="rb-actions">
        <Button type="submit" look="primary" disabled={busy || over || notes.trim() === ""}>
          {busy ? "Drafting the steps" : "Draft the steps"}
        </Button>
        <Button look="quiet" disabled={busy} onClick={onBlank}>
          Write them myself
        </Button>
        <span className="rb-aside" role="status">{busy ? "This can take a minute. You can go elsewhere: the draft waits for you in Runbooks." : replaces !== undefined ? `This replaces “${replaces.trim() || "a new runbook"}”, which you haven’t saved.` : "You check and change the draft before anything is saved."}</span>
      </div>
    </form>
  );
}
