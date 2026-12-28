/** Changing an artifact's source by hand. What is typed outlives the screen until it is saved or dropped. */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useEscape } from "./bits";
import { LIMITS } from "./rules";
import { newId } from "./shared/page";
import { Button } from "./shared/parts";

export interface Draft {
  /** The version it started from. */
  readonly from: number;
  readonly text: string;
  readonly note: string;
  /** Where it is kept, once it is. Each editor keeps its own, so two windows never write over each other. */
  readonly key?: string;
}
const DRAFT = "artifacts.draft.";
/** The changes to `id` left unsaved last. */
export function readDraft(id: string): Draft | undefined {
  const kept = Object.keys(localStorage).flatMap((key) => {
    if (!key.startsWith(`${DRAFT}${id}.`)) return [];
    try {
      const one = JSON.parse(localStorage.getItem(key)!) as Draft & { at: number };
      return typeof one.text === "string" ? [{ ...one, key }] : [];
    } catch {
      return [];
    }
  });
  return kept.sort((a, b) => b.at - a.at)[0];
}
export const dropDraft = ({ key }: Draft): void => {
  if (key !== undefined) localStorage.removeItem(key);
};
/** Typing may pause this long, in milliseconds, before it is written down. */
const PAUSE = 400;

export function Edit({ id, draft, content, newest, preview, onSave, onClose }: { id: string; draft: Draft; content: string; newest: number; preview: (text: string) => ReactNode; onSave: (text: string, note: string) => Promise<boolean>; onClose: () => void }) {
  const [text, setText] = useState(draft.text);
  const [note, setNote] = useState(draft.note);
  const [saving, setSaving] = useState(false);
  const [sure, setSure] = useState(false);
  const [looking, setLooking] = useState(false);
  const changed = text !== content;

  const [key] = useState(() => `${DRAFT}${id}.${newId("draft")}`);
  const keep = useRef(() => {});
  const done = useRef(false);
  useEffect(() => {
    keep.current = () => {
      if (done.current) return;
      if (changed) localStorage.setItem(key, JSON.stringify({ from: draft.from, text, note, at: Date.now() }));
      else localStorage.removeItem(key);
      // Taken over: it goes on under this editor's own key.
      dropDraft(draft);
    };
    const timer = setTimeout(() => keep.current(), PAUSE);
    return () => clearTimeout(timer);
  }, [key, draft, text, note, changed]);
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
    localStorage.removeItem(key);
    dropDraft(draft);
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
      <div className="af-choice" role="group" aria-label="Show">
        <button type="button" aria-pressed={!looking} onClick={() => setLooking(false)}>
          Write
        </button>
        <button type="button" aria-pressed={looking} onClick={() => setLooking(true)}>
          Preview
        </button>
      </div>
      {looking ? preview(text) : null}
      <textarea className="af-field" hidden={looking} aria-label={`Source of version ${draft.from}`} value={text} readOnly={saving} spellCheck={false} autoFocus onChange={(event) => setText(event.target.value)} />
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
          <input className="af-field" aria-label="What changed" placeholder="What changed (optional)" value={note} readOnly={saving} maxLength={LIMITS.note} onChange={(event) => setNote(event.target.value)} />
          <Button type="submit" look="primary" disabled={saving || !changed}>
            {saving ? "Saving" : "Save as a new version"}
          </Button>
          <Button disabled={saving} onClick={() => (changed ? setSure(true) : drop())}>{changed ? "Discard" : "Cancel"}</Button>
        </div>
      )}
    </form>
  );
}
