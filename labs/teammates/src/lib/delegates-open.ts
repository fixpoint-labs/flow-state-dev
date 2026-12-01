/**
 * Whether the sidebar's Delegates section is open, kept in this browser.
 */
import { useCallback, useState } from "react";

const KEY = "teammates.delegatesOpen";

function load(): boolean {
  try {
    const kept = window.localStorage.getItem(KEY);
    if (kept === "collapsed") return false;
    if (kept === "open") return true;
  } catch {
    // Storage blocked: starts open until reload.
  }
  return true;
}

/** The sidebar delegates list: open or closed, and a toggle that remembers the choice. */
export function useDelegatesOpen(): [boolean, () => void] {
  const [open, setOpen] = useState(load);
  const toggle = useCallback(() => {
    setOpen((was) => {
      const next = !was;
      try {
        window.localStorage.setItem(KEY, next ? "open" : "collapsed");
      } catch {
        // Storage blocked: the section keeps its state until the page reloads.
      }
      return next;
    });
  }, []);
  return [open, toggle];
}