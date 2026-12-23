/** The design document: its rules in words, with the numbers in the sentences live. */
import { type FormEvent, useId, useRef, useState } from "react";
import type { Held } from "./api";
import { Chip, type Tuning } from "./dials";
import { forEditing, fromEditing, LONGEST, MOST, pieces, type Section, sectionsOf, type Version } from "./rules";
import { newId } from "./shared/page";
import { Button } from "./shared/parts";

export function Document({ held, version, tuning }: { held: Held; version: Version; tuning: Tuning }) {
  const [editing, setEditing] = useState<string>();
  const sections = sectionsOf(version);
  const write = (next: readonly Section[]) => {
    setEditing(undefined);
    void held.edit([{ do: "write", version: version.id, sections: next }]);
  };
  return (
    <div className="gd-document">
      {sections.map((section) =>
        editing === section.id ? (
          <Editor
            key={section.id}
            section={section}
            tuning={tuning}
            onSave={(next) => write(sections.map((one) => (one.id === next.id ? next : one)))}
            onCancel={() => setEditing(undefined)}
            onRemove={sections.length > 1 ? () => write(sections.filter((one) => one.id !== section.id)) : undefined}
          />
        ) : (
          <section key={section.id} data-ahead={section.ahead || undefined}>
            <div className="gd-line">
              <h4>{section.title}</h4>
              <button type="button" className="gd-link gd-edit" aria-label={`Edit ${section.title}`} onClick={() => setEditing(section.id)}>
                Edit
              </button>
            </div>
            <p>
              {pieces(section.text, version.dials).map((part, at, all) => {
                // A full stop stays on the line of the number before it.
                const stop = (piece: typeof part | undefined) => (typeof piece === "string" ? (/^[.,;:!?)%]+/.exec(piece)?.[0] ?? "") : "");
                if (typeof part === "string") return at === 0 ? part : part.slice(stop(part).length);
                return (
                  <span key={at} className="gd-together">
                    <Chip dial={part} tuning={tuning} />
                    {stop(all[at + 1])}
                  </span>
                );
              })}
            </p>
            {section.ahead ? (
              <div className="gd-ahead">
                <strong>Not in the game yet</strong>
                <button type="button" className="gd-link" onClick={() => write(sections.map((one) => (one.id === section.id ? { ...one, ahead: false } : one)))}>
                  It already does this
                </button>
              </div>
            ) : null}
          </section>
        ),
      )}
      {editing === "new" ? (
        <Editor section={{ id: newId("s"), title: "", text: "", ahead: true }} tuning={tuning} onSave={(next) => write([...sections, next])} onCancel={() => setEditing(undefined)} />
      ) : sections.length < MOST.sections ? (
        <Button look="quiet" className="gd-add" onClick={() => setEditing("new")}>
          Add a rule
        </Button>
      ) : null}
    </div>
  );
}

function Editor({ section, tuning, onSave, onCancel, onRemove }: { section: Section; tuning: Tuning; onSave: (next: Section) => void; onCancel: () => void; onRemove?: () => void }) {
  // Kept as it was when the form opened: a new part would otherwise get another id with every key.
  const [first] = useState(section);
  const [title, setTitle] = useState(first.title);
  const [text, setText] = useState(() => forEditing(first.text, tuning.dials));
  const words = useRef<HTMLTextAreaElement>(null);
  const field = useId();
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "") return words.current?.focus();
    const next = fromEditing(text.trim(), tuning.dials);
    onSave({ ...first, title: title.trim() || "New rule", text: next, ahead: first.ahead || next !== first.text });
  };
  const insert = (name: string) => {
    const at = words.current?.selectionEnd ?? text.length;
    setText(`${text.slice(0, at)}{${name}}${text.slice(at)}`);
    words.current?.focus();
  };
  return (
    <form
      className="gd-editor"
      onSubmit={submit}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        onCancel();
      }}
    >
      <label htmlFor={`${field}t`} className="gd-hidden">
        Heading
      </label>
      <input id={`${field}t`} className="gd-field-text" value={title} maxLength={LONGEST.heading} placeholder="Heading" autoFocus={first.title === ""} onChange={(event) => setTitle(event.target.value)} />
      <label htmlFor={`${field}x`} className="gd-hidden">
        Rule
      </label>
      <textarea ref={words} id={`${field}x`} className="gd-field-text" rows={6} value={text} maxLength={LONGEST.section} autoFocus={first.title !== ""} placeholder="What happens, in plain sentences" onChange={(event) => setText(event.target.value)} />
      <label className="gd-insert">
        <span>Put in a number</span>
        <select value="" onChange={(event) => insert(event.target.value)}>
          <option value="" disabled>
            Choose one
          </option>
          {tuning.dials.map((dial) => (
            <option key={dial.key}>{dial.name}</option>
          ))}
        </select>
      </label>
      <div className="gd-line">
        <Button type="submit">Keep</Button>
        <Button look="quiet" onClick={onCancel}>
          Cancel
        </Button>
        {onRemove === undefined ? null : (
          <Button look="danger" className="gd-end" onClick={onRemove}>
            Delete rule
          </Button>
        )}
      </div>
    </form>
  );
}
