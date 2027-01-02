/**
 * A choice about how the app looks, made once for the whole of it: this viewer's own, kept in the
 * browser as the theme is. It applies at once, everywhere it is read and in every open tab.
 */
import { useSyncExternalStore } from "react";
import { readRecord, writeStored } from "./stored";

/** `value` when it is one of `all`, else the first of them: the default for what isn't kept, or isn't a choice any more. */
export const oneOf = <T extends string>(all: readonly T[], value: unknown): T => all.find((each) => each === value) ?? all[0]!;

/** The choice kept under `key`, as `read` makes it of what is there: `use` it live, `set` any of its fields. */
export function storedChoice<T extends object>(key: string, read: (kept: Record<string, unknown>) => T): { use: () => T; set: (next: Partial<T>) => void } {
  let choice: T | undefined;
  const readers = new Set<() => void>();
  const current = (): T => (choice ??= read(readRecord<unknown>(key)));
  const tell = () => readers.forEach((changed) => changed());

  /** Another tab chose: read it again. A cleared store (`key` null) counts. */
  function onStorage(event: StorageEvent) {
    if (event.key !== key && event.key !== null) return;
    choice = undefined;
    tell();
  }

  function subscribe(changed: () => void): () => void {
    if (readers.size === 0) window.addEventListener("storage", onStorage);
    readers.add(changed);
    return () => {
      readers.delete(changed);
      if (readers.size === 0) window.removeEventListener("storage", onStorage);
    };
  }

  return {
    use: () => useSyncExternalStore(subscribe, current),
    set: (next) => {
      choice = { ...current(), ...next };
      writeStored(key, JSON.stringify(choice));
      tell();
    },
  };
}
