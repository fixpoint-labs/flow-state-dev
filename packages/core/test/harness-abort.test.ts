/**
 * How every harness stops: the `AbortError` at the root of a stop's `cause`
 * chain carries the stop's reason, and the race against the signal settles the
 * moment it fires — including a signal that fired before the race was armed,
 * which a listener alone would wait on forever.
 */
import { describe, expect, it } from "vitest";
import { harnessAbortRace, harnessStopCause } from "../src/harness";
import { isAbortLike } from "../src/errors/abort";

class Stopped extends Error {
  constructor(readonly reason: unknown) {
    super("stopped");
  }
}

describe("harnessStopCause", () => {
  it("is an AbortError carrying the reason's message, so isAbortLike reads the chain as a stop", () => {
    const cause = harnessStopCause(new Error("deadline"));
    expect(cause.name).toBe("AbortError");
    expect(cause.message).toBe("deadline");
    expect(isAbortLike(new Error("wrapped", { cause }))).toBe(true);
    expect(harnessStopCause("by hand").message).toBe("by hand");
  });

  it("falls back to the platform's wording when the reason says nothing", () => {
    expect(harnessStopCause(undefined).message).toBe("This operation was aborted.");
    expect(harnessStopCause("").message).toBe("This operation was aborted.");
    expect(harnessStopCause({ why: "x" }).message).toBe("This operation was aborted.");
  });
});

describe("harnessAbortRace", () => {
  it("never settles without a signal", async () => {
    const race = harnessAbortRace(undefined, (r) => new Stopped(r));
    const winner = await Promise.race([race.promise.then(() => "race", () => "race"), Promise.resolve("other")]);
    expect(winner).toBe("other");
    race.dispose();
  });

  it("rejects with the caller's error when the signal fires, carrying its reason", async () => {
    const controller = new AbortController();
    const race = harnessAbortRace(controller.signal, (r) => new Stopped(r));
    controller.abort("deadline");
    await expect(race.promise).rejects.toMatchObject({ reason: "deadline" });
  });

  it("rejects at once for a signal that already fired", async () => {
    const controller = new AbortController();
    controller.abort("early");
    const race = harnessAbortRace(controller.signal, (r) => new Stopped(r));
    await expect(race.promise).rejects.toBeInstanceOf(Stopped);
  });

  it("claims its rejection, so a race nobody awaits is not an unhandled rejection", async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (reason: unknown) => unhandled.push(reason);
    process.on("unhandledRejection", onUnhandled);
    try {
      const controller = new AbortController();
      harnessAbortRace(controller.signal, (r) => new Stopped(r));
      controller.abort();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(unhandled).toEqual([]);
    } finally {
      process.off("unhandledRejection", onUnhandled);
    }
  });

  it("dispose removes the listener, so a signal that outlives the race leaves none behind", () => {
    const controller = new AbortController();
    let made = 0;
    const race = harnessAbortRace(controller.signal, (r) => {
      made += 1;
      return new Stopped(r);
    });
    race.dispose();
    controller.abort();
    expect(made).toBe(0);
  });
});
