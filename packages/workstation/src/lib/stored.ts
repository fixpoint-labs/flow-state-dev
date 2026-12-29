/**
 * What this browser remembers for a viewer, one `localStorage` key a thing.
 * A blocked or full store only forgets: a read finds nothing or what is there,
 * and a write is dropped, so a choice holds in memory until the page reloads.
 */

/** The record entries a write could not save, by key: what this page chose, newer than the store. */
const unsaved = new Map<string, Record<string, unknown>>();

/** What `key` holds; `null` when it holds nothing or the store is blocked. */
export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keep `value` under `key`; whether the store took it. When it did not, the caller's own state keeps it until reload. */
export function writeStored(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * The record of `T`s kept under `key` as JSON, with the entries this page could not save over it.
 * A stored value that is no record counts as empty. Its values are not checked.
 */
export function readRecord<T>(key: string): Record<string, T> {
  let stored: unknown;
  try {
    stored = JSON.parse(readStored(key) ?? "{}");
  } catch {
    // Not JSON: nothing is kept.
  }
  const record = typeof stored === "object" && stored !== null && !Array.isArray(stored) ? stored : {};
  return { ...record, ...unsaved.get(key) } as Record<string, T>;
}

/**
 * Keep `value` as `entry` of the record under `key`, and answer the record. It is merged into
 * what is stored now, which another tab may have written since. An entry the store refuses is
 * held for this page, and saved with the next one the store takes.
 */
export function writeEntry<T>(key: string, entry: string, value: T): Record<string, T> {
  const next = { ...readRecord<T>(key), [entry]: value };
  if (writeStored(key, JSON.stringify(next))) unsaved.delete(key);
  else unsaved.set(key, { ...unsaved.get(key), [entry]: value });
  return next;
}
