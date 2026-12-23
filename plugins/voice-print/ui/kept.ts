/** What was typed or pasted and isn't stored yet, held outside the screen: closing it, another tab or a reload loses none of it. In this browser tab only. */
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
