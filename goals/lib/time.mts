/** Waiting in goal scripts. */

/** Resolves after `ms` milliseconds. */
export const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/** Read `probe` every second until it answers truthy or `ms` runs out: its answer, or `undefined`. A probe that throws reads as no answer. */
export async function waitFor<T>(probe: () => Promise<T | undefined>, ms: number): Promise<T | undefined> {
  for (const until = Date.now() + ms; Date.now() < until; await sleep(1_000)) {
    const value = await probe().catch(() => undefined);
    if (value) return value;
  }
  return undefined;
}
