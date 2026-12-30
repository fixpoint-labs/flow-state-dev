/**
 * The keys that reach an object's prototype rather than an own property:
 * `__proto__` (assigning it replaces the prototype), `constructor` and
 * `prototype`. A merge or a copy of parsed JSON skips them, so a file can't
 * plant an inherited value a schema then reads as if it were set.
 */
export function isUnsafeObjectKey(key: string): boolean {
  return key === "__proto__" || key === "constructor" || key === "prototype";
}

/**
 * Recursively merges `override` into `base`. Returns a new object.
 * - Scalar values in `override` replace `base` values.
 * - Nested plain objects are merged recursively.
 * - Arrays in `override` replace (not concat) arrays in `base`.
 * - `base` is not mutated.
 * - `__proto__`, `constructor` and `prototype` keys in `override` are skipped
 *   ({@link isUnsafeObjectKey}).
 */
export function deepMerge<T extends Record<string, unknown>>(
  base: T,
  override: Record<string, unknown>
): T {
  const result = { ...base } as Record<string, unknown>;
  for (const key of Object.keys(override)) {
    if (isUnsafeObjectKey(key)) continue;
    const baseVal = result[key];
    const overVal = override[key];
    if (
      typeof overVal === "object" &&
      overVal !== null &&
      !Array.isArray(overVal) &&
      typeof baseVal === "object" &&
      baseVal !== null &&
      !Array.isArray(baseVal)
    ) {
      result[key] = deepMerge(
        baseVal as Record<string, unknown>,
        overVal as Record<string, unknown>
      );
    } else {
      result[key] = overVal;
    }
  }
  return result as T;
}
