import { useCallback, useEffect, useState } from "react";

/**
 * Below this width the teammate's panel gives up its column and becomes a drawer over the conversation, so a
 * tablet or a phone keeps the conversation (the panel's 22rem alone is wider than a phone).
 */
export const PANEL_NARROW_QUERY = "(max-width: 1279px)";

const narrowNow = () => typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PANEL_NARROW_QUERY).matches;

/**
 * Whether the right-hand panel is a drawer (`narrow`), whether that drawer is open, and `show`/`hide`. A wide
 * window always draws the panel as a column, so `open` means nothing there. The drawer starts closed and closes
 * whenever the window crosses the line, so a phone always opens on the conversation.
 */
export function usePanelDrawer() {
  const [narrow, setNarrow] = useState(narrowNow);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (typeof window.matchMedia !== "function") return;
    const query = window.matchMedia(PANEL_NARROW_QUERY);
    const follow = () => {
      setNarrow(query.matches);
      setOpen(false);
    };
    query.addEventListener("change", follow);
    return () => query.removeEventListener("change", follow);
  }, []);
  const show = useCallback(() => setOpen(true), []);
  const hide = useCallback(() => setOpen(false), []);
  return { narrow, open, show, hide };
}
