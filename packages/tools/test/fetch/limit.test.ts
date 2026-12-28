/**
 * `fetch` gives up after its own limit on every provider (30s by default,
 * `timeoutMs` to change it, `false` for none), and a person's stop reaches the
 * request. The failure keeps fetch's documented shape, a retryable
 * `fetch_transport_error` with `errorType: "timeout"`, and names the tool and
 * the limit. The network is stubbed: a service that accepts the request and
 * never answers until its signal aborts.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FlowError, isAbortLike } from "@flow-state-dev/core";
import { runForTest } from "@flow-state-dev/testing";
import { fetch } from "../../src/fetch";

// A vendor SDK that takes no signal and never answers: only the tool's own race can end it.
vi.mock("@mendable/firecrawl-js", () => ({
  default: vi.fn().mockImplementation(() => ({ scrapeUrl: () => new Promise<never>(() => {}) })),
}));

const originalFetch = globalThis.fetch;
const signals: Array<AbortSignal | undefined> = [];

/** A service that holds the request open until its signal aborts. */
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
  delete process.env.FIRECRAWL_API_KEY;
  delete process.env.JINA_API_KEY;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
  vi.useRealTimers();
});

describe("fetch's time limit", () => {
  it("ends a hosted provider's hung request after 30s, aborting it, as a retryable timeout naming the tool and the limit", async () => {
    vi.useFakeTimers();
    hangingService();

    const settled = runForTest(fetch({ provider: "jina" }), { url: "https://slow.example/" }, {} as never).catch(
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(30_000);
    const error = await settled;

    expect(FlowError.isInstance(error)).toBe(true);
    expect(error).toMatchObject({ code: "fetch_transport_error", retryable: true, details: { errorType: "timeout" } });
    expect((error as Error).message).toContain('tool "fetch" timed out after 30s');
    expect(signals[0]?.aborted).toBe(true);
  });

  /** The deadline covers reading the page too: headers that arrive in time, then a body that never ends, still fail at the limit. */
  it("ends a Jina response whose body never finishes at the tool's own limit", async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn(async (_url: unknown, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return { ok: true, status: 200, json: () => new Promise<never>(() => {}) } as unknown as Response;
    }) as typeof globalThis.fetch;

    const settled = runForTest(fetch({ provider: "jina", timeoutMs: 5_000 }), { url: "https://slow.example/" }, {} as never).catch(
      (error: unknown) => error,
    );
    await vi.advanceTimersByTimeAsync(5_000);
    const error = await settled;

    expect((error as Error).message).toContain('tool "fetch" timed out after 5s');
    expect(signals[0]?.aborted).toBe(true);
  });

  /** A person's stop reaches a hosted provider's request, and reads as a cancel, not as a timeout. */
  it("hands a person's stop to Jina's request", async () => {
    hangingService();
    const person = new AbortController();

    const settled = runForTest(fetch({ provider: "jina" }), { url: "https://slow.example/" }, { signal: person.signal } as never).catch(
      (error: unknown) => error,
    );
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    person.abort();
    const error = await settled;

    expect(signals[0]?.aborted).toBe(true);
    expect(isAbortLike(error)).toBe(true);
  });

  /**
   * A limit raised for a slow host must hold on the built-in provider too: its
   * own 30-second deadline must not cut the fetch first.
   */
  it("lets a built-in fetch run past 30s when the tool's limit is longer, and sets none for false", async () => {
    vi.useFakeTimers();
    globalThis.fetch = vi.fn((_url: unknown, init?: RequestInit) => {
      signals.push(init?.signal ?? undefined);
      return new Promise<Response>((resolve, reject) => {
        const answer = setTimeout(() => resolve(new Response("<p>Slow page</p>", { status: 200 })), 35_000);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(answer);
          reject(init.signal!.reason);
        });
      });
    }) as typeof globalThis.fetch;

    const raised = runForTest(fetch({ provider: "builtin", timeoutMs: 45_000 }), { url: "https://slow.example/" }, {} as never);
    const none = runForTest(fetch({ provider: "builtin", timeoutMs: false }), { url: "https://slow.example/" }, {} as never);
    await vi.advanceTimersByTimeAsync(35_000);

    await expect(raised).resolves.toMatchObject({ source: "builtin", metadata: { statusCode: 200 } });
    await expect(none).resolves.toMatchObject({ source: "builtin", metadata: { statusCode: 200 } });
    expect(vi.getTimerCount()).toBe(0);
  });

  it("ends a Firecrawl scrape that ignores its signal at the limit", async () => {
    vi.useFakeTimers();

    const settled = runForTest(
      fetch({ provider: "firecrawl", keys: { firecrawl: "fc-key" }, timeoutMs: 10_000 }),
      { url: "https://slow.example/" },
      {} as never,
    ).catch((error: unknown) => error);
    await vi.advanceTimersByTimeAsync(10_000);
    const error = await settled;

    expect((error as Error).message).toContain('tool "fetch" timed out after 10s');
    expect(error).toMatchObject({ details: { errorType: "timeout" } });
  });
});
