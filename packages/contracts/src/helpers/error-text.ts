/**
 * Read a thrown value as text.
 */

/**
 * The message of a thrown value: an `Error`'s `message`, else `String(value)`.
 * Unlike `toError`, a non-string value becomes `String(value)` rather than a
 * fixed fallback.
 */
export function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
