/**
 * Bound a promise with a deadline, without leaking the timer.
 *
 * The naive form of this — `Promise.race([promise, rejectAfter(ms)])` — leaves
 * a pending timer behind every time the bounded work wins the race. Harmless
 * once; on a hot path or a long-lived dispatcher the handles accumulate and
 * hold the event loop open past a shutdown that is otherwise finished. Every
 * settle path here clears the timer, which is why this is one helper rather
 * than an inline race per call site.
 *
 * `untilAborted` has no deadline: it stops waiting when a signal aborts.
 * `withTimeout` only stops waiting. `withDeadline` also tells the work to stop:
 * it joins the caller's signal with the deadline and aborts it when the time is up.
 */

import { toError } from "@flow-state-dev/contracts/helpers/to-error";

/** Default rejection: `"<label> timed out after <ms>ms"`. */
function defaultTimeoutError(label: string, timeoutMs: number): Error {
  return new Error(`${label} timed out after ${timeoutMs}ms`);
}

/**
 * Resolve `promise`, or reject once `timeoutMs` elapses.
 *
 * The bounded work is **not** cancelled — nothing here can cancel a promise
 * somebody else handed us. What a timeout buys is that the *caller* stops
 * waiting. Pair it with an `AbortSignal` when the work itself is cancellable.
 *
 * @param promise    The work to bound.
 * @param timeoutMs  The deadline. `undefined`, `Infinity` or `<= 0` means "no deadline" —
 *                   `promise` is returned untouched and no timer is created.
 * @param label      Names the bounded work in the rejection message.
 * @param onTimeout  Builds the rejection. Override it when a caller needs its
 *                   own error type — a timeout that must be classified rather
 *                   than just reported. Defaults to a plain `Error`.
 */
export function withTimeout<TValue>(
  promise: Promise<TValue>,
  timeoutMs: number | undefined,
  label: string,
  onTimeout: (label: string, timeoutMs: number) => Error = defaultTimeoutError
): Promise<TValue> {
  // `Infinity` is not defensive padding. It is this repo's no-deadline
  // sentinel (`engine/stores/scope-lock.ts` disables on exactly these three),
  // and Node inverts it: `setTimeout(fn, Infinity)` warns
  // `TimeoutOverflowWarning` and coerces the duration to 1ms — so without this
  // the value meaning "never" would reject at once.
  if (timeoutMs === undefined || timeoutMs === Infinity || timeoutMs <= 0) {
    return promise;
  }

  return new Promise<TValue>((resolve, reject) => {
    const timeout = setTimeout(() => {
      // The factory is caller code, and a throw here does not reach the
      // executor — it is an uncaught exception inside a timer callback, which
      // by default kills the process while leaving this promise pending for
      // ever. `never` is assignable to `Error`, so a factory that only throws
      // satisfies the signature and the compiler says nothing.
      try {
        reject(onTimeout(label, timeoutMs));
      } catch (factoryError) {
        reject(
          toError(factoryError, `${label} timed out after ${timeoutMs}ms, and its error factory threw`),
        );
      }
    }, timeoutMs);

    promise
      .then((value) => {
        clearTimeout(timeout);
        resolve(value);
      })
      .catch((error) => {
        clearTimeout(timeout);
        reject(error);
      });
  });
}

/** Options for {@link withDeadline}. */
export interface WithDeadlineOptions {
  /** A person's stop (the run's signal). Joined with the deadline; when it aborts first, it wins. */
  signal?: AbortSignal;
  /**
   * The limit in milliseconds. `false`, `undefined`, `Infinity` or `<= 0` means none: `run`
   * gets `signal` as it is and no timer is armed.
   */
  timeoutMs?: number | false;
  /** Names the bounded work in the timeout's message, such as `tool "search"`. */
  label: string;
  /**
   * Builds the timeout error from its message (`<label> timed out after <n>`), for a
   * caller whose failures carry their own type or retry flag. Default: an `Error`
   * named `TimeoutError`.
   */
  onTimeout?: (message: string) => Error;
}

/** A limit's length as the timeout message says it: `1s`, `1.5s`, `60s`, `5m`. */
function formatDeadline(timeoutMs: number): string {
  if (timeoutMs > 60_000 && timeoutMs % 60_000 === 0) return `${timeoutMs / 60_000}m`;
  return `${timeoutMs / 1000}s`;
}

function defaultDeadlineError(message: string): Error {
  const error = new Error(message);
  error.name = "TimeoutError";
  return error;
}

/**
 * Run `run` with the person's stop joined to a deadline: the one way FSD bounds a
 * call that can hang (a tool attempt, an MCP request, a hosted fetch or search).
 *
 * At the deadline the signal handed to `run` aborts with the timeout error and the
 * returned promise rejects with it, so work that reads its signal stops, and work
 * that ignores it no longer holds the caller. The error says
 * `<label> timed out after <n>` and is never abort-like (`isAbortLike`). A person's
 * stop wins: the promise rejects at once with the stop's own reason, which keeps
 * reading as a cancel, and with a limit set, a stop that came first means `run` is
 * not called. With no limit, `run` is called as is with the given signal. Every
 * settle path disarms the timer and the stop listener.
 *
 * @param run The work, given the joined signal (`undefined` only with no limit and no stop).
 * @param options The stop, the limit, the label and an optional error factory.
 * @returns What `run` resolved to, if it settled first.
 */
export function withDeadline<TValue>(
  run: (signal: AbortSignal | undefined) => Promise<TValue>,
  options: WithDeadlineOptions,
): Promise<TValue> {
  const { signal: given, timeoutMs, label, onTimeout = defaultDeadlineError } = options;
  // `Infinity` for the same reason as `withTimeout`: Node turns it into 1ms.
  if (timeoutMs === undefined || timeoutMs === false || timeoutMs === Infinity || timeoutMs <= 0) {
    return run(given);
  }
  if (given?.aborted === true) return Promise.reject(given.reason);

  const deadline = new AbortController();
  const joined = given === undefined ? deadline.signal : AbortSignal.any([given, deadline.signal]);
  return new Promise<TValue>((resolve, reject) => {
    const settle = (finish: () => void) => {
      clearTimeout(timer);
      given?.removeEventListener("abort", onStop);
      finish();
    };
    const onStop = () => settle(() => reject(given!.reason));
    const timer = setTimeout(() => {
      const message = `${label} timed out after ${formatDeadline(timeoutMs)}`;
      let error: Error;
      try {
        error = onTimeout(message);
      } catch (factoryError) {
        error = toError(factoryError, `${message}, and its error factory threw`);
      }
      deadline.abort(error);
      settle(() => reject(error));
    }, timeoutMs);
    given?.addEventListener("abort", onStop, { once: true });
    let work: Promise<TValue>;
    try {
      work = run(joined);
    } catch (error) {
      settle(() => reject(error));
      return;
    }
    work.then(
      (value) => settle(() => resolve(value)),
      (error: unknown) => settle(() => reject(error)),
    );
  });
}

/**
 * `work`, or a rejection with the signal's reason once `signal` aborts, whichever
 * comes first. For work that may ignore its signal; `work` itself is not stopped.
 */
export function untilAborted<TValue>(work: Promise<TValue>, signal: AbortSignal | undefined): Promise<TValue> {
  if (signal === undefined) return work;
  return new Promise<TValue>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    // `work` is observed even when the signal already aborted, so its later rejection is never unhandled.
    work.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
    if (signal.aborted) onAbort();
    else signal.addEventListener("abort", onAbort, { once: true });
  });
}
