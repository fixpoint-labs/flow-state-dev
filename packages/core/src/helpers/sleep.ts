/**
 * The one abortable sleep. A sleep that ends early on abort comes in two
 * kinds: a poll loop wants it to resolve (the caller checks the signal next),
 * and a retry or a paced step wants it to reject, so the abort propagates.
 * `onAbort` picks the second; without it the sleep resolves.
 */

/** How {@link sleep} ends on abort, and whether its timer holds the event loop. */
export interface SleepOptions {
  /** Reject with what this returns for the signal's reason, instead of resolving. */
  onAbort?: (reason: unknown) => unknown;
  /** Don't keep the event loop alive for the timer alone. */
  unref?: boolean;
}

/**
 * Wait `ms`, or until `signal` aborts, whichever is first. An already-aborted
 * signal ends it at once, since `abort` never replays for a listener armed
 * after it fired. The listener is removed whichever way it ends.
 */
export function sleep(ms: number, signal?: AbortSignal, options: SleepOptions = {}): Promise<void> {
  const { onAbort, unref } = options;
  return new Promise<void>((resolve, reject) => {
    const end = (aborted: boolean): void => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      if (aborted && onAbort !== undefined) reject(onAbort(signal?.reason));
      else resolve();
    };
    const abort = (): void => end(true);
    const timer = setTimeout(() => end(false), ms);
    if (unref === true) (timer as { unref?: () => void }).unref?.();
    if (signal?.aborted === true) return abort();
    signal?.addEventListener("abort", abort, { once: true });
  });
}
