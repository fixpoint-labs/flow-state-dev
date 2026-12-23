// @vitest-environment happy-dom
/**
 * `useClient` hands a component the client its hooks already call through, so
 * a call no hook covers acts as the same user, over the same transport, and
 * opens no second connection.
 */
import { afterEach, describe, expect, it } from "vitest";
import { cleanup, renderHook } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import { FlowProvider, useClient } from "../src";

afterEach(cleanup);

describe("useClient", () => {
  const under = (userId: string, fetcher: typeof fetch) => ({ children }: { children?: ReactNode }) =>
    createElement(FlowProvider, { userId, baseUrl: "https://api.test", fetcher, children });

  it("acts as the provider's user, through the provider's fetch", async () => {
    const asked: string[] = [];
    const fetcher = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return new Response(JSON.stringify({ sessions: [] }), { status: 200, headers: { "content-type": "application/json" } });
    }) as typeof fetch;
    const { result } = renderHook(() => useClient(), { wrapper: under("u1", fetcher) });
    expect(result.current.userId).toBe("u1");
    await result.current.sessions.list({ userId: "u1" });
    expect(asked).toEqual([expect.stringMatching(/^https:\/\/api\.test\/api\/flows\/sessions\?/)]);
  });

  it("is one client for every component under a provider, and from one render to the next", () => {
    const { result, rerender } = renderHook(() => [useClient(), useClient()], { wrapper: under("u1", fetch) });
    const [first, second] = result.current;
    expect(second).toBe(first);
    rerender();
    expect(result.current[0]).toBe(first);
  });
});
