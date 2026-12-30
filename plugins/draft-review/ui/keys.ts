/** Escape for something open inside the page, before anything else in Workstation can take the key for its own. */
import { useEffect, useRef } from "react";

export function useEscape(active: boolean, onEscape: () => void): void {
  const run = useRef(onEscape);
  // The listener below is set once, so it calls the newest `onEscape` through this.
  useEffect(() => {
    run.current = onEscape;
  });
  // On the window and before the page's own listeners, so nothing else sees the key.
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
