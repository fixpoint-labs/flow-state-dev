/**
 * `githubRequest`: the one way a GitHub call is made, so the timeout and the token's redaction are one policy for
 * the provider's reads and Workstation's read tool.
 */
import { describe, expect, it, vi } from "vitest";
import { GITHUB_TIMEOUT_MS, githubRequest } from "../src/request";

const TOKEN = "ghp_secret_token";

describe("githubRequest", () => {
  it("sends GitHub's headers on the bearer, a GET without a body and a POST with one", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    await githubRequest({ url: "https://api.github.com/user", token: TOKEN, fetch: fetch as never });
    await githubRequest({ url: "https://api.github.com/graphql", token: TOKEN, body: { query: "q" }, headers: { "content-type": "application/json" }, fetch: fetch as never });
    const [get, post] = fetch.mock.calls.map((call) => call[1]);
    expect(get).toMatchObject({ headers: { authorization: `Bearer ${TOKEN}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" } });
    expect(get!.method).toBe("GET");
    expect(get!.body).toBeUndefined();
    expect(post).toMatchObject({ method: "POST", body: '{"query":"q"}', headers: { "content-type": "application/json" } });
  });

  it("always sends the token it redacts, whatever headers the caller names", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    await githubRequest({ url: "https://api.github.com/a", token: TOKEN, headers: { authorization: "Bearer someone-else", accept: "text/plain" }, fetch: fetch as never });
    expect(fetch.mock.calls[0]![1].headers).toMatchObject({ authorization: `Bearer ${TOKEN}`, accept: "text/plain" });
  });

  it("asks for a redirect to be handed back only when told to", async () => {
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response("{}"));
    await githubRequest({ url: "https://api.github.com/a", token: TOKEN, fetch: fetch as never });
    await githubRequest({ url: "https://api.github.com/a", token: TOKEN, redirect: "manual", fetch: fetch as never });
    expect(fetch.mock.calls[0]![1].redirect).toBeUndefined();
    expect(fetch.mock.calls[1]![1].redirect).toBe("manual");
  });

  it("ends a request that runs past the timeout, and one the caller stops", async () => {
    const timeout = new AbortController();
    const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    try {
      const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason))));
      const stalled = githubRequest({ url: "https://api.github.com/a", token: TOKEN, fetch: fetch as never });
      timeout.abort(new DOMException("timed out", "TimeoutError"));
      await expect(stalled).rejects.toThrow(/timed out/);
      expect(spy).toHaveBeenCalledWith(GITHUB_TIMEOUT_MS);
      // A fresh timeout for the next request: the first one is spent.
      spy.mockReturnValue(new AbortController().signal);
      const caller = new AbortController();
      const stopped = githubRequest({ url: "https://api.github.com/a", token: TOKEN, signal: caller.signal, fetch: fetch as never });
      caller.abort(new Error("stopped by the run"));
      await expect(stopped).rejects.toThrow(/stopped by the run/);
    } finally {
      spy.mockRestore();
    }
  });

  it("keeps the token out of a failed request's error, and the error's name", async () => {
    const fetch = async () => {
      throw new TypeError(`fetch failed: Authorization: Bearer ${TOKEN}`);
    };
    const error = await githubRequest({ url: "https://api.github.com/a", token: TOKEN, fetch: fetch as never }).then(() => undefined, (e: Error) => e);
    expect(error?.message).toContain("fetch failed");
    expect(error?.message).not.toContain(TOKEN);
    expect(error?.name).toBe("TypeError");
  });
});
