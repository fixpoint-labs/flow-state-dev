/** Text of any length: a field that grows with it, and a few lines of it that open to the rest. */
import { type ComponentProps, useEffect, useId, useRef, useState } from "react";
import { MOST } from "./rules";

/** Nothing typed or pasted is cut off. Past the most the server takes, it says by how much, and its form can't be sent. */
export function Words({ value, onText, ...rest }: Omit<ComponentProps<"textarea">, "value" | "onChange"> & { value: string; onText: (text: string) => void }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const id = useId();
  const over = value.length - MOST.note;
  const why = over > 0 ? `This is ${over.toLocaleString()} characters too long.` : "";
  useEffect(() => field.current!.setCustomValidity(why), [why]);
  return (
    <>
      <textarea ref={field} rows={1} {...rest} value={value} aria-invalid={over > 0 || undefined} aria-describedby={over > 0 ? id : undefined} onChange={(event) => onText(event.target.value)} />
      {over > 0 ? (
        <span id={id} role="alert" className="ux-over">
          {why}
        </span>
      ) : null}
    </>
  );
}

/** A one-line field until more is written: Enter sends its form, Shift and Enter start a new line. */
export const Note = (props: ComponentProps<typeof Words>) => (
  <Words
    {...props}
    className="wsp-field ux-note"
    onKeyDown={(event) => {
      if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
      event.preventDefault();
      event.currentTarget.form!.requestSubmit();
    }}
  />
);

/** What the user wrote, with its own lines. */
export function Said({ before, children: text }: { before?: string; children: string }) {
  const [open, setOpen] = useState(false);
  const long = text.length > 400 || text.split("\n").length > 5;
  return (
    <>
      <span className="ux-said" data-cut={(long && !open) || undefined}>
        {before}
        {text}
      </span>
      {long ? (
        <button type="button" className="ux-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Show less" : "Show all of it"}
        </button>
      ) : null}
    </>
  );
}
