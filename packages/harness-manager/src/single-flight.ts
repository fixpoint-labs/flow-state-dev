/**
 * One read in flight per key: a caller asking for what is already being read
 * shares that read's answer instead of starting another. For a view polled
 * while a run works, so overlapping polls of one checkout don't stack up.
 */

/**
 * A function that runs `read` once per key at a time: while a read of `key`
 * is in flight, a call with the same key gets that read's promise. Once it
 * settles, the next call reads afresh. Nothing is cached past the read.
 */
export function singleFlight<T>(): (key: string, read: () => Promise<T>) => Promise<T> {
  const inFlight = new Map<string, Promise<T>>();
  return (key, read) => {
    const running = inFlight.get(key);
    if (running !== undefined) return running;
    const started = read().finally(() => inFlight.delete(key));
    inFlight.set(key, started);
    return started;
  };
}
