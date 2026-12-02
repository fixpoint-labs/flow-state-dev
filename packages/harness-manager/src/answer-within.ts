/**
 * A bounded ask of host code: one call that always settles, within a time
 * limit, with an answer — never a throw.
 */

/**
 * Run `ask` with an abort signal and settle on its answer, on `onError`'s for a
 * throw or rejection, or on `onTimeout`'s once `timeoutMs` passes (the signal
 * is aborted then).
 */
export async function answerWithin<T>(
  ask: (options: { signal: AbortSignal }) => T | Promise<T>,
  timeoutMs: number,
  onTimeout: () => T,
  onError: (error: unknown) => T,
): Promise<T> {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<T>((resolve) => {
    timer = setTimeout(() => {
      controller.abort();
      resolve(onTimeout());
    }, timeoutMs);
  });
  try {
    return await Promise.race([
      Promise.resolve()
        .then(() => ask({ signal: controller.signal }))
        .catch(onError),
      late,
    ]);
  } finally {
    clearTimeout(timer);
  }
}
