/**
 * `fetch` that asks again when a read is dropped on the way, or a gateway answers for the server: a run
 * that waits an hour on GitHub makes hundreds, and one 503 says nothing about the product. Reads only: a
 * write that failed may have landed. Each retry is told, so a run that needed one says so.
 */
import { sleep } from "./time.mts";

const WAITS_MS = [1_000, 3_000, 9_000, 27_000];
const GATEWAY = new Set([502, 503, 504]);

export const patientFetch = (dropped: (what: string) => void): typeof fetch => async (input, init) => {
  const waits = (init?.method ?? "GET") === "GET" ? WAITS_MS : [];
  for (let tried = 0; ; tried += 1) {
    const last = tried === waits.length || init?.signal?.aborted === true;
    let why: string;
    try {
      const res = await fetch(input, init);
      if (last || !GATEWAY.has(res.status)) return res;
      await res.body?.cancel();
      why = String(res.status);
    } catch (error) {
      if (last) throw error;
      const { message, cause } = error as Error & { cause?: { code?: string } };
      why = `${message} (${cause?.code ?? "no code"})`;
    }
    dropped(`${new URL(String(input)).pathname}: ${why}`);
    await sleep(waits[tried]!);
  }
};
