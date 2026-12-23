/** The design document: its rules in words, with the numbers in the sentences live. */
import { type FormEvent, useEffect, useId, useRef, useState } from "react";
import type { Held } from "./api";
import { Chip, type Tuning } from "./dials";
import { forEditing, fromEditing, LONGEST, MOST, pieces, type Section, sectionsOf, type Version } from "./rules";
import { newId } from "./shared/page";
import { Button } from "./shared/parts";

export function Document({ held, version, tuning }: { held: Held; version: Version; tuning: Tuning }) {
  /** The rule whose form is open, as it was then. */
  const [editing, setEditing] = useState<Section>();
  const sections = sectionsOf(version);
  const write = (next: readonly Section[]) => held.edit([{ do: "write", version: version.id, sections: next }]);
  /** `next` in its place, or last when it is new. */
  const put = (next: Section) => write(sections.some((one) => one.id === next.id) ? sections.map((one) => (one.id === next.id ? next : one)) : [...sections, next]);
  // The form stays open until its words are stored.
  const close = async (stored: Promise<boolean>) => {
    if (await stored) setEditing((now) => (now === editing ? undefined : now));
  };
  const cancel = (was: Section) => {
    if (sections.some((one) => one.id === was.id)) void (was.text === "" ? write(sections.filter((one) => one.id !== was.id)) : put(was));
    setEditing(undefined);
  };
  const shown = editing === undefined || sections.some((one) => one.id === editing.id) ? sections : [...sections, editing];
  // A rule the game follows is only marked. One it never followed goes at once.
  const remove = (section: Section) => (version.sections.some((one) => one.id === section.id && !one.ahead) ? put({ ...section, gone: true, ahead: true }) : write(sections.filter((one) => one.id !== section.id)));
  return (
    <div className="gd-document">
      {shown.map((section) =>
        editing?.id === section.id ? (
          <Editor
            key={section.id}
            section={editing}
            tuning={tuning}
            onKeep={(next) => void put(next)}
            onDone={(next) => void close(put(next))}
            onCancel={() => cancel(editing)}
            onRemove={editing.text !== "" && sections.filter((one) => !one.gone).length > 1 ? () => void close(remove(section)) : undefined}
          />
        ) : (
          <section key={section.id} data-ahead={section.ahead || undefined} data-gone={section.gone || undefined}>
            <div className="gd-line">
              <h4>{section.title}</h4>
              {section.gone ? null : (
                <button type="button" className="gd-link gd-edit" aria-label={`Edit ${section.title}`} onClick={() => setEditing(section)}>
                  Edit
                </button>
              )}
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
                <strong>{section.gone ? "Deleted, but still in the game" : "Not in the game yet"}</strong>
                {section.gone ? (
                  <button type="button" className="gd-link" onClick={() => void put({ ...section, gone: false, ahead: true })}>
                    Bring it back
                  </button>
                ) : (
                  <button type="button" className="gd-link" title="The game already does this" onClick={() => void put({ ...section, ahead: false })}>
                    Mark as built
                  </button>
                )}
              </div>
            ) : null}
          </section>
        ),
      )}
      {shown.length < MOST.sections ? (
        <Button look="quiet" className="gd-add" onClick={() => setEditing({ id: newId("s"), title: "", text: "", ahead: true, gone: false })}>
          Add a rule
        </Button>
      ) : null}
    </div>
  );
}

/** How long the hand rests before the words are kept, in milliseconds. */
const REST = 700;
/** One rule being written. Its words are kept as they are typed, so nothing done elsewhere on the screen can lose them. */
function Editor({ section: first, tuning, onKeep, onDone, onCancel, onRemove }: { section: Section; tuning: Tuning; onKeep: (next: Section) => void; onDone: (next: Section) => void; onCancel: () => void; onRemove?: () => void }) {
  const [title, setTitle] = useState(first.title);
  const [text, setText] = useState(() => forEditing(first.text, tuning.dials));
  const words = useRef<HTMLTextAreaElement>(null);
  const field = useId();
  const now = (): Section => {
    const next = fromEditing(text.trim(), tuning.dials);
    return { ...first, title: title.trim() || "New rule", text: next, ahead: first.ahead || next !== first.text };
  };
  const kept = useRef(`${title}\n${text}`);
  const keep = useRef(() => {});
  keep.current = () => {
    if (text.trim() === "" || kept.current === `${title}\n${text}`) return;
    kept.current = `${title}\n${text}`;
    onKeep(now());
  };
  useEffect(() => {
    const timer = setTimeout(() => keep.current(), REST);
    return () => clearTimeout(timer);
  }, [title, text]);
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (text.trim() === "") return words.current?.focus();
    onDone(now());
  };
  const insert = (name: string) => {
    const at = words.current?.selectionEnd ?? text.length;
    setText(`${text.slice(0, at)}{${name}}${text.slice(at)}`.slice(0, LONGEST.section));
    words.current?.focus();
  };
  return (
    <form
      className="gd-editor"
      onSubmit={submit}
      // Before the press that took the focus away does its work.
      onBlur={(event) => event.currentTarget.contains(event.relatedTarget) || keep.current()}
      onKeyDown={(event) => {
        if (event.key !== "Escape") return;
        event.preventDefault();
        event.stopPropagation();
        // Words typed here go back only when Cancel is pressed.
        if (title === first.title && text === forEditing(first.text, tuning.dials)) onCancel();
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
        <span>Insert a number</span>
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
        <Button type="submit">Done</Button>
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
