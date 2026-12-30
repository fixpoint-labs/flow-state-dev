import { isTypingTarget } from "@flow-state-dev/react";
import { useEffect, useRef } from "react";

/**
 * The lab's keys, in one place. ⌘K (Ctrl+K) opens the switcher, Alt+↑/↓
 * steps to the previous or next teammate, and Alt+0–9 open the rail's entries
 * (0 the first pin, 1–9 its tabs), from anywhere, the composer included. The
 * digit is read off the key's code, as macOS's Option turns the key into a symbol. `/` puts the cursor in the composer and `?` lists the keys, but
 * only outside a text field, so both stay text when typed there. Inside an
 * open dialog only ⌘K acts; the dialog owns the rest.
 */
export function useAppKeys(on: { palette: () => void; step: (by: -1 | 1) => void; help: () => void; rail?: (n: number) => void }) {
  const latest = useRef(on);
  latest.current = on;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.isComposing || event.repeat) return;
      const { palette, step, help, rail } = latest.current;
      if ((event.metaKey || event.ctrlKey) && !event.altKey && !event.shiftKey && event.key.toLowerCase() === "k") {
        event.preventDefault();
        palette();
        return;
      }
      if (event.target instanceof Element && event.target.closest('[role="dialog"]') !== null) return;
      if (event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey && (event.key === "ArrowUp" || event.key === "ArrowDown")) {
        event.preventDefault();
        step(event.key === "ArrowUp" ? -1 : 1);
        return;
      }
      const digit = /^Digit(\d)$/.exec(event.code)?.[1];
      if (rail !== undefined && digit !== undefined && event.altKey && !event.metaKey && !event.ctrlKey && !event.shiftKey) {
        event.preventDefault();
        rail(Number(digit));
        return;
      }
      if (event.metaKey || event.ctrlKey || event.altKey || isTypingTarget(event.target)) return;
      if (event.key === "/") {
        event.preventDefault();
        focusComposer();
      } else if (event.key === "?") {
        event.preventDefault();
        help();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
}

/**
 * For a page of ours framed in Workstation: its keys with ⌘, Ctrl or Alt reach `app`, the window around it, so
 * {@link useAppKeys} works from inside the frame too. A plain key stays, as it may be text typed there.
 */
export function shareKeysWith(app: EventTarget) {
  window.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || !(event.metaKey || event.ctrlKey || event.altKey)) return;
    if (!app.dispatchEvent(new KeyboardEvent("keydown", event))) event.preventDefault();
  });
}

/**
 * Focus the first element `selector` names once it is drawn: a selection
 * re-renders the center, and something just made (a session, a hire) is drawn
 * only once the next read of the list brings it, a few seconds later at most.
 * So it keeps looking for up to `withinMs`.
 */
export function focusWhenDrawn(selector: string, withinMs = 5_000) {
  const until = Date.now() + withinMs;
  const attempt = () => {
    const found = document.querySelector<HTMLElement>(selector);
    found?.focus();
    // Again until it holds: a dialog closing in the same moment can take focus back once.
    if (document.activeElement !== found && Date.now() < until) requestAnimationFrame(attempt);
  };
  requestAnimationFrame(attempt);
}

/** Put the cursor in the composer: the open session's, when `sessionId` names it. */
export function focusComposer(sessionId?: string) {
  focusWhenDrawn(sessionId === undefined ? "textarea[data-composer]" : `textarea[data-composer][data-session-id="${sessionId.replace(/"/g, '\\"')}"]`);
}
