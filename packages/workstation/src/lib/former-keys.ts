/**
 * What this browser remembered while the app was called Teammates, taken once under the new name: each
 * `teammates.*` and `teammates:draft*` key of `localStorage` is renamed, unless the new one is set.
 * Run before anything reads one.
 */
export function renameFormerKeys(): void {
  try {
    const storage = window.localStorage;
    for (const key of Object.keys(storage)) {
      if (!/^teammates[.:]/.test(key)) continue;
      const next = key.replace("teammates", "workstation");
      if (storage.getItem(next) === null) storage.setItem(next, storage.getItem(key)!);
      storage.removeItem(key);
    }
  } catch {
    // A browser that keeps nothing has nothing to rename.
  }
}
