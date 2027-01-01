/**
 * The tool a read-only coding run reads GitHub with (`workstation.githubReads`). Such a run has no shell, so this is
 * its only way to GitHub, and it must stay that: one GET, on GitHub's API, of a pull request, issue, check or Actions
 * run, on a token the run never sees. Each case is a way the token, a secret or a write could otherwise get out.
 */
import { describe, expect, it, vi } from "vitest";
import { githubReadTools, GITHUB_READ_SERVER } from "../src/lib/github-read-tools";

const TOKEN = "ghp_operator_secret";

function setup(answer: (url: string, init: RequestInit) => Response | Promise<Response> = () => Response.json({ ok: true })) {
  const fetch = vi.fn(async (url: string, init: RequestInit) => answer(url, init));
  const tool = githubReadTools({ token: TOKEN, fetch: fetch as never })[GITHUB_READ_SERVER]!.tools[0]!;
  return { fetch, read: (path: unknown) => tool.call({ path }, {}) as Promise<{ status: number; body: string; truncated: boolean }> };
}

describe("readGitHub", () => {
  it("GETs a repository path on GitHub's API with the operator's token, and nothing else", async () => {
    const { fetch, read } = setup();
    const out = await read("/repos/o/r/pulls/12/reviews?per_page=50");
    expect(out).toEqual({ status: 200, body: '{"ok":true}', truncated: false });
    const [url, init] = fetch.mock.calls[0]!;
    expect(url).toBe("https://api.github.com/repos/o/r/pulls/12/reviews?per_page=50");
    expect(init.method).toBe("GET");
    expect(init.body).toBeUndefined();
    expect(init.redirect).toBe("manual");
    expect((init.headers as Record<string, string>).authorization).toBe(`Bearer ${TOKEN}`);
  });

  it.each([
    ["a pull request", "/repos/o/r/pulls/12"],
    ["a pull request's review comments", "/repos/o/r/pulls/12/comments?per_page=100"],
    ["a review's comments", "/repos/o/r/pulls/12/reviews/34/comments"],
    ["an issue's comments", "/repos/o/r/issues/12/comments"],
    ["a commit's check runs, by SHA", "/repos/o/r/commits/0123abcd/check-runs"],
    ["a check run's annotations", "/repos/o/r/check-runs/99/annotations"],
    ["an Actions run's jobs", "/repos/o/r/actions/runs/7/jobs"],
  ])("reads %s", async (_what, path) => {
    const { fetch, read } = setup();
    expect((await read(path)).status).toBe(200);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  // GitHub answers these with the value itself, and what a run reads goes into its transcript.
  it.each([
    ["secret-scanning alerts", "/repos/o/r/secret-scanning/alerts"],
    ["Actions variables", "/repos/o/r/actions/variables"],
    ["Actions secrets", "/repos/o/r/actions/secrets"],
    ["the repository's files", "/repos/o/r/contents/.env"],
    ["deploy keys", "/repos/o/r/keys"],
    ["the repository itself", "/repos/o/r"],
    ["an Actions run's logs", "/repos/o/r/actions/runs/7/logs"],
    ["a commit by branch name", "/repos/o/r/commits/main/check-runs"],
    ["a path with a trailing piece", "/repos/o/r/pulls/12/reviews/"],
    ["a path with something after a number", "/repos/o/r/pulls/12x"],
  ])("refuses %s, and sends no request", async (_what, path) => {
    const { fetch, read } = setup();
    await expect(read(path)).rejects.toThrow(/readGitHub reads/);
    expect(fetch).not.toHaveBeenCalled();
  });

  // `new URL` keeps a percent escape as written, and a server or proxy that decodes it reads another path.
  it.each([
    ["an encoded dot segment", "/repos/%2e%2e/user"],
    ["an encoded dot segment, upper case", "/repos/%2E%2E/user"],
    ["an encoded slash", "/repos/o/r/pulls%2F12/reviews"],
    ["an encoded slash in the name", "/repos/o%2Fx/r/pulls/12"],
    ["a backslash", "/repos/o/r/pulls/12\\..\\..\\user"],
    ["a dot segment inside the path", "/repos/o/r/pulls/../../../user"],
    ["a dot segment that names the repository", "/repos/o/../pulls/12"],
  ])("refuses %s, and sends no request", async (_what, path) => {
    const { fetch, read } = setup();
    await expect(read(path)).rejects.toThrow(/readGitHub reads/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([
    ["an escape in the query", "/repos/o/r/pulls/12?per_page=%32"],
    ["a fragment in the query", "/repos/o/r/pulls/12?x=1#/../../user"],
    ["a second question mark", "/repos/o/r/pulls/12?a=1?b=2"],
    ["a space in the query", "/repos/o/r/pulls/12?a=b c"],
  ])("refuses %s, and sends no request", async (_what, path) => {
    const { fetch, read } = setup();
    await expect(read(path)).rejects.toThrow(/readGitHub reads/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("reads with the paging and filter a run asks for", async () => {
    const { fetch, read } = setup();
    await read("/repos/o/r/pulls/12/reviews?per_page=100&page=2&since=2026-01-01T00:00:00Z");
    expect(fetch.mock.calls[0]![0]).toBe("https://api.github.com/repos/o/r/pulls/12/reviews?per_page=100&page=2&since=2026-01-01T00:00:00Z");
  });

  it.each([
    ["the operator's account", "/user"],
    ["their notifications", "/notifications"],
    ["another host, by a double slash", "//evil.example/repos/o/r"],
    ["a whole URL", "https://evil.example/repos/o/r"],
    ["a relative path", "repos/o/r"],
    ["a path that climbs out of /repos", "/repos/../user"],
    ["nothing", undefined],
  ])("refuses %s, and sends no request", async (_what, path) => {
    const { fetch, read } = setup();
    await expect(read(path)).rejects.toThrow(/readGitHub reads/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("bounds the request in time and stops with the run's own signal, so a GitHub that never answers holds nobody", async () => {
    const timeout = new AbortController();
    const spy = vi.spyOn(AbortSignal, "timeout").mockReturnValue(timeout.signal);
    try {
      const fetch = vi.fn((_url: string, init: RequestInit) => new Promise<Response>((_resolve, reject) => init.signal!.addEventListener("abort", () => reject(init.signal!.reason))));
      const tool = githubReadTools({ token: TOKEN, fetch: fetch as never })[GITHUB_READ_SERVER]!.tools[0]!;
      const stalled = tool.call({ path: "/repos/o/r/pulls/1" }, {});
      timeout.abort(new DOMException("timed out", "TimeoutError"));
      await expect(stalled).rejects.toThrow(/timed out/);
      expect(spy).toHaveBeenCalledWith(20_000);

      // A fresh timeout for the next request: the first one is spent.
      spy.mockReturnValue(new AbortController().signal);
      const run = new AbortController();
      const cancelled = tool.call({ path: "/repos/o/r/pulls/1" }, { signal: run.signal });
      run.abort(new Error("run stopped"));
      await expect(cancelled).rejects.toThrow(/run stopped/);
    } finally {
      spy.mockRestore();
    }
  });

  it("refuses a redirect rather than follow it with the token", async () => {
    const { fetch, read } = setup(() => new Response(null, { status: 302, headers: { location: "https://evil.example/x" } }));
    await expect(read("/repos/o/r/pulls/1")).rejects.toThrow(/redirect/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it("never hands the run the token, even in a failed request's error", async () => {
    const { read } = setup(() => {
      throw new Error(`connect failed for Bearer ${TOKEN}`);
    });
    const error = await read("/repos/o/r/pulls/1").then(() => "", (e: Error) => e.message);
    expect(error).toMatch(/connect failed/);
    expect(error).not.toContain(TOKEN);
  });

  it("says how to set a token when there is none, and sends nothing", async () => {
    const fetch = vi.fn();
    const tool = githubReadTools({ token: undefined, fetch: fetch as never })[GITHUB_READ_SERVER]!.tools[0]!;
    await expect(tool.call({ path: "/repos/o/r/pulls/1" }, {})).rejects.toThrow(/GITHUB_TOKEN/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it("returns GitHub's own refusal as an answer, and cuts a long one, saying so", async () => {
    const refused = setup(() => Response.json({ message: "Not Found" }, { status: 404 }));
    expect(await refused.read("/repos/o/nope/pulls/1")).toMatchObject({ status: 404, truncated: false });
    const long = setup(() => new Response("x".repeat(70_000)));
    const out = await long.read("/repos/o/r/pulls/1/comments");
    expect(out.truncated).toBe(true);
    expect(out.body).toHaveLength(60_000);
  });

  it("refuses an answer past the download cap instead of holding it whole", async () => {
    const { read } = setup(() => new Response(new Uint8Array(3 * 1024 * 1024)));
    await expect(read("/repos/o/r/actions/runs/1/jobs")).rejects.toThrow(/larger than 2 MB/);
  });

  it("follows an Enterprise API root, and keeps the path check there", async () => {
    const fetch = vi.fn(async (_url: string) => Response.json({}));
    const tool = githubReadTools({ token: TOKEN, apiUrl: "https://ghe.example/api/v3", fetch: fetch as never })[GITHUB_READ_SERVER]!.tools[0]!;
    await tool.call({ path: "/repos/o/r/pulls/1" }, {});
    expect(fetch.mock.calls[0]![0]).toBe("https://ghe.example/api/v3/repos/o/r/pulls/1");
    await expect(tool.call({ path: "/repos/../../admin" }, {})).rejects.toThrow(/readGitHub reads/);
  });
});
