/** A game's numbers: each a slider or a row of bars, and the same number as a word in a sentence you can drag. */
import { type KeyboardEvent, type PointerEvent, useEffect, useRef, useState } from "react";
import { type Dial, inBrief, same, shown, type Values, valuesOf, withUnit } from "./rules";

export interface Tuning {
  readonly dials: readonly Dial[];
  readonly values: Values;
  readonly set: (dial: Dial, values: readonly number[] | null) => void;
  /** The number being looked at, here and in the document. */
  readonly focus: string | undefined;
  readonly look: (key: string | undefined) => void;
  /** Bring a number's slider into view. */
  readonly show: (key: string) => void;
  /** The hand let go, so the keys go back to the game. */
  readonly onRest: () => void;
}

/** The slider's ends, wide enough for a value typed beyond them. */
const ends = (dial: Dial, values: readonly number[]) => ({ min: Math.min(dial.min, ...values), max: Math.max(dial.max, ...values) });
/** The nearest value the dial steps on, within its range. */
export function snap(dial: Dial, value: number): number {
  const steps = Math.round((value - dial.min) / dial.step);
  return Number(Math.max(dial.min, Math.min(dial.max, dial.min + steps * dial.step)).toFixed(6));
}
const KEYS: Readonly<Record<string, number>> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: 10, PageDown: -10 };
/** The value `key` moves `value` to, or nothing when it moves nothing. */
export function nudged(dial: Dial, value: number, key: string): number | undefined {
  if (key === "Home") return dial.min;
  if (key === "End") return dial.max;
  return Object.hasOwn(KEYS, key) ? snap(dial, value + KEYS[key]! * dial.step) : undefined;
}

export function Dials({ tuning }: { tuning: Tuning }) {
  return (
    <ul className="gd-dials">
      {tuning.dials.map((dial) => (
        <Entry key={dial.key} dial={dial} tuning={tuning} />
      ))}
    </ul>
  );
}

function Entry({ dial, tuning }: { dial: Dial; tuning: Tuning }) {
  const values = valuesOf(dial, tuning.values);
  const changed = !same(values, dial.values);
  const label = `gd-dial-${dial.key}`;
  const { min, max } = ends(dial, values);
  return (
    <li className="gd-dial" data-dial={dial.key} data-looked={tuning.focus === dial.key || undefined} data-changed={changed || undefined} onPointerEnter={() => tuning.look(dial.key)} onPointerLeave={() => tuning.look(undefined)}>
      <div className="gd-dial-top">
        <span id={label}>{dial.name}</span>
        {dial.round ? <small title="The game reads it when a round starts">next round</small> : null}
        {dial.labels.length > 0 ? dial.unit === "" ? null : <small>{dial.unit}</small> : <Typed dial={dial} value={values[0]!} label={label} onSet={(value) => tuning.set(dial, [value])} onDone={tuning.onRest} />}
      </div>
      {dial.labels.length > 0 ? (
        <Bars dial={dial} values={values} tuning={tuning} />
      ) : (
        <input
          type="range"
          aria-labelledby={label}
          aria-valuetext={withUnit(dial, values[0]!)}
          min={min}
          max={max}
          step={dial.step}
          value={values[0]}
          style={{ "--at": `${((values[0]! - min) / (max - min)) * 100}%` } as never}
          onChange={(event) => tuning.set(dial, [Number(event.target.value)])}
          onPointerUp={tuning.onRest}
        />
      )}
      {changed ? (
        <div className="gd-was">
          <span>
            was {inBrief(dial, dial.values)}, range {shown(dial, dial.min)} to {withUnit(dial, dial.max)}
          </span>
          <button type="button" className="gd-link" aria-label={`Put ${dial.name} back to ${inBrief(dial, dial.values)}`} onClick={() => tuning.set(dial, null)}>
            Reset
          </button>
        </div>
      ) : null}
    </li>
  );
}

/** The exact value, typed. It may go beyond the slider. */
function Typed({ dial, value, label, onSet, onDone }: { dial: Dial; value: number; label: string; onSet: (value: number) => void; onDone: () => void }) {
  const [draft, setDraft] = useState<string>();
  const keep = () => {
    const typed = Number((draft ?? "").replace(",", "."));
    if (draft !== undefined && draft.trim() !== "" && Number.isFinite(typed) && typed !== value) onSet(typed);
    setDraft(undefined);
  };
  return (
    <span className="gd-typed">
      <input
        inputMode="decimal"
        aria-labelledby={label}
        value={draft ?? shown(dial, value)}
        size={Math.max(3, (draft ?? shown(dial, value)).length)}
        onFocus={(event) => event.target.select()}
        onChange={(event) => setDraft(event.target.value)}
        onBlur={keep}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            keep();
            onDone();
          } else if (event.key === "Escape" && draft !== undefined) {
            event.preventDefault();
            event.stopPropagation();
            setDraft(undefined);
          } else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
            event.preventDefault();
            setDraft(undefined);
            onSet(nudged(dial, value, event.key)!);
          }
        }}
      />
      {dial.unit === "" ? null : <span>{dial.unit}</span>}
    </span>
  );
}

/** A list as bars: drag across them to draw the whole curve. */
function Bars({ dial, values, tuning }: { dial: Dial; values: readonly number[]; tuning: Tuning }) {
  const box = useRef<HTMLDivElement>(null);
  const { min, max } = ends(dial, values);
  const draw = (event: PointerEvent) => {
    const area = box.current!.getBoundingClientRect();
    const at = Math.max(0, Math.min(values.length - 1, Math.floor(((event.clientX - area.left) / area.width) * values.length)));
    const value = snap(dial, min + (1 - (event.clientY - area.top) / area.height) * (max - min));
    if (value !== values[at]) tuning.set(dial, values.map((one, index) => (index === at ? value : one)));
  };
  return (
    <>
      <div
        ref={box}
        className="gd-bars"
        onPointerDown={(event) => {
          box.current!.setPointerCapture(event.pointerId);
          draw(event);
        }}
        onPointerMove={(event) => event.buttons === 1 && draw(event)}
        onPointerUp={tuning.onRest}
      >
        {values.map((value, at) => (
          <span
            key={dial.labels[at]}
            role="slider"
            tabIndex={0}
            aria-label={`${dial.name}, ${dial.labels[at]}`}
            aria-valuemin={min}
            aria-valuemax={max}
            aria-valuenow={value}
            aria-valuetext={withUnit(dial, value)}
            title={`${dial.labels[at]}: ${withUnit(dial, value)}`}
            data-changed={value !== dial.values[at] || undefined}
            onKeyDown={(event) => {
              const next = nudged(dial, value, event.key);
              if (next === undefined) return;
              event.preventDefault();
              tuning.set(dial, values.map((one, index) => (index === at ? next : one)));
            }}
          >
            <i style={{ height: `${max === min ? 0 : ((value - min) / (max - min)) * 100}%` }} />
          </span>
        ))}
      </div>
      <div className="gd-bar-words" aria-hidden="true">
        {values.map((value, at) => (
          <span key={dial.labels[at]}>
            <b>{shown(dial, value)}</b>
            {short(dial.labels[at]!, at)}
          </span>
        ))}
      </div>
    </>
  );
}
/** "Wave 3" under a narrow bar is "3". */
const short = (label: string, at: number) => /(\d+)\s*$/.exec(label)?.[1] ?? (label.length <= 5 ? label : String(at + 1));

/** How far the hand moves for the whole range, in pixels. */
const SWEEP = 260;
/** A number inside a sentence. Drag it sideways, or use the arrow keys, and the game follows. */
export function Chip({ dial, tuning }: { dial: Dial; tuning: Tuning }) {
  const values = valuesOf(dial, tuning.values);
  const from = useRef<{ x: number; value: number; moved: boolean }>(undefined);
  const list = dial.labels.length > 0;
  const looks = { className: "gd-chip", "data-chip": dial.key, "data-looked": tuning.focus === dial.key || undefined, "data-changed": !same(values, dial.values) || undefined, onPointerEnter: () => tuning.look(dial.key), onPointerLeave: () => tuning.look(undefined) };
  if (list)
    return (
      <button type="button" {...looks} title={dial.name} aria-label={`${dial.name}: ${inBrief(dial, values)}. Show its bars`} onClick={() => tuning.show(dial.key)}>
        {inBrief(dial, values)}
      </button>
    );
  const value = values[0]!;
  return (
    <span
      {...looks}
      role="slider"
      tabIndex={0}
      title={`${dial.name}. Drag sideways to change it`}
      aria-label={dial.name}
      aria-valuemin={Math.min(dial.min, value)}
      aria-valuemax={Math.max(dial.max, value)}
      aria-valuenow={value}
      aria-valuetext={withUnit(dial, value)}
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        from.current = { x: event.clientX, value, moved: false };
      }}
      onPointerMove={(event) => {
        const start = from.current;
        if (start === undefined) return;
        const far = event.clientX - start.x;
        if (!start.moved && Math.abs(far) < 3) return;
        start.moved = true;
        const next = snap(dial, start.value + (far / SWEEP) * (dial.max - dial.min));
        if (next !== value) tuning.set(dial, [next]);
      }}
      onPointerUp={() => {
        const moved = from.current?.moved;
        from.current = undefined;
        moved ? tuning.onRest() : tuning.show(dial.key);
      }}
      onPointerCancel={() => (from.current = undefined)}
      onKeyDown={(event: KeyboardEvent) => {
        const next = nudged(dial, value, event.key);
        if (next === undefined) return event.key === "Enter" ? tuning.show(dial.key) : undefined;
        event.preventDefault();
        tuning.set(dial, [next]);
      }}
    >
      {withUnit(dial, value)}
    </span>
  );
}

/** Scroll the number `key` into view and give it the keyboard, each time `ask` changes. */
export function useShown(ask: { readonly key: string } | undefined, root: React.RefObject<HTMLElement | null>): void {
  useEffect(() => {
    if (ask === undefined) return;
    const row = root.current?.querySelector<HTMLElement>(`[data-dial="${ask.key}"]`);
    row?.scrollIntoView({ block: "nearest" });
    row?.querySelector<HTMLElement>("input[type=range], [role=slider]")?.focus({ preventScroll: true });
  }, [ask, root]);
}
