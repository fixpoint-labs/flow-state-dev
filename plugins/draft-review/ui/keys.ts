/** Escape for something open inside the sheet, which would otherwise take the key for its own and close. */
import { useEffect, useRef } from "react";

export function useEscape(active: boolean, onEscape: () => void): void {
  const run = useRef(onEscape);
  useEffect(() => {
    run.current = onEscape;
  });
  useEffect(() => {
    if (!active) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      run.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [active]);
}
