/**
 * Read a thrown value as text. The ternary below is written nowhere else:
 * `fsd/one-error-text` (scripts/eslint-rules/one-error-text.mjs) reports a copy.
 */

/**
 * The message of a thrown value: an `Error`'s `message`, else `String(value)`.
 * Unlike `toError`, a non-string value becomes `String(value)` rather than a
 * fixed fallback.
 */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
