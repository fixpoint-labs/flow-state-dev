/**
 * `search` gives up after its own limit on every provider (60s by default,
 * `timeoutMs` to change it, `false` for none), with an error that names the
 * tool and the limit, and a person's stop reaches the provider's request.
 * Providers on plain HTTP get the signal; one on a vendor SDK that takes none
 * is still raced, so it can't hold the turn either.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { isAbortLike } from "@flow-state-dev/core";
import { runForTest } from "@flow-state-dev/testing";
import { search } from "../../src/search";

// A vendor SDK that takes no signal and never answers.
vi.mock("@tavily/core", () => ({
  tavily: () => ({ search: () => new Promise<never>(() => {}) }),
}));

const QUERY = { query: "q", maxResults: 5, topic: "general" as const };
const originalFetch = globalThis.fetch;
const signals: Array<AbortSignal | undefined> = [];

/** A search API that holds the request open until its signal aborts. */
function hangingService() {
  globalThis.fetch = vi.fn((_url: unknown, init?: RequestInit) => {
    signals.push(init?.signal ?? undefined);
    return new Promise<Response>((_resolve, reject) =>
      init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)),
    );
  }) as typeof globalThis.fetch;
}

beforeEach(() => {
  signals.length = 0;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
});

describe("search's time limit", () => {
  it("ends a hung search after 60s, aborting the request, naming the tool and the limit", async () => {
    vi.useFakeTimers();
    hangingService();

    const settled = runForTest(search({ provider: "brave", keys: { brave: "k" } }), QUERY, {} as never).catch(
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(60_000);
    const error = await settled;

    expect((error as Error).message).toBe('tool "search" timed out after 60s');
    expect(signals[0]?.aborted).toBe(true);
  });

  /** Each provider on plain HTTP must carry the stop to its request, not just let the caller go. */
  it.each(["brave", "serper", "parallel", "perplexity", "perplexity-sonar"] as const)(
    "hands a person's stop to %s's request, as a cancel",
    async (provider) => {
      hangingService();
      const person = new AbortController();

      const settled = runForTest(search({ provider, keys: { [provider]: "k" } }), QUERY, { signal: person.signal } as never).catch(
        (error: unknown) => error,
      );
      await vi.waitFor(() => expect(signals).toHaveLength(1));
      person.abort();
      const error = await settled;

      expect(signals[0]?.aborted).toBe(true);
      expect(isAbortLike(error)).toBe(true);
    },
  );

  it("ends a vendor SDK's search that takes no signal at the tool's own limit", async () => {
    vi.useFakeTimers();

    const settled = runForTest(search({ provider: "tavily", keys: { tavily: "k" }, timeoutMs: 5_000 }), QUERY, {} as never).catch(
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(5_000);

    expect(((await settled) as Error).message).toBe('tool "search" timed out after 5s');
  });

  it("sets no limit for false", async () => {
    vi.useFakeTimers();
    hangingService();

    void runForTest(search({ provider: "brave", keys: { brave: "k" }, timeoutMs: false }), QUERY, {} as never).catch(() => {});
    await vi.advanceTimersByTimeAsync(10 * 60_000);

    expect(signals).toHaveLength(1);
    expect(signals[0]).toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
