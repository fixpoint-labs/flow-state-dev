import { afterEach, describe, expect, it, vi } from "vitest";
import { untilAborted, withDeadline, withTimeout } from "../src/helpers/with-timeout";
import { isAbortLike } from "../src/errors/abort";

afterEach(() => {
  vi.useRealTimers();
});

describe("withTimeout", () => {
  /**
   * The regression this helper exists to prevent. `withTimeout` runs on every
   * tool call and every settled step, so a timer left armed after the work
   * already won accumulates one handle per call and holds the event loop open
   * past a shutdown that is otherwise finished. Asserted on the timer count
   * rather than on the result, because the result is correct either way — a
   * leak is invisible to any assertion about the returned value.
   */
  it("leaves no timer armed once the work resolves", async () => {
    vi.useFakeTimers();

    await expect(withTimeout(Promise.resolve("done"), 60_000, "work")).resolves.toBe("done");

    expect(vi.getTimerCount()).toBe(0);
  });

  it("leaves no timer armed once the work rejects", async () => {
    vi.useFakeTimers();

    await expect(
      withTimeout(Promise.reject(new Error("boom")), 60_000, "work")
    ).rejects.toThrow("boom");

    expect(vi.getTimerCount()).toBe(0);
  });

  it("rejects with the label and the deadline once the time is up", async () => {
    vi.useFakeTimers();

    const bounded = withTimeout(new Promise<never>(() => {}), 500, "the provider call");
    const assertion = expect(bounded).rejects.toThrow("the provider call timed out after 500ms");
    await vi.advanceTimersByTimeAsync(500);

    await assertion;
  });

  /**
   * No deadline means no timer at all, not a timer with a large delay: callers
   * pass an optional config value straight through, and an unconfigured timeout
   * must not arm anything.
   */
  /**
   * `Infinity` is the third case, and the one with teeth. It is this repo's
   * no-deadline sentinel already — `engine/stores/scope-lock.ts` disables on
   * `undefined`, `Infinity`, or non-positive — so a caller wiring a config
   * value through arrives here expecting the same. Node does the opposite:
   * `setTimeout(fn, Infinity)` warns `TimeoutOverflowWarning` and coerces the
   * duration to **1ms**, so the value meaning "never time out" would reject
   * almost at once.
   */
  it("arms nothing when the deadline is absent, non-positive, or Infinity", async () => {
    vi.useFakeTimers();
    const work = Promise.resolve("done");

    expect(withTimeout(work, undefined, "work")).toBe(work);
    expect(withTimeout(work, 0, "work")).toBe(work);
    expect(withTimeout(work, Infinity, "work")).toBe(work);
    expect(vi.getTimerCount()).toBe(0);
  });

  /**
   * The one reason the error is injectable: a caller that classifies its own
   * failures needs the timeout to arrive as its own error type, not as a plain
   * `Error` it would have to re-derive from the message.
   */
  /**
   * A factory that throws is caller code misbehaving, but the blast radius is
   * out of proportion: the throw happens inside the timer callback, so it is
   * never seen by the executor. Node reports an uncaught exception — which by
   * default kills the process — and the returned promise stays pending for
   * ever. `never` is assignable to `Error`, so a factory that only throws
   * type-checks against this signature.
   */
  it("rejects rather than escaping when the caller's error factory throws", async () => {
    const bounded = withTimeout(new Promise(() => {}), 5, "work", () => {
      throw new Error("factory blew up");
    });

    await expect(bounded).rejects.toThrow("factory blew up");
  });

  it("rejects with the caller's error when one is supplied", async () => {
    vi.useFakeTimers();
    class Refused extends Error {}

    const bounded = withTimeout(
      new Promise<never>(() => {}),
      500,
      "the hook",
      (label, timeoutMs) => new Refused(`${label} did not answer within ${timeoutMs}ms`)
    );
    const assertion = expect(bounded).rejects.toBeInstanceOf(Refused);
    await vi.advanceTimersByTimeAsync(500);

    await assertion;
    await expect(bounded).rejects.toThrow("the hook did not answer within 500ms");
  });
});

describe("withDeadline", () => {
  /**
   * The point of the helper over `withTimeout`: when the limit fires, the work
   * is told to stop, not just abandoned. A tool that reads its signal stops
   * here; one bounded by `withTimeout` alone would run on unseen.
   */
  it("aborts the work's signal at the deadline and rejects naming the work and the limit", async () => {
    vi.useFakeTimers();
    let seen: AbortSignal | undefined;

    const bounded = withDeadline(
      (signal) => {
        seen = signal;
        return new Promise<never>(() => {});
      },
      { timeoutMs: 2_000, label: 'tool "lookup"' },
    );
    const assertion = expect(bounded).rejects.toThrow('tool "lookup" timed out after 2s');
    await vi.advanceTimersByTimeAsync(1_999);
    expect(seen?.aborted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);

    await assertion;
    expect(seen?.aborted).toBe(true);
    expect(isAbortLike(seen?.reason)).toBe(false);
  });

  /**
   * A person's stop and a limit must stay told apart: a stop that read as a
   * timeout would go back to the model as a tool failure to work around,
   * instead of ending the turn as cancelled.
   */
  it("passes a person's stop through as the abort it is, rejects at once, and disarms the deadline", async () => {
    vi.useFakeTimers();
    const person = new AbortController();
    let seen: AbortSignal | undefined;

    const bounded = withDeadline(
      (signal) => {
        seen = signal;
        return new Promise<never>(() => {});
      },
      { signal: person.signal, timeoutMs: 60_000, label: 'tool "lookup"' },
    );
    const settled = bounded.catch((error: unknown) => error);
    person.abort();
    const error = await settled;

    expect(isAbortLike(error)).toBe(true);
    expect(seen?.aborted).toBe(true);
    expect(isAbortLike(seen?.reason)).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  /** The same leak `withTimeout` guards against: a call that succeeded must not leave its limit armed. */
  it("leaves no timer or listener behind once the work resolves", async () => {
    vi.useFakeTimers();
    const person = new AbortController();
    const removed = vi.spyOn(person.signal, "removeEventListener");

    await expect(
      withDeadline(async () => "done", { signal: person.signal, timeoutMs: 60_000, label: "work" }),
    ).resolves.toBe("done");

    expect(vi.getTimerCount()).toBe(0);
    expect(removed).toHaveBeenCalledWith("abort", expect.any(Function));
  });

  /** `false` is the documented "no limit", as a generator's `timeout: false` is. */
  it("hands the work the person's signal untouched and arms nothing when there is no limit", async () => {
    vi.useFakeTimers();
    const person = new AbortController();
    const seen: Array<AbortSignal | undefined> = [];

    await withDeadline(async (signal) => seen.push(signal), { signal: person.signal, timeoutMs: false, label: "work" });
    await withDeadline(async (signal) => seen.push(signal), { signal: person.signal, label: "work" });

    expect(seen).toEqual([person.signal, person.signal]);
    expect(vi.getTimerCount()).toBe(0);
  });

  /** A stop that came before the call must not be outlived by work that ignores it. */
  it("does not start the work when the person already stopped", async () => {
    const person = new AbortController();
    person.abort();
    const run = vi.fn(() => new Promise<never>(() => {}));

    const error = await withDeadline(run, { signal: person.signal, timeoutMs: 60_000, label: "work" }).catch((e: unknown) => e);

    expect(isAbortLike(error)).toBe(true);
    expect(run).not.toHaveBeenCalled();
  });

  /** The model reads the limit's length: whole seconds up to a minute, whole minutes past it. */
  it.each([
    [1_000, "1s"],
    [1_500, "1.5s"],
    [60_000, "60s"],
    [300_000, "5m"],
  ])("says a %dms limit as %s", async (timeoutMs, said) => {
    vi.useFakeTimers();
    const bounded = withDeadline(() => new Promise<never>(() => {}), { timeoutMs, label: 'tool "x"' });
    const assertion = expect(bounded).rejects.toThrow(`tool "x" timed out after ${said}`);
    await vi.advanceTimersByTimeAsync(timeoutMs);
    await assertion;
  });

  /** A caller whose failures carry their own type gets the timeout as that type, at the abort and the rejection alike. */
  it("builds the timeout from the caller's factory, for the signal's reason and the rejection", async () => {
    vi.useFakeTimers();
    class NotRetried extends Error {}
    let seen: AbortSignal | undefined;

    const bounded = withDeadline(
      (signal) => {
        seen = signal;
        return new Promise<never>(() => {});
      },
      { timeoutMs: 1_000, label: 'tool "x"', onTimeout: (message) => new NotRetried(message) },
    );
    const settled = bounded.catch((e: unknown) => e);
    await vi.advanceTimersByTimeAsync(1_000);
    const error = await settled;

    expect(error).toBeInstanceOf(NotRetried);
    expect((error as Error).message).toBe('tool "x" timed out after 1s');
    expect(seen?.reason).toBe(error);
  });
});

describe("untilAborted", () => {
  it("stops waiting with the signal's reason, though the work never settles", async () => {
    const stop = new AbortController();
    const waited = untilAborted(new Promise(() => undefined), stop.signal);
    stop.abort(new Error("stopped"));
    await expect(waited).rejects.toThrow("stopped");
  });

  it("gives the work's own answer when the signal stays quiet, and lets go of the signal", async () => {
    const { signal } = new AbortController();
    const removed = vi.spyOn(signal, "removeEventListener");
    await expect(untilAborted(Promise.resolve("done"), signal)).resolves.toBe("done");
    await expect(untilAborted(Promise.reject(new Error("failed")), signal)).rejects.toThrow("failed");
    expect(removed).toHaveBeenCalledTimes(2);
  });

  it("leaves no unhandled rejection when the signal had aborted before the work failed", async () => {
    const unhandled = vi.fn();
    process.on("unhandledRejection", unhandled);
    try {
      let fail!: (error: Error) => void;
      const work = new Promise<never>((_, reject) => (fail = reject));
      await expect(untilAborted(work, AbortSignal.abort(new Error("stopped")))).rejects.toThrow("stopped");
      fail(new Error("failed later"));
      await new Promise((resolve) => setTimeout(resolve, 0));
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off("unhandledRejection", unhandled);
    }
  });
});
