/** Keeps the keyboard in place when the control it was on goes away. */
import { useCallback, useRef } from "react";

/**
 * A ref for the element to watch. When the focused control is taken off the page (a form that closed,
 * a button that did its work), the browser drops the keyboard to the top of the page; this puts it on
 * the first control of the nearest part that is still there.
 */
export function useFocusKept() {
  const stop = useRef<() => void>(undefined);
  return useCallback((root: HTMLElement | null) => {
    stop.current?.();
    stop.current = undefined;
    if (root === null) return;
    let around: HTMLElement[] = [];
    const remember = (event: FocusEvent) => {
      around = [];
      for (let at = event.target as HTMLElement | null; at !== null; at = at === root ? null : at.parentElement) around.push(at);
    };
    const watch = new MutationObserver(() => {
      if (document.activeElement !== document.body || around[0]?.isConnected !== false) return;
      for (const part of around.filter((one) => one.isConnected)) {
        part.querySelector<HTMLElement>("button:not(:disabled), input, textarea, select, a[href]")?.focus({ preventScroll: true });
        if (document.activeElement !== document.body) return;
      }
    });
    root.addEventListener("focusin", remember);
    watch.observe(root, { childList: true, subtree: true });
    stop.current = () => {
      root.removeEventListener("focusin", remember);
      watch.disconnect();
    };
  }, []);
}
