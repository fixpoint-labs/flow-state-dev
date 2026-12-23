/**
 * What this browser remembers for a viewer, one `localStorage` key a thing.
 * A blocked store only forgets: a read finds nothing and a write is dropped,
 * so a choice holds in memory until the page reloads.
 */

/** What `key` holds; `null` when it holds nothing or the store is blocked. */
export function readStored(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** Keep `value` under `key`. */
export function writeStored(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the caller's own state keeps the value until reload.
  }
}

/** The record of `T`s kept under `key` as JSON; empty when it holds none, or something else. Its values are not checked. */
export function readRecord<T>(key: string): Record<string, T> {
  try {
    const read = JSON.parse(readStored(key) ?? "{}") as unknown;
    if (typeof read === "object" && read !== null && !Array.isArray(read)) return read as Record<string, T>;
  } catch {
    // Not JSON: nothing is kept.
  }
  return {};
}

/**
 * Keep `value` as `entry` of the record under `key`, and answer the record. It is merged into
 * what is stored now, which another tab may have written since, over what the caller `held`,
 * which is all there is while the store is blocked.
 */
export function writeEntry<T>(key: string, entry: string, value: T, held: Record<string, T> = {}): Record<string, T> {
  const next = { ...held, ...readRecord<T>(key), [entry]: value };
  writeStored(key, JSON.stringify(next));
  return next;
}
