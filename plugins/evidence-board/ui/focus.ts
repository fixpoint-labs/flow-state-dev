/** Keeps the keyboard in place when the control it was on goes away, and a form in place when Escape is pressed. */
import { useCallback, useEffect, useRef } from "react";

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

/**
 * A ref for a form. Escape there would close the whole sheet, with what was typed. It closes the form
 * instead, and one with something typed in it only by its own buttons. A form that can't be closed leaves
 * `close` out.
 */
export function useEscape(typed: boolean, close?: () => void) {
  const form = useRef<HTMLFormElement>(null);
  const now = useRef({ typed, close });
  now.current = { typed, close };
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.isComposing) return;
      if (!now.current.typed && now.current.close === undefined) return;
      // The page beside the board keeps its own Escape.
      const at = event.target as Node;
      if (at !== document.body && !(form.current!.closest("[role=dialog], dialog") ?? form.current!.closest(".eb-root")!).contains(at)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (!now.current.typed) now.current.close!();
    };
    // Before the sheet hears it.
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  return form;
}
