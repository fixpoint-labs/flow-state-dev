/**
 * A harness run's stop: the `AbortError` its stop errors are caused by, and
 * the race that settles a harness's wait on its vendor the moment its signal
 * fires. Shared by every harness package so each stops the same way.
 */

/**
 * The `AbortError` at the root of every harness stop's `cause` chain: a
 * `DOMException` named `AbortError` whose message is the stop's `reason` (an
 * `Error`'s message, or a string), or "This operation was aborted." when the
 * reason says nothing.
 */
export function harnessStopCause(reason: unknown): DOMException {
  const said = reason instanceof Error ? reason.message : typeof reason === "string" ? reason : "";
  return new DOMException(said === "" ? "This operation was aborted." : said, "AbortError");
}

/**
 * A promise that rejects with `abortError(signal.reason)` the moment `signal`
 * fires, for racing a harness's wait on its vendor against its stop, and a
 * `dispose` that removes the listener.
 *
 * - No signal: the promise never settles.
 * - Already aborted: it rejects now, since an aborted signal never fires
 *   `abort` again and a listener alone would wait forever.
 * - The rejection is claimed here, so the losing side of a race is never an
 *   unhandled rejection; the `await` that races it still sees it.
 *
 * `dispose` is not tidiness: a request-scoped signal outlives every block
 * under it, so a listener left behind accumulates one per run.
 */
export function harnessAbortRace(
  signal: AbortSignal | undefined,
  abortError: (reason: unknown) => Error,
): { promise: Promise<never>; dispose: () => void } {
  if (signal === undefined) {
    return { promise: new Promise<never>(() => {}), dispose: () => {} };
  }
  if (signal.aborted) {
    const rejected = Promise.reject(abortError(signal.reason));
    rejected.catch(() => {});
    return { promise: rejected, dispose: () => {} };
  }
  let onAbort: () => void = () => {};
  const promise = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(abortError(signal.reason));
    signal.addEventListener("abort", onAbort, { once: true });
  });
  promise.catch(() => {});
  return { promise, dispose: () => signal.removeEventListener("abort", onAbort) };
}
