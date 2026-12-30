/**
 * Classifies Vercel AI SDK errors into the framework's typed error taxonomy.
 *
 * The AI SDK surfaces a single `APICallError` (plus a handful of sibling
 * classes) regardless of whether the upstream failure was a rate limit, a
 * timeout, an oversized prompt, or a provider outage. Consumers — retry
 * policy, monitoring, UI — need that distinction, so this module inspects the
 * error shape and re-maps it onto `RateLimitError` / `TimeoutError` /
 * `ContextLengthError` / `ProviderUnavailableError`. `ContextLengthError` and
 * its pattern are core's, where the generator raises the class at the model
 * call; this reports the same class for a raw provider error that reached
 * the request.
 *
 * A model call that stalled past a limit on it is a `TimeoutError` too, read
 * off its cause chain by core's `modelStallOf`.
 *
 * Detection is structural (marker symbol + `name` tag + `statusCode`) rather
 * than `instanceof`, so it stays correct when the AI SDK arrives from a
 * different module realm (a common bundler/monorepo hazard).
 */
import { FlowError } from "@flow-state-dev/core";
import { stripAnsi } from "@flow-state-dev/core/helpers";
import { contextLengthErrorFrom, modelStallOf } from "@flow-state-dev/core/internal";
import {
  ProviderUnavailableError,
  RateLimitError,
  TimeoutError
} from "./flow-error";

/** Shared marker symbol the AI SDK stamps on every error it throws. */
const AI_SDK_ERROR_MARKER = Symbol.for("vercel.ai.error");

/** Carry-over metadata applied to the classified framework error. */
export type ProviderErrorContext = {
  blockName?: string;
  blockInstanceId?: string;
  scope?: FlowError["scope"];
  details?: Record<string, unknown>;
};

const TIMEOUT_PATTERN = /timed?\s?out|timeout|ETIMEDOUT/i;

function isAiSdkError(error: Error): boolean {
  const marker = (error as unknown as Record<symbol, unknown>)[AI_SDK_ERROR_MARKER];
  if (marker === true) return true;
  return typeof error.name === "string" && error.name.startsWith("AI_");
}

function getStatusCode(error: Error): number | undefined {
  const value = (error as { statusCode?: unknown }).statusCode;
  return typeof value === "number" ? value : undefined;
}

/**
 * Maps an AI SDK error to a typed framework error, preserving the original on
 * the `cause` chain. A model call that stalled past a limit is a
 * `TimeoutError` whatever wraps it. Returns `undefined` when the error is not
 * an AI SDK error or doesn't match a known classification (callers fall back to the generic
 * `FlowError` path). The classified error's message has terminal colour codes
 * removed, as `normalizeError` does for every other path.
 */
export function classifyProviderError(
  error: Error,
  context: ProviderErrorContext = {}
): FlowError | undefined {
  const carried = {
    blockName: context.blockName,
    blockInstanceId: context.blockInstanceId,
    scope: context.scope,
    details: context.details
  };
  const options = { ...carried, cause: error };

  // A model call that passed a limit on it (`timeout` on the generator). The
  // AI SDK aborts it with a plain `TimeoutError`, which the adapter wraps with
  // a message naming the limit, so it is read off the cause chain rather than
  // by the AI SDK's marker.
  if (modelStallOf(error) !== undefined) {
    return new TimeoutError(stripAnsi(error.message), options);
  }

  if (!isAiSdkError(error)) return undefined;

  const statusCode = getStatusCode(error);
  const message = stripAnsi(error.message);

  if (statusCode === 429) {
    return new RateLimitError(message, options);
  }

  // Context length is a 4xx that won't change on retry; check it before the
  // generic timeout/outage branches so a 400 isn't misread.
  const overflow = contextLengthErrorFrom(error, carried);
  if (overflow !== undefined) return overflow;

  if (statusCode === 408 || statusCode === 504 || TIMEOUT_PATTERN.test(message)) {
    return new TimeoutError(message, options);
  }

  if (statusCode !== undefined && statusCode >= 500) {
    return new ProviderUnavailableError(message, options);
  }

  return undefined;
}
