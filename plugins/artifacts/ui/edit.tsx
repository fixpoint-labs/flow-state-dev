/** Changing an artifact's source by hand. What is typed outlives the screen until it is saved or dropped. */
import { useEffect, useRef, useState } from "react";
import { useEscape } from "./bits";
import { LIMITS } from "./rules";
import { Button } from "./shared/parts";

export interface Draft {
  /** The version it started from. */
  readonly from: number;
  readonly text: string;
  readonly note: string;
}
const DRAFT = "artifacts.draft.";
export function readDraft(id: string): Draft | undefined {
  try {
    const kept = JSON.parse(localStorage.getItem(DRAFT + id) ?? "null") as Draft | null;
    return typeof kept?.text === "string" ? kept : undefined;
  } catch {
    return undefined;
  }
}
export const dropDraft = (id: string): void => localStorage.removeItem(DRAFT + id);
/** Typing may pause this long, in milliseconds, before it is written down. */
const PAUSE = 400;

export function Edit({ id, draft, content, newest, onSave, onClose }: { id: string; draft: Draft; content: string; newest: number; onSave: (text: string, note: string) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState(draft.text);
  const [note, setNote] = useState(draft.note);
  const [saving, setSaving] = useState(false);
  const [sure, setSure] = useState(false);
  const changed = text !== content;

  const keep = useRef(() => {});
  const done = useRef(false);
  useEffect(() => {
    keep.current = () => {
      if (done.current) return;
      if (changed) localStorage.setItem(DRAFT + id, JSON.stringify({ from: draft.from, text, note } satisfies Draft));
      else dropDraft(id);
    };
    const timer = setTimeout(() => keep.current(), PAUSE);
    return () => clearTimeout(timer);
  }, [id, draft.from, text, note, changed]);
  // Leaving the screen or the page doesn't wait for the pause.
  useEffect(() => {
    const now = () => keep.current();
    window.addEventListener("pagehide", now);
    return () => {
      window.removeEventListener("pagehide", now);
      now();
    };
  }, []);

  const leave = () => {
    keep.current();
    onClose();
  };
  const drop = () => {
    done.current = true;
    dropDraft(id);
    onClose();
  };
  // Nothing is lost by it: the changes wait behind "Continue editing".
  useEscape(true, () => (sure ? setSure(false) : leave()));
  return (
    <form
      className="af-edit"
      onSubmit={(event) => {
        event.preventDefault();
        setSaving(true);
        void onSave(text, note).then((saved) => {
          setSaving(false);
          if (saved) drop();
        });
      }}
    >
      {newest === draft.from ? null : (
        <div className="af-note" role="status">
          <span>
            You are editing version {draft.from}, and version {newest} is the newest. Saving puts yours on top, and version {newest} stays in the history.
          </span>
        </div>
      )}
      <textarea className="af-field" aria-label={`Source of version ${draft.from}`} value={text} spellCheck={false} autoFocus onChange={(event) => setText(event.target.value)} />
      {sure ? (
        <div className="af-note" role="group" aria-label="Discard">
          <span>Discard your changes?</span>
          <Button look="danger" onClick={drop}>
            Discard
          </Button>
          <Button autoFocus onClick={() => setSure(false)}>
            Keep editing
          </Button>
        </div>
      ) : (
        <div className="af-line">
          <input className="af-field" aria-label="What changed" placeholder="What changed (optional)" value={note} maxLength={LIMITS.note} onChange={(event) => setNote(event.target.value)} />
          <Button type="submit" look="primary" disabled={saving || !changed}>
            {saving ? "Saving" : "Save as a new version"}
          </Button>
          <Button onClick={() => (changed ? setSure(true) : drop())}>{changed ? "Discard" : "Cancel"}</Button>
        </div>
      )}
    </form>
  );
}
