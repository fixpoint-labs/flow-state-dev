/**
 * `fetch` that asks again when a read is dropped on the way or a gateway answers for the server: a
 * run waits an hour on GitHub, and one 503 says nothing about the product. Reads only: a write that
 * failed may have landed. Every drop is told, so a run that needed this says so.
 *
 * `run.mts` and `host.mts` share it; it is copied beside the host. Plain types only: Node strips them.
 */
const WAITS_MS = [1_000, 3_000, 9_000, 27_000];
const GATEWAY = new Set([502, 503, 504]);

export const patientFetch = (dropped: (what: string) => void, waits: number[] = WAITS_MS): typeof fetch => async (input, init) => {
  const read = (init?.method ?? "GET") === "GET";
  for (let tried = 0; ; tried++) {
    const last = !read || tried === waits.length || init?.signal?.aborted === true;
    let why: string;
    try {
      const res = await fetch(input, init);
      if (last || !GATEWAY.has(res.status)) return res;
      await res.body?.cancel();
      why = String(res.status);
    } catch (error) {
      if (last) throw error;
      const { message, cause } = error as Error & { cause?: { code?: string; message?: string } };
      why = `${message} (${cause?.code ?? cause?.message ?? "no cause"})`;
    }
    const { origin, pathname } = new URL(String(input));
    dropped(`${origin}${pathname}: ${why}`);
    await new Promise((resolve) => setTimeout(resolve, waits[tried]));
  }
};
