/**
 * GitHub's read-only API tools: they read as the operator, can only read, and never
 * let the token reach anywhere but GitHub or back to the model.
 */
import { afterEach, describe, expect, it, vi } from "vitest";
import { testBlock } from "@flow-state-dev/testing";
import { githubReadTools, REVIEW_THREADS_QUERY } from "../src/read-tools";

const TOKEN = "ghp_operator_secret";

afterEach(() => {
  vi.useRealTimers();
});

/** What a tool's run failed with: `testBlock` hands a failure back on the result. */
const failure = async (run: Promise<{ error: Error | null }>) => String((await run).error?.message);

interface Sent {
  url: string;
  method: string;
  redirect?: RequestRedirect;
  headers: Headers;
  body?: string;
}

/** A GitHub that records each request and answers `answer`. */
function github(answer: (sent: Sent) => Response = () => new Response("{}", { status: 200 })) {
  const sent: Sent[] = [];
  const fetch = (async (url: string, init?: RequestInit) => {
    const one: Sent = { url, method: init?.method ?? "GET", ...(init?.redirect === undefined ? {} : { redirect: init.redirect }), headers: new Headers(init?.headers), ...(typeof init?.body === "string" ? { body: init.body } : {}) };
    sent.push(one);
    return answer(one);
  }) as typeof globalThis.fetch;
  return { sent, fetch };
}

/** A 4 MB answer in 64 KB chunks, counting how many were pulled: a capped read stops near 2 MB. */
function hugeAnswer() {
  const chunk = new Uint8Array(64 * 1024).fill(120);
  const read = { pulls: 0 };
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      read.pulls += 1;
      if (read.pulls > 64) controller.close();
      else controller.enqueue(chunk);
    },
  });
  return { read, response: () => new Response(body, { status: 200 }) };
}

describe("readGitHub", () => {
  it("GETs the path as JSON with the operator's token, which is what a page fetch never sent", async () => {
    const gh = github(() => new Response(JSON.stringify({ mergeable_state: "dirty", merged_by: null }), { status: 200 }));
    const { readGitHub } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    const result = await testBlock(readGitHub, { input: { path: "/repos/acme/app/pulls/12" } });

    expect(gh.sent).toHaveLength(1);
    expect(gh.sent[0]).toMatchObject({ url: "https://api.github.com/repos/acme/app/pulls/12", method: "GET" });
    expect(gh.sent[0]!.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
    expect(gh.sent[0]!.headers.get("accept")).toBe("application/vnd.github+json");
    expect(result.output).toEqual({ status: 200, body: '{"mergeable_state":"dirty","merged_by":null}', truncated: false });
  });

  // The hourly PR check reads a head's checks, and a merge commit's on main, job by job: both reads keep their query and say each conclusion.
  it("reads a commit's check runs and its statuses, each with its own conclusion", async () => {
    const gh = github((sent) =>
      sent.url.includes("/check-runs")
        ? Response.json({ total_count: 2, check_runs: [{ name: "Test (1/4)", status: "completed", conclusion: "failure" }, { name: "Typecheck", status: "completed", conclusion: "success" }] })
        : Response.json({ state: "pending", statuses: [{ context: "Vercel", state: "pending" }] }),
    );
    const { readGitHub } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    const runs = await testBlock(readGitHub, { input: { path: "/repos/acme/app/commits/abc123/check-runs?per_page=100" } });
    const statuses = await testBlock(readGitHub, { input: { path: "/repos/acme/app/commits/def456/status" } });

    expect(gh.sent.map((s) => [s.method, s.url])).toEqual([
      ["GET", "https://api.github.com/repos/acme/app/commits/abc123/check-runs?per_page=100"],
      ["GET", "https://api.github.com/repos/acme/app/commits/def456/status"],
    ]);
    const conclusions = (JSON.parse((runs.output as { body: string }).body) as { check_runs: { name: string; conclusion: string }[] }).check_runs.map((r) => `${r.name}:${r.conclusion}`);
    expect(conclusions).toEqual(["Test (1/4):failure", "Typecheck:success"]);
    expect(JSON.parse((statuses.output as { body: string }).body)).toMatchObject({ state: "pending", statuses: [{ context: "Vercel", state: "pending" }] });
  });

  it("hands GitHub's refusal back as an answer, so a rate limit is seen as one", async () => {
    const gh = github(() => new Response('{"message":"API rate limit exceeded"}', { status: 403 }));
    const { readGitHub } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    const result = await testBlock(readGitHub, { input: { path: "/rate_limit" } });
    expect(result.output).toMatchObject({ status: 403, body: expect.stringContaining("rate limit") });
  });

  // The token goes wherever the URL points: a path that could name another host would lend it.
  it.each(["@evil.example/x", "https://evil.example/x", "repos/acme/app"])("refuses %s before anything is sent", async (path) => {
    const gh = github();
    const { readGitHub } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    expect(await failure(testBlock(readGitHub, { input: { path } }))).toMatch(/starting with "\/"/);
    expect(gh.sent).toHaveLength(0);
  });

  it.each(["//evil.example/x", "/\\evil.example/x", "/../../x"])("keeps %s on GitHub's own host", async (path) => {
    const gh = github();
    const { readGitHub } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    await testBlock(readGitHub, { input: { path } });
    expect(gh.sent.every((s) => new URL(s.url).host === "api.github.com")).toBe(true);
  });

  // The origin check covers only the URL it checked: a followed 302 to loopback would hand an internal answer back.
  it("refuses a redirect rather than following it, so no second host is asked anything", async () => {
    const gh = github(() => new Response(null, { status: 302, headers: { location: "http://127.0.0.1:8080/internal" } }));
    const { readGitHub, readReviewConversations } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    expect(await failure(testBlock(readGitHub, { input: { path: "/repos/acme/app/pulls/12" } }))).toMatch(/302, a redirect to http:\/\/127\.0\.0\.1:8080\/internal, which these tools don't follow/);
    expect(await failure(testBlock(readReviewConversations, { input: { repository: "acme/app", number: 12, after: null } }))).toMatch(/302, a redirect/);
    expect(gh.sent.map((s) => [new URL(s.url).host, s.redirect])).toEqual([["api.github.com", "manual"], ["api.github.com", "manual"]]);
  });

  // A zipball or an Actions log would otherwise be downloaded whole before being cut to what the model sees.
  it("stops reading an answer past 2 MB instead of downloading it whole", async () => {
    const huge = hugeAnswer();
    const { readGitHub } = githubReadTools({ token: () => TOKEN, fetch: github(huge.response).fetch });
    expect(await failure(testBlock(readGitHub, { input: { path: "/repos/acme/app/zipball" } }))).toMatch(/larger than 2 MB, so it wasn't read\. Ask for a smaller page/);
    expect(huge.read.pulls).toBeLessThan(40);
  });

  it("refuses with no token, naming how to set one, and asks GitHub nothing", async () => {
    const gh = github();
    const { readGitHub } = githubReadTools({ token: () => undefined, fetch: gh.fetch });
    expect(await failure(testBlock(readGitHub, { input: { path: "/user" } }))).toMatch(/GITHUB_TOKEN/);
    expect(gh.sent).toHaveLength(0);
  });

  it("keeps the token out of a failed request's error", async () => {
    const fetch = (async () => {
      throw new Error(`connect failed, authorization: Bearer ${TOKEN}`);
    }) as unknown as typeof globalThis.fetch;
    const { readGitHub } = githubReadTools({ token: () => TOKEN, fetch });
    const error = await failure(testBlock(readGitHub, { input: { path: "/user" } }));
    expect(error).toMatch(/couldn't reach GitHub/);
    expect(error).not.toContain(TOKEN);
  });

  it("gives up after 20s when GitHub never answers", async () => {
    vi.useFakeTimers();
    const fetch = (async (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => init?.signal?.addEventListener("abort", () => reject(init.signal!.reason)))) as typeof globalThis.fetch;
    const { readGitHub } = githubReadTools({ token: () => TOKEN, fetch });
    const run = failure(testBlock(readGitHub, { input: { path: "/user" } }));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await run).toMatch(/GitHub read timed out after 20s/);
  });

  it("cuts a long answer and says so", async () => {
    const gh = github(() => new Response("x".repeat(70_000), { status: 200 }));
    const { readGitHub } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    const result = await testBlock(readGitHub, { input: { path: "/repos/acme/app/actions/runs/1/logs" } });
    expect(result.output).toMatchObject({ truncated: true });
    expect((result.output as { body: string }).body).toHaveLength(60_000);
  });
});

describe("readReviewConversations", () => {
  const page = {
    data: {
      repository: {
        pullRequest: {
          reviewThreads: {
            pageInfo: { hasNextPage: true, endCursor: "c1" },
            nodes: [
              { isResolved: false, isOutdated: false, path: "src/a.ts", line: 4, comments: { totalCount: 1, nodes: [{ author: { login: "jhoffner" }, body: "Rename this.", createdAt: "2026-12-30T10:00:00Z", url: "https://github.com/acme/app/pull/12#r1" }] } },
              { isResolved: true, isOutdated: true, path: null, line: null, comments: { totalCount: 1, nodes: [{ author: null, body: "Done.", createdAt: "2026-12-30T11:00:00Z", url: "https://github.com/acme/app/pull/12#r2" }] } },
            ],
          },
        },
      },
    },
  };

  it("sends the one fixed query, never a mutation, and says which conversations are unresolved", async () => {
    const gh = github(() => new Response(JSON.stringify(page), { status: 200 }));
    const { readReviewConversations } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    const result = await testBlock(readReviewConversations, { input: { repository: "acme/app", number: 12, after: null } });

    expect(gh.sent[0]).toMatchObject({ url: "https://api.github.com/graphql", method: "POST" });
    const body = JSON.parse(gh.sent[0]!.body!) as { query: string; variables: unknown };
    expect(body.query).toBe(REVIEW_THREADS_QUERY);
    expect(body.query).toContain("comments(last: 20) { totalCount");
    expect(body.query.trimStart().startsWith("query ")).toBe(true);
    expect(body.query).not.toMatch(/mutation/i);
    expect(body.variables).toEqual({ owner: "acme", name: "app", number: 12, after: null });
    expect(result.output).toMatchObject({
      nextPage: "c1",
      truncated: false,
      conversations: [
        { resolved: false, outdated: false, path: "src/a.ts", line: 4, commentsTotal: 1, olderCommentsOmitted: 0, comments: [{ author: "jhoffner", body: "Rename this." }] },
        { resolved: true, outdated: true, path: null, line: null, commentsTotal: 1, olderCommentsOmitted: 0, comments: [{ author: null }] },
      ],
    });
  });

  it("returns the newest comments and says how many older ones were left out", async () => {
    const page = {
      data: {
        repository: {
          pullRequest: {
            reviewThreads: {
              pageInfo: { hasNextPage: false, endCursor: null },
              nodes: [
                {
                  isResolved: false,
                  isOutdated: false,
                  path: "a.ts",
                  line: 1,
                  comments: {
                    totalCount: 25,
                    nodes: [{ author: { login: "alice" }, body: "Latest reply.", createdAt: "2026-12-31T00:00:00Z", url: "u" }],
                  },
                },
              ],
            },
          },
        },
      },
    };
    const gh = github(() => new Response(JSON.stringify(page), { status: 200 }));
    const { readReviewConversations } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    const result = await testBlock(readReviewConversations, { input: { repository: "acme/app", number: 1, after: null } });
    expect(result.output).toMatchObject({
      conversations: [{ olderCommentsOmitted: 24, commentsTotal: 25, comments: [{ body: "Latest reply." }] }],
    });
  });

  it("stops reading a GraphQL answer past 2 MB too", async () => {
    const huge = hugeAnswer();
    const { readReviewConversations } = githubReadTools({ token: () => TOKEN, fetch: github(huge.response).fetch });
    expect(await failure(testBlock(readReviewConversations, { input: { repository: "acme/app", number: 12, after: null } }))).toMatch(/review conversations is larger than 2 MB/);
    expect(huge.read.pulls).toBeLessThan(40);
  });

  it("says why GitHub gave no conversations", async () => {
    const gh = github(() => new Response(JSON.stringify({ errors: [{ message: "Could not resolve to a Repository" }] }), { status: 200 }));
    const { readReviewConversations } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch });
    expect(await failure(testBlock(readReviewConversations, { input: { repository: "acme/gone", number: 1, after: null } }))).toMatch(/Could not resolve/);
  });

  it("asks an Enterprise host's GraphQL root beside its REST one", async () => {
    const gh = github(() => new Response(JSON.stringify(page), { status: 200 }));
    const { readReviewConversations } = githubReadTools({ token: () => TOKEN, fetch: gh.fetch, apiUrl: "https://ghe.example/api/v3" });
    await testBlock(readReviewConversations, { input: { repository: "acme/app", number: 12, after: null } });
    expect(gh.sent[0]!.url).toBe("https://ghe.example/api/graphql");
  });
});