/** What the plugin keeps in the browser: what you marked done, what you handed over, and words not sent yet. */
import { type Dispatch, type SetStateAction, useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";

/** Other windows hear of a change by themselves. This one doesn't, and the sidebar's row and the page are packed apart, so they share only the window. */
const KEPT = "my-work.kept";
function onKept(changed: () => void) {
  for (const event of ["storage", KEPT]) window.addEventListener(event, changed);
  return () => {
    for (const event of ["storage", KEPT]) window.removeEventListener(event, changed);
  };
}
function put(key: string, text: string) {
  localStorage.setItem(key, text);
  window.dispatchEvent(new Event(KEPT));
}

/** A time kept under `key`, 0 at first. Every window of the browser sees the same one. */
export function useKeptTime(key: string): [number, (time: number) => void] {
  const time = useSyncExternalStore(onKept, () => Number(localStorage.getItem(key)) || 0);
  return [time, useCallback((next: number) => put(key, String(next)), [key])];
}

/** A list kept under `key`, at most `most` long, newest last. Every window of the browser sees the same one. */
export function useKeptList<T>(key: string, most: number): [readonly T[], (add: readonly T[]) => void] {
  const text = useSyncExternalStore(onKept, () => localStorage.getItem(key) ?? "[]");
  const list = useMemo(() => listIn<T>(text), [text]);
  const add = useCallback((more: readonly T[]) => put(key, JSON.stringify([...listIn<T>(localStorage.getItem(key) ?? "[]"), ...more].slice(-most))), [key, most]);
  return [list, add];
}
function listIn<T>(text: string): readonly T[] {
  try {
    const list = JSON.parse(text) as unknown;
    return Array.isArray(list) ? (list as T[]) : [];
  } catch {
    return [];
  }
}

/** `value`, kept under `key`. */
export function useKept(key: string, first: string): [string, Dispatch<SetStateAction<string>>] {
  const [value, setValue] = useState(() => localStorage.getItem(key) ?? first);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue];
}

/** Words being written, kept while this tab is open, so a reload or another view doesn't lose them. */
export function useDraft(id: string, first = ""): [string, (text: string) => void] {
  const key = `my-work.draft.${id}`;
  const [text, setText] = useState(() => sessionStorage.getItem(key) ?? first);
  const write = (next: string) => {
    setText(next);
    if (next === "") sessionStorage.removeItem(key);
    else sessionStorage.setItem(key, next);
  };
  return [text, write];
}
export const hasDraft = (id: string) => sessionStorage.getItem(`my-work.draft.${id}`) !== null;
