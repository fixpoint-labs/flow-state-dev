/** Buttons with a step of their own: one that copies, one that asks once more. */
import { type ReactNode, useRef, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";

export const lostFocus = () => document.activeElement === null || document.activeElement === document.body;

/** Puts `text` on the clipboard and says so. */
export function Copy({ text, look, children }: { text: string; look?: "primary" | "quiet"; children: ReactNode }) {
  const [state, setState] = useState<"copied" | "failed">();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
      setTimeout(() => setState(undefined), 1_500);
    } catch {
      setState("failed");
    }
  };
  return (
    <>
      <Button look={look} onClick={() => void copy()}>
        {state === "copied" ? "Copied" : children}
      </Button>
      {state === "failed" ? <span className="vp-hint">This browser doesn’t allow copying here.</span> : null}
    </>
  );
}

/** A button that asks once more before it acts. */
export function Sure({ ask, yes, onYes }: { ask: string; yes: string; onYes: () => void }) {
  const [sure, setSure] = useState(false);
  const frame = useRef<HTMLSpanElement>(null);
  const keep = () => {
    setSure(false);
    requestAnimationFrame(() => frame.current?.querySelector("button")?.focus({ preventScroll: true }));
  };
  if (!sure)
    return (
      <span ref={frame}>
        <Button look="quiet" onClick={() => setSure(true)}>
          {ask}
        </Button>
      </span>
    );
  return (
    <span className="vp-acts" role="group" aria-label={`${ask}?`}>
      <Button look="danger" onClick={onYes}>
        {yes}
      </Button>
      <Button look="quiet" autoFocus onClick={keep}>
        Keep it
      </Button>
    </span>
  );
}
