/**
 * The rules for asking a model again after a failed call, shared by the
 * fallback list's retry loop and the AI SDK adapter's mid-answer retry:
 * whether the error is worth another try, and how long the provider asked
 * the caller to wait. Kept apart from both so neither imports the other.
 */

import { chainOf, moveOnFor } from "./move-on";

/**
 * Whether a model call's error is worth another try of the same model: a
 * `busy` one (rate limited, overloaded, unreachable) by `moveOnFor`'s
 * reading, unless the provider says asking again won't help. One rule for the
 * fallback list and the adapter's mid-answer retry.
 */
export function isRetryableError(error: unknown): boolean {
  const providerSays = chainOf(error)
    .map((link) => (link as { isRetryable?: unknown }).isRetryable)
    .find((value) => typeof value === "boolean");
  return providerSays !== false && moveOnFor(error)?.kind === "busy";
}

/**
 * The wait the provider named for its failed call, in ms (`retry-after-ms`,
 * or `retry-after` in seconds or as an HTTP date), read off the error or what
 * it wraps. Not capped. `undefined` when no wait is named.
 */
export function namedRetryWaitMs(error: unknown): number | undefined {
  for (const link of chainOf(error)) {
    const headers = (link as { responseHeaders?: Record<string, string> }).responseHeaders;
    if (headers === undefined) continue;
    const ms = Number(headers["retry-after-ms"] ?? Number.NaN);
    if (Number.isFinite(ms) && ms >= 0) return ms;
    const retryAfter = headers["retry-after"];
    if (retryAfter === undefined) continue;
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds) && seconds >= 0) return seconds * 1000;
    const until = Date.parse(retryAfter);
    if (Number.isFinite(until)) return Math.max(0, until - Date.now());
  }
  return undefined;
}
