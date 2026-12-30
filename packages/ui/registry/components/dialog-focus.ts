/**
 * Focus rules for a dialog opened from a key: give focus back where it was on
 * close, and keep its Esc from the popups and sheets underneath. `keys-sheet`
 * uses both; any other such dialog of an app's can pass them the same way.
 */
import { useRef } from "react";

/**
 * Focus back where it was when a dialog closes without a pick. A Radix dialog
 * only gives focus back to its trigger, and these open from a key, with none.
 * Call `picked()` when a pick sends focus somewhere else.
 */
export function useFocusReturn(open: boolean) {
  const opener = useRef<HTMLElement | null>(null);
  const moved = useRef(false);
  if (open && opener.current === null && typeof document !== "undefined") {
    opener.current = document.activeElement as HTMLElement | null;
    moved.current = false;
  }
  return {
    picked: () => {
      moved.current = true;
    },
    onCloseAutoFocus: (event: Event) => {
      event.preventDefault();
      // Only when focus is lost (on the page body, or still in a closing dialog): a pick from
      // another dialog over this one may already have put it where the person goes next.
      const at = document.activeElement;
      const lost = at === null || at === document.body || at.closest('[role="dialog"]') !== null;
      if (!moved.current && lost) opener.current?.focus();
      opener.current = null;
    },
  };
}

/**
 * A dialog's Esc is its own. Radix closes the dialog from a capture listener
 * on the document; stopping the event there keeps it from the popups and
 * sheets underneath, whose own document listeners would close them too.
 * Pass it as `onEscapeKeyDown`.
 */
export function ownEscape(event: KeyboardEvent) {
  event.stopPropagation();
}
