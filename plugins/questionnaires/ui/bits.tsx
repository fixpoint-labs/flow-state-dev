/** Small parts the screens share. */
import { type ReactNode, type RefObject, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { CHOICES, type Choice, type Wording } from "./rules";
import { Button, Problem } from "./shared/parts";
import { errorText } from "./shared/page";

export const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`;
/** A stored day or moment as people write it. */
export const dayText = (day: string | number): string => (typeof day === "number" ? new Date(day) : new Date(`${day}T12:00:00`)).toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });

/** One thing at a time: what is being done, and what went wrong with it. */
export function useDoing() {
  const [doing, setDoing] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const run = useCallback(async (what: string, work: () => Promise<unknown>): Promise<boolean> => {
    setDoing(what);
    setProblem(undefined);
    try {
      await work();
      return true;
    } catch (error) {
      setProblem(errorText(error));
      return false;
    } finally {
      setDoing(undefined);
    }
  }, []);
  return { doing, run, setProblem, said: problem === undefined ? null : <Problem>{problem}</Problem> };
}

/** A button that asks once more before it removes something. */
export function Twice({ children, sure, onSure, disabled }: { children: string; sure: string; onSure: () => void; disabled?: boolean }) {
  const [asked, setAsked] = useState(false);
  // Left alone, it goes back to the harmless label.
  useEffect(() => {
    if (!asked) return undefined;
    const back = setTimeout(() => setAsked(false), 5_000);
    return () => clearTimeout(back);
  }, [asked]);
  return (
    <Button look={asked ? "danger" : "quiet"} disabled={disabled} onBlur={() => setAsked(false)} onClick={() => (asked ? onSure() : setAsked(true))}>
      {asked ? sure : children}
    </Button>
  );
}

/** A question as the library knows it, with the heading it stood under. */
export const Asked = ({ one }: { one: Wording }) => (
  <>
    {one.says}
    {one.under === "" ? null : <small className="qn-under"> {one.under}</small>}
  </>
);

export function Field({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="qn-labelled">
      <label htmlFor={id}>{label}</label>
      {children(id)}
    </div>
  );
}

/** A text box as tall as its words. */
export function Words({ value, onChange, ...rest }: { value: string; onChange: (value: string) => void; id?: string; placeholder?: string; "aria-label"?: string; rows?: number }) {
  const box = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    const node = box.current!;
    node.style.height = "auto";
    node.style.height = `${Math.min(node.scrollHeight + 2, 420)}px`;
  }, [value]);
  return <textarea ref={box} rows={2} {...rest} className="qn-field qn-words" value={value} onChange={(event) => onChange(event.target.value)} />;
}

export function Choices({ value, onChange, disabled }: { value: Choice; onChange: (value: Choice) => void; disabled?: boolean }) {
  return (
    <div role="group" aria-label="Yes or no" className="qn-choices">
      {CHOICES.map((choice) => (
        <button key={choice} type="button" disabled={disabled} aria-pressed={value === choice} onClick={() => onChange(value === choice ? null : choice)}>
          {choice}
        </button>
      ))}
    </div>
  );
}

/** Buttons of which one is on: a filter. */
export function Chips<T extends string>({ label, value, onChange, options }: { label: string; value: T; onChange: (value: T) => void; options: readonly { value: T; label: string; count?: number }[] }) {
  return (
    <div role="group" aria-label={label} className="qn-chips">
      {options.map((one) => (
        <button key={one.value} type="button" aria-pressed={value === one.value} onClick={() => onChange(one.value)}>
          {one.label}
          {one.count === undefined ? null : <span>{one.count}</span>}
        </button>
      ))}
    </div>
  );
}

/** Whether `ref`'s element is at least `width` wide. */
export function useWide(ref: RefObject<HTMLElement | null>, width: number): boolean {
  const [wide, setWide] = useState(false);
  useLayoutEffect(() => {
    const node = ref.current;
    if (node === null || typeof ResizeObserver === "undefined") return undefined;
    const measure = () => setWide(node.clientWidth >= width);
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    measure();
    return () => watch.disconnect();
  }, [ref, width]);
  return wide;
}

/** Put `text` on the clipboard. Older pages and plain HTTP have only the old way. */
export async function copyText(text: string): Promise<void> {
  if (navigator.clipboard !== undefined) return navigator.clipboard.writeText(text);
  const box = document.createElement("textarea");
  box.value = text;
  document.body.append(box);
  box.select();
  const done = document.execCommand("copy");
  box.remove();
  if (!done) throw new Error("Your browser didn't allow copying. Download the CSV instead.");
  return undefined;
}
const TYPES = { csv: "text/csv;charset=utf-8", xlsx: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", xlsm: "application/vnd.ms-excel.sheet.macroEnabled.12" } as const;
export function download(name: string, content: string | Uint8Array, as: keyof typeof TYPES = "csv"): void {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content as BlobPart], { type: TYPES[as] }));
  link.download = `${name.replace(/[\\/:*?"<>|]+/g, " ").trim() || "Questionnaire"}.${as}`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
}
