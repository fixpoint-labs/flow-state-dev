/** Below the game: ask for the next version, and what you noticed while playing. */
import { type FormEvent, useId, useRef, useState } from "react";
import { type Held, useDraft } from "./api";
import { aheadOf, LONGEST, madeOn, type Note, notesFor, NOTHING, underway, type Version } from "./rules";
import { newId } from "./shared/page";
import { Button } from "./shared/parts";

export function Ask({ held, version }: { held: Held; version: Version }) {
  const [draft, setDraft] = useDraft(`ask.${held.game.id}`);
  const field = useId();
  const words = useRef<HTMLTextAreaElement>(null);
  const ahead = aheadOf(version).length;
  const notes = notesFor(held.game, version).length;
  // Pressed twice, the same rules would be built twice.
  const twin = draft.trim() === "" ? underway(held.game, version, "") : undefined;
  const numbers = Object.keys(version.changes.values).length;
  const uses = [ahead > 0 ? `the ${ahead === 1 ? "rule" : `${ahead} rules`} you changed` : "", numbers > 0 ? `the ${numbers === 1 ? "number" : `${numbers} numbers`} you set` : "", notes > 0 ? "your notes" : ""].filter((one) => one !== "");
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (twin !== undefined || (draft.trim() === "" && ahead === 0)) return words.current?.focus();
    void held.build(version.id, draft).then((stored) => stored || setDraft(draft));
    setDraft("");
  };
  return (
    <form className="gd-ask" onSubmit={submit}>
      <label htmlFor={field}>What should the game do differently?</label>
      <textarea ref={words} id={field} className="gd-field-text" rows={2} required={ahead === 0} maxLength={LONGEST.ask} value={draft} placeholder="Add a second kind of enemy that throws things" onChange={(event) => setDraft(event.target.value)} />
      <div className="gd-line">
        <Button type="submit" disabled={twin !== undefined} look={ahead > 0 || draft.trim() !== "" ? "primary" : undefined}>
          Build the next version
        </Button>
        <small>
          {twin !== undefined ? `Version ${twin.number} is being built from this.` : `From version ${version.number}${uses.length === 0 ? "" : `, with ${uses.join(" and ")}`}. Takes about a minute.`}
        </small>
      </div>
    </form>
  );
}

export function Notes({ held, version, moment, onWrite, onOpen }: { held: Held; version: Version; /** How far into a round the player is, when there is one, and the numbers it is played with. */ moment: () => Pick<Note, "seconds" | "values">; onWrite: () => void; onOpen: (version: string) => void }) {
  const [draft, setDraft] = useDraft(`note.${held.game.id}`);
  const field = useId();
  const words = useRef<HTMLTextAreaElement>(null);
  const { game, edit } = held;
  const [only, setOnly] = useState(false);
  const own = game.notes.filter((note) => note.version === version.id);
  const submit = () => {
    if (draft.trim() === "") return words.current?.focus();
    void edit([{ do: "note", id: newId("n"), version: version.id, text: draft, ...moment() }]).then((stored) => stored || setDraft(draft));
    setDraft("");
  };
  const set = (note: Note) => {
    const of = game.versions.find((one) => one.id === note.version);
    if (of === undefined) return;
    void edit([{ do: "tune", version: of.id, values: { ...Object.fromEntries(of.dials.map((dial) => [dial.key, null])), ...note.values } }], Object.keys(of.changes.values).length === 0 ? undefined : { words: "Your numbers were replaced by the note’s.", edits: [{ do: "tune", version: of.id, values: { ...Object.fromEntries(of.dials.map((dial) => [dial.key, null])), ...of.changes.values } }] });
    onOpen(of.id);
  };
  return (
    <div className="gd-notes">
      <form
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <label htmlFor={field}>What did you notice?</label>
        <textarea
          ref={words}
          id={field}
          className="gd-field-text"
          required
          rows={2}
          maxLength={LONGEST.note}
          value={draft}
          placeholder="The last ten seconds feel empty"
          onFocus={onWrite}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            submit();
          }}
        />
        <div className="gd-line">
          <Button type="submit">Add note</Button>
          <small>Kept with version {version.number}{version.changes === NOTHING || Object.keys(version.changes.values).length === 0 ? "" : " and the numbers you set"}.</small>
        </div>
      </form>
      {own.length === game.notes.length && !only ? null : (
        <label className="gd-only">
          <input type="checkbox" checked={only} onChange={(event) => setOnly(event.target.checked)} /> Only version {version.number} ({own.length} of {game.notes.length})
        </label>
      )}
      <ul>
        {[...(only ? own : game.notes)].reverse().map((note) => {
          const of = game.versions.find((one) => one.id === note.version);
          if (of === undefined) return null;
          return (
            <li key={note.id}>
              <p>{note.text}</p>
              <small>{madeOn(game, note)}</small>
              <span className="gd-line">
                {of.id === version.id && Object.keys(note.values).length === 0 && Object.keys(of.changes.values).length === 0 ? null : (
                  <button type="button" className="gd-link" onClick={() => set(note)}>
                    Set it up like this
                  </button>
                )}
                <button type="button" className="gd-link" aria-label={`Delete the note: ${note.text}`} onClick={() => void edit([{ do: "unnote", id: note.id }], { words: "Note deleted.", edits: [{ do: "note", id: note.id, version: note.version, text: note.text, values: note.values, seconds: note.seconds }] })}>
                  Delete
                </button>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
