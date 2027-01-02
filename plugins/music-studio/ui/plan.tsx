/** The plan of a song, to read and to change. Each field is saved when the user leaves it. */
import { type ComponentProps, useEffect, useId, useRef, useState } from "react";
import { Button, errorText } from "@flow-state-dev/workstation/plugin-ui";
import type { Held } from "./api";
import { chordNames, clock, KEYS, lengthOf, MOST, type Plan, type Section, spansOf } from "./rules";

/** Text that is saved on leaving it, or on Enter in a single line. What isn't taken stays in the field, with the reason. */
function Field({ label, value, onSave, rows, hint, ...rest }: { label: string; value: string; onSave: (value: string) => Promise<void>; rows?: number; hint?: string } & Pick<ComponentProps<"input">, "placeholder" | "type" | "min" | "max" | "className">) {
  const id = useId();
  /** What the user typed, until it is saved. */
  const [typed, setTyped] = useState<string>();
  const [wrong, setWrong] = useState<string>();
  const save = () => {
    if (typed === undefined || typed === value) return setTyped(undefined);
    setWrong(undefined);
    onSave(typed).then(
      () => setTyped((now) => (now === typed ? undefined : now)),
      (error: unknown) => setWrong(errorText(error)),
    );
  };
  const same = {
    id,
    className: "wsp-field",
    value: typed ?? value,
    placeholder: rest.placeholder,
    "aria-invalid": wrong !== undefined || undefined,
    "aria-describedby": wrong === undefined ? undefined : `${id}-wrong`,
    onBlur: save,
  };
  return (
    <div className={`ms-field ${rest.className ?? ""}`}>
      <label htmlFor={id}>
        {label} {hint === undefined ? null : <span className="ms-soft">{hint}</span>}
      </label>
      {rows === undefined ? (
        <input {...same} type={rest.type ?? "text"} min={rest.min} max={rest.max} onChange={(event) => setTyped(event.target.value)} onKeyDown={(event) => event.key === "Enter" && save()} />
      ) : (
        <textarea {...same} rows={rows} onChange={(event) => setTyped(event.target.value)} />
      )}
      {wrong === undefined ? null : (
        <p id={`${id}-wrong`} role="alert" className="ms-wrong">
          {wrong}
        </p>
      )}
    </div>
  );
}

export function PlanEditor({ held, open, onOpen }: { held: Held; /** The section that is open. */ open: string | undefined; onOpen: (section: string | undefined) => void }) {
  const { one, rewrite } = held;
  const plan = one.plan!;
  const [wrong, setWrong] = useState<string>();
  const set = <K extends keyof Plan>(key: K) => (value: Plan[K]) => rewrite((now) => ({ ...now, [key]: value }));
  /** A press that changes it. What is refused is said above the sections. */
  const press = (by: (plan: Plan) => Plan) => {
    setWrong(undefined);
    void rewrite(by).catch((error: unknown) => setWrong(errorText(error)));
  };
  const sections = (by: (now: readonly Section[]) => readonly Section[]) => press((now) => ({ ...now, sections: by(now.sections) }));
  const move = (id: string, by: -1 | 1) =>
    sections((now) => {
      const from = now.findIndex((section) => section.id === id);
      const next = [...now];
      const [one] = next.splice(from, 1);
      if (one !== undefined) next.splice(Math.max(0, from + by), 0, one);
      return next;
    });
  return (
    <section className="ms-plan" aria-label="Plan">
      <header className="ms-head-line">
        <h3>Plan</h3>
        <span className="ms-soft">{clock(lengthOf(plan))} long</span>
        <Button look="quiet" disabled={one.past.length === 0} onClick={held.undo}>
          Undo last change
        </Button>
      </header>
      <div className="ms-sound-fields">
        <Field className="ms-full" label="Sound" rows={2} value={plan.style} placeholder="Warm indie folk, fingerpicked guitar, brushed drums" onSave={set("style")} />
        <Field label="Voice" rows={1} hint="Empty for an instrumental" value={plan.vocals} placeholder="Soft low female voice" onSave={set("vocals")} />
        <Field label="Avoid" rows={1} value={plan.avoid} placeholder="Synthesizers, heavy reverb" onSave={set("avoid")} />
      </div>
      <div className="ms-numbers">
        <Field label="Tempo" type="number" min={50} max={200} value={String(plan.tempo)} onSave={(value) => set("tempo")(Number(value))} />
        <label className="ms-field">
          Beats in a bar
          <select className="wsp-field" value={plan.beats} onChange={(event) => press((now) => ({ ...now, beats: Number(event.target.value) }))}>
            <option value={3}>3</option>
            <option value={4}>4</option>
          </select>
        </label>
        <label className="ms-field">
          Key
          <select className="wsp-field" value={plan.key} onChange={(event) => press((now) => ({ ...now, key: event.target.value }))}>
            {KEYS.map((key) => (
              <option key={key}>{key}</option>
            ))}
          </select>
        </label>
      </div>
      {wrong === undefined ? null : (
        <p role="alert" className="ms-wrong">
          {wrong}
        </p>
      )}
      <ol className="ms-sections" aria-label="Sections of the plan">
        {spansOf(plan).map(({ section, from, to }, at) => (
          <li key={section.id} id={`ms-${section.id}`} data-open={open === section.id || undefined}>
            <button type="button" className="ms-section-head" aria-expanded={open === section.id} onClick={() => onOpen(open === section.id ? undefined : section.id)}>
              <i className="ms-level" data-energy={section.energy} aria-hidden="true" />
              <strong>{section.name}</strong>
              <span className="ms-soft">
                {clock(from)} to {clock(to)}
              </span>
              <span className="ms-chords">{section.chords}</span>
              {section.lyrics === "" ? null : <span className="ms-soft ms-first-line">{section.lyrics.split("\n")[0]}</span>}
            </button>
            {open === section.id ? (
              <SectionFields
                section={section}
                first={at === 0}
                last={at === plan.sections.length - 1}
                only={plan.sections.length === 1}
                onSave={(change) => rewrite((now) => ({ ...now, sections: now.sections.map((each) => (each.id === section.id ? { ...each, ...change } : each)) }))}
                onMove={(by) => move(section.id, by)}
                onCopy={() => sections((now) => now.flatMap((each) => (each.id === section.id ? [each, { ...each, id: "" }] : [each])))}
                onRemove={() => {
                  onOpen(undefined);
                  sections((now) => now.filter((each) => each.id !== section.id));
                }}
              />
            ) : null}
          </li>
        ))}
      </ol>
      <div>
        <Button onClick={() => sections((now) => [...now, { id: "", name: "New section", bars: 8, chords: now.at(-1)?.chords.split(" ").slice(0, 8).join(" ") ?? "", feel: "", energy: 3, lyrics: "" }])} disabled={plan.sections.length >= MOST.sections}>
          Add a section
        </Button>
      </div>
    </section>
  );
}

const ENERGIES = ["Nearly nothing", "Calm", "Steady", "Driving", "Everything at once"];
function SectionFields({ section, first, last, only, onSave, onMove, onCopy, onRemove }: { section: Section; first: boolean; last: boolean; only: boolean; onSave: (change: Partial<Section>) => Promise<void>; onMove: (by: -1 | 1) => void; onCopy: () => void; onRemove: () => void }) {
  const [wrong, setWrong] = useState<string>();
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    root.current?.scrollIntoView({ block: "nearest" });
  }, []);
  return (
    <div ref={root} className="ms-section">
      <div className="ms-numbers">
        <Field label="Name" value={section.name} onSave={(name) => onSave({ name })} />
        <Field label="Bars" type="number" min={1} max={MOST.bars} value={String(section.bars)} onSave={(value) => onSave({ bars: Number(value), chords: chordNames(section.chords).slice(0, Math.max(1, Number(value))).join(" ") })} />
        <label className="ms-field">
          Energy
          <select
            className="wsp-field"
            value={section.energy}
            onChange={(event) => {
              setWrong(undefined);
              onSave({ energy: Number(event.target.value) }).catch((error: unknown) => setWrong(errorText(error)));
            }}
          >
            {ENERGIES.map((name, at) => (
              <option key={name} value={at + 1}>
                {name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {wrong === undefined ? null : (
        <p role="alert" className="ms-wrong">
          {wrong}
        </p>
      )}
      <Field label="Chords" hint="One for each bar. Fewer repeat." value={section.chords} placeholder="Am F C G" onSave={(chords) => onSave({ chords })} />
      <Field label="What plays" value={section.feel} placeholder="Drums drop out, piano alone" onSave={(feel) => onSave({ feel })} />
      <Field label="Lyrics" rows={Math.min(10, Math.max(3, section.lyrics.split("\n").length + 1))} value={section.lyrics} placeholder="Empty where nobody sings" onSave={(lyrics) => onSave({ lyrics })} />
      <div className="ms-actions">
        <Button look="quiet" disabled={first} onClick={() => onMove(-1)}>
          Move up
        </Button>
        <Button look="quiet" disabled={last} onClick={() => onMove(1)}>
          Move down
        </Button>
        <Button look="quiet" onClick={onCopy}>
          Duplicate
        </Button>
        <Button look="quiet" disabled={only} onClick={onRemove}>
          Remove
        </Button>
      </div>
    </div>
  );
}
