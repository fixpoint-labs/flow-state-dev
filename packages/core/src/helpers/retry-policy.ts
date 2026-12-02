/**
 * The one meaning of a `RetryPolicy`. A policy set on a tool, a block or an
 * action resolves to the same defaults, classifies errors the same way and
 * honours the same abort signal: core's tool executor runs it through
 * `runWithRetryPolicy`, and engine's block/action retry uses
 * `mergeRetryPolicy` and `isRetryableUnderPolicy` from here.
 */
import type { RetryPolicy } from "../types/block";
import { FlowError } from "../errors/flow-error";
import {
  SuspensionError,
  SuspensionRejectedError,
  SuspensionTimeoutError,
} from "../errors/suspension-error";
import { toError } from "./to-error";

/** Concrete retry settings after the policy merge, with defaults filled in. */
export type ResolvedRetryPolicy = {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
  retryableErrors?: Array<new (...args: any[]) => Error>;
};

const DEFAULT_MAX_ATTEMPTS = 1;
const DEFAULT_BASE_DELAY_MS = 0;
const DEFAULT_MAX_DELAY_MS = 5000;
const ABORTED = "Retry aborted";

/**
 * Merges a specific policy over a fallback one (block over runtime) and fills
 * the defaults: one attempt, no base delay, a 5s delay cap.
 */
export function mergeRetryPolicy(
  specific: RetryPolicy | undefined,
  fallback: RetryPolicy | undefined
): ResolvedRetryPolicy | undefined {
  if (specific === undefined && fallback === undefined) {
    return undefined;
  }

  const merged: RetryPolicy = { ...fallback, ...specific };
  const baseDelayMs = Math.max(0, merged.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, merged.maxDelayMs ?? DEFAULT_MAX_DELAY_MS);

  return {
    maxAttempts: Math.max(1, merged.maxAttempts ?? DEFAULT_MAX_ATTEMPTS),
    baseDelayMs,
    maxDelayMs,
    retryableErrors: merged.retryableErrors,
  };
}

/**
 * Whether `error` may be retried under `policy`. Suspension signals are
 * control flow, never retried: retrying would re-enter the gate instead of
 * pausing, or re-run a decision the person already made. A `FlowError` marked
 * `retryable: false` is never retried. Otherwise a `retryableErrors` list,
 * when given, must match.
 */
export function isRetryableUnderPolicy(
  error: Error,
  policy: ResolvedRetryPolicy | undefined
): boolean {
  if (policy === undefined) {
    return false;
  }
  if (
    error instanceof SuspensionError ||
    error instanceof SuspensionRejectedError ||
    error instanceof SuspensionTimeoutError
  ) {
    return false;
  }
  if (error instanceof FlowError && !error.retryable) {
    return false;
  }
  if (policy.retryableErrors === undefined || policy.retryableErrors.length === 0) {
    return true;
  }
  return policy.retryableErrors.some((ErrorType) => error instanceof ErrorType);
}

/**
 * Runs `run` under `policy`: exponential backoff from `baseDelayMs`, capped at
 * `maxDelayMs`, for up to `maxAttempts`. A non-retryable error rejects at
 * once. An aborted `signal` stops the loop before the next attempt or during a
 * backoff and rejects with the signal's reason; an attempt already in flight
 * is left to settle, since it sees the same signal.
 */
export async function runWithRetryPolicy<TValue>(
  run: () => Promise<TValue>,
  policy: ResolvedRetryPolicy | undefined,
  options: { signal?: AbortSignal } = {}
): Promise<TValue> {
  if (policy === undefined) {
    return run();
  }
  const { signal } = options;

  for (let attempt = 1; ; attempt += 1) {
    if (signal?.aborted === true) {
      throw toError(signal.reason, ABORTED);
    }
    try {
      return await run();
    } catch (caught) {
      const error = toError(caught);
      if (attempt >= policy.maxAttempts || !isRetryableUnderPolicy(error, policy)) {
        throw error;
      }
      const delayMs = Math.min(policy.maxDelayMs, policy.baseDelayMs * 2 ** (attempt - 1));
      await sleep(delayMs, signal);
    }
  }
}

function sleep(delayMs: number, signal: AbortSignal | undefined): Promise<void> {
  if (signal?.aborted === true) return Promise.reject(toError(signal.reason, ABORTED));
  if (delayMs <= 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(toError(signal?.reason, ABORTED));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}
