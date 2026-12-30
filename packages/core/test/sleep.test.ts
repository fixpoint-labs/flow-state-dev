import { describe, expect, it } from "vitest";
import { sleep } from "../src/helpers/sleep";

// A poll loop checks the signal itself after the sleep, so its sleep must
// resolve on abort; a retry must stop with the abort, so its sleep rejects.
describe("sleep", () => {
  it("resolves on abort by default, without waiting the delay out", async () => {
    const controller = new AbortController();
    const started = Date.now();
    const done = sleep(60_000, controller.signal);
    controller.abort();
    await expect(done).resolves.toBeUndefined();
    expect(Date.now() - started).toBeLessThan(1_000);
  });

  it("rejects with what onAbort returns, for a signal that already aborted", async () => {
    const controller = new AbortController();
    controller.abort(new Error("stop"));
    await expect(sleep(60_000, controller.signal, { onAbort: (reason) => reason })).rejects.toThrow("stop");
  });

  it("resolves after the delay when nothing aborts", async () => {
    await expect(sleep(5, new AbortController().signal, { onAbort: () => new Error("never") })).resolves.toBeUndefined();
  });
});
