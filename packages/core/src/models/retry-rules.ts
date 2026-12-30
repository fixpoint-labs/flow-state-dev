/**
 * The rules for asking a model again after a failed call, shared by the
 * fallback list's retry loop and the AI SDK adapter's mid-answer retry:
 * whether the error is worth another try, and how long the provider asked
 * the caller to wait. Kept apart from both so neither imports the other.
 */

import { chainOf } from "./move-on";

/**
 * Whether a model call's error is worth another try: the provider's own
 * `isRetryable`, a 429/5xx status, or a network failure. A wrapper is read
 * through to what it wraps: the adapter's `ModelStreamError` to its `cause`,
 * and the AI SDK's `RetryError` (thrown once `maxRetries` is used up) to its
 * `lastError`. One rule for the fallback list and the adapter's mid-answer
 * retry. Whether to try the NEXT model is `moveOnFor`'s question.
 */
export function isRetryableError(error: unknown): boolean {
  if (!(error instanceof Error)) return false;

  if (error.name === "ModelStreamError" && error.cause !== undefined) {
    return isRetryableError(error.cause);
  }
  if (error.name === "AI_RetryError" && "lastError" in error) {
    return isRetryableError((error as { lastError: unknown }).lastError);
  }

  // AI SDK APICallError.isRetryable
  if (
    "isRetryable" in error &&
    typeof (error as Record<string, unknown>).isRetryable === "boolean"
  ) {
    return (error as Record<string, unknown>).isRetryable as boolean;
  }

  // LoadAPIKeyError — not retryable, should fall back to next model
  if (
    error.constructor?.name === "LoadAPIKeyError" ||
    error.constructor?.name === "AI_LoadAPIKeyError"
  ) {
    return false;
  }

  // HTTP status codes
  if ("statusCode" in error) {
    const status = (error as Record<string, unknown>).statusCode;
    return status === 429 || status === 500 || status === 502 || status === 503;
  }

  // Network errors
  if (
    error.message.includes("fetch failed") ||
    error.message.includes("ECONNREFUSED") ||
    error.message.includes("ETIMEDOUT")
  ) {
    return true;
  }

  return false;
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
