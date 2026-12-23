/** What was typed or pasted and isn't stored yet, held outside the screen: closing it, another tab or a reload loses none of it. In this browser tab only, but for the drafts. */
import { useSyncExternalStore } from "react";

export interface Kept<T> {
  readonly get: () => T;
  readonly set: (next: T) => void;
  readonly use: () => T;
}
/** `settle` says what is left of a value read back after a reload: what was on its way isn't any more. */
export function keep<T>(name: string, nothing: T, settle: (was: T) => T): Kept<T> {
  const key = `voice-print.${name}`;
  let now = nothing;
  try {
    const was = sessionStorage.getItem(key);
    if (was !== null) now = settle(JSON.parse(was) as T);
  } catch {
    // Storage is off or full: it lasts until a reload.
  }
  const listeners = new Set<() => void>();
  const get = () => now;
  const listen = (tell: () => void) => {
    listeners.add(tell);
    return () => void listeners.delete(tell);
  };
  return {
    get,
    set: (next) => {
      now = next;
      try {
        sessionStorage.setItem(key, JSON.stringify(next));
      } catch {}
      for (const tell of listeners) tell();
    },
    use: () => useSyncExternalStore(listen, get),
  };
}

/** The words typed into a draft that aren't known to be stored yet. In this browser, so they outlive a window closed too soon. */
const DRAFT = "voice-print.draft.";
export const unsaved = {
  /** What was typed over `final`, if that is still what is stored. Anything newer from another window wins. */
  read: (id: string, final: string): string | undefined => {
    try {
      const was = JSON.parse(localStorage.getItem(DRAFT + id) ?? "null") as { over: string[]; text: string } | null;
      return was !== null && was.over.includes(final) && was.text !== final ? was.text : undefined;
    } catch {
      return undefined;
    }
  },
  /** `over` is what may be stored now: the last text saved, and one on its way. */
  hold: (id: string, over: readonly string[], text: string): void => {
    try {
      localStorage.setItem(DRAFT + id, JSON.stringify({ over, text }));
    } catch {}
  },
  clear: (id: string): void => {
    try {
      localStorage.removeItem(DRAFT + id);
    } catch {}
  },
};
