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
 * off its cause chain by core's `modelStallOf`. A provider error reported
 * while a reply streams is read through the adapter's `ModelStreamError` to
 * its cause, one the SDK gave up asking again through its `RetryError` to the
 * last try, and a fallback list's `AggregateError` through to its attempts.
 *
 * Detection is structural (marker symbol + `name` tag + `statusCode`) rather
 * than `instanceof`, so it stays correct when the AI SDK arrives from a
 * different module realm (a common bundler/monorepo hazard).
 */
import { ContextLengthError, FlowError } from "@flow-state-dev/core";
import { stripAnsi } from "@flow-state-dev/core/helpers";
import { contextLengthErrorFrom, isCutOffAnswer, modelStallOf, moveOnFor } from "@flow-state-dev/core/internal";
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

/** The typed error a provider failure maps to. */
type ProviderErrorKind = "rate_limit" | "context_length" | "timeout" | "unavailable";

/**
 * What kind of provider failure `error` is, read through what wraps it: the
 * adapter's `ModelStreamError` to its `cause` (a provider error reported while
 * a reply streams), the AI SDK's `RetryError` to its `lastError` (the provider
 * refused every try), and a fallback list's `AggregateError` to its attempts,
 * which must all be the same kind of provider failure.
 */
function providerErrorKind(error: unknown): ProviderErrorKind | undefined {
  if (!(error instanceof Error)) return undefined;
  if (modelStallOf(error) !== undefined) return "timeout";
  // A streamed call the provider cut off (finish reason `interrupted`).
  if (isCutOffAnswer(error)) return "unavailable";
  if (error instanceof AggregateError) {
    const kinds = (error.errors as unknown[]).map(providerErrorKind);
    return kinds.length > 0 && kinds.every((kind) => kind !== undefined && kind === kinds[0]) ? kinds[0] : undefined;
  }
  if (error.name === "ModelStreamError") return providerErrorKind(error.cause);
  if (error.name === "AI_RetryError") return providerErrorKind((error as { lastError?: unknown }).lastError);

  if (!isAiSdkError(error)) return undefined;

  const statusCode = getStatusCode(error);
  const busy = moveOnFor(error)?.kind === "busy";
  // An account out of budget answers 429 as well, and asking again can't help it.
  if (statusCode === 429) return busy ? "rate_limit" : undefined;
  // Context length is a 4xx that won't change on retry; check it before the
  // generic timeout/outage branches so a 400 isn't misread.
  if (contextLengthErrorFrom(error) !== undefined) return "context_length";
  if (statusCode === 408 || statusCode === 504 || TIMEOUT_PATTERN.test(stripAnsi(error.message))) {
    return "timeout";
  }
  return busy ? "unavailable" : undefined;
}

/**
 * Maps an AI SDK error to a typed framework error, preserving the original on
 * the `cause` chain. A model call that stalled past a limit is a
 * `TimeoutError` whatever wraps it. A provider error reported while a reply
 * streams (the adapter's `ModelStreamError`) is classified by its cause, one
 * the SDK tried again and gave up on by its last try, and a fallback list that
 * failed on every model by its attempts. Returns
 * `undefined` when the error doesn't match a known classification (callers
 * fall back to the generic `FlowError` path). The classified error keeps the
 * top-level error's message, with terminal colour codes removed, as
 * `normalizeError` does for every other path.
 */
export function classifyProviderError(
  error: Error,
  context: ProviderErrorContext = {}
): FlowError | undefined {
  const options = {
    blockName: context.blockName,
    blockInstanceId: context.blockInstanceId,
    scope: context.scope,
    details: context.details,
    cause: error
  };
  const message = stripAnsi(error.message);

  switch (providerErrorKind(error)) {
    case "rate_limit":
      return new RateLimitError(message, options);
    case "context_length":
      return new ContextLengthError(message, options);
    case "timeout":
      return new TimeoutError(message, options);
    case "unavailable":
      return new ProviderUnavailableError(message, options);
    default:
      return undefined;
  }
}
