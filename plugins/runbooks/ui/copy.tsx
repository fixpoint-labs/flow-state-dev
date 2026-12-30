/** A button that puts text on the clipboard, or shows it to copy by hand where the browser won't. */
import { type ReactNode, useState } from "react";
import { Button } from "@flow-state-dev/workstation/plugin-ui";

export function Copy({ text, children }: { text: () => string; children: ReactNode }) {
  const [state, setState] = useState<"ready" | "copied" | string[]>("ready");
  const copy = async () => {
    const words = text();
    try {
      // Missing on a page served over plain HTTP from another machine, and refused without permission.
      await navigator.clipboard.writeText(words);
      setState("copied");
      setTimeout(() => setState("ready"), 2_000);
    } catch {
      setState([words]);
    }
  };
  return (
    <>
      <Button onClick={() => void copy()}>
        <span aria-live="polite">{state === "copied" ? "Copied" : children}</span>
      </Button>
      {typeof state === "object" ? (
        <label className="rb-label rb-byhand">
          <span>This browser won’t copy for you. Select the text and copy it.</span>
          <textarea className="wsp-field" rows={6} readOnly autoFocus value={state[0]} onFocus={(event) => event.target.select()} />
        </label>
      ) : null}
    </>
  );
}
