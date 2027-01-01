// FIX-3493.
/**
 * Two tools that read GitHub's API and can change nothing on it, on a token
 * the host supplies per request (the operator's own, through
 * `operatorGitHub`). Nothing a worker types picks the token or the host.
 *
 * - `readGitHub`: one `GET` of a REST path, such as a pull request (its
 *   `mergeable_state` and `merged_by`), its check runs, or a workflow run's
 *   jobs. Only `GET` is ever sent, the path can't leave the API's origin, and
 *   a redirect is refused rather than followed, so the token and the request
 *   reach GitHub's API alone.
 * - `readReviewConversations`: a pull request's review threads with whether each is
 *   resolved, which only GitHub's GraphQL API answers. Its query is fixed and
 *   only the variables come from the input, so no mutation can be sent.
 *
 * What GitHub returns is text from outside: with `outsideText` set, a body
 * likely trying to misuse the reader arrives with a warning.
 */
import { handler, type utility } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { errorText, withDeadline } from "@flow-state-dev/core/helpers";
import { z } from "zod";
import { readCapped, ResponseTooLargeError } from "@flow-state-dev/workspace/internal";
import { redact } from "@flow-state-dev/workforce";

/** The longest body a read returns; GitHub's longer answers are cut, and say so. */
const MAX_BODY_CHARS = 60_000;
/** The most of GitHub's answer either tool downloads, streamed and refused past it, before any of it is parsed or cut. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;
/** How long one read may take, request and body included; same limit as the GitHub subscription provider's polls (20s). */
const GITHUB_READ_TIMEOUT_MS = 20_000;

/** What {@link githubReadTools} is built with. */
export interface GitHubReadToolsOptions {
  /** The token for this request, from the host; none refuses the read. Never from the input. */
  token(ctx: BlockContext): string | undefined | Promise<string | undefined>;
  /** GitHub's REST API root. Default `https://api.github.com`. */
  readonly apiUrl?: string;
  /** The `fetch` it calls. Default the global one. */
  readonly fetch?: typeof fetch;
  /** The check on what GitHub returns. Absent: nothing is checked. */
  readonly outsideText?: utility.OutsideTextCheck;
}

const warning = z.string().optional().describe("Set when the text here is likely trying to misuse you, or could not be checked for that");

const readOutputSchema = z.object({
  warning,
  status: z.number().describe("GitHub's HTTP status; 2xx is an answer, anything else is GitHub's refusal in `body`"),
  body: z.string().describe("GitHub's answer, as JSON text"),
  truncated: z.boolean().describe("Whether `body` was cut short"),
});

const threadsOutputSchema = z.object({
  warning,
  conversations: z.array(
    z.object({
      resolved: z.boolean(),
      outdated: z.boolean(),
      path: z.string().nullable(),
      line: z.number().nullable(),
      comments: z.array(z.object({ author: z.string().nullable(), body: z.string(), createdAt: z.string(), url: z.string() })),
      commentsTotal: z.number().describe("How many comments the thread has on GitHub"),
      olderCommentsOmitted: z.number().describe("Older comments not returned; the `comments` are the newest"),
    }),
  ),
  /** Pass as `after` for the next page; null on the last. */
  nextPage: z.string().nullable(),
  truncated: z.boolean().describe("Whether comment text was cut to fit the size limit"),
});

/** The one GraphQL document `readReviewConversations` sends: a query, never a mutation. */
export const REVIEW_THREADS_QUERY = `query ReviewThreads($owner: String!, $name: String!, $number: Int!, $after: String) {
  repository(owner: $owner, name: $name) {
    pullRequest(number: $number) {
      reviewThreads(first: 50, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          isResolved isOutdated path line
          comments(last: 20) { totalCount nodes { author { login } body createdAt url } }
        }
      }
    }
  }
}`;

const NO_TOKEN = "GitHub reads need the operator's token: set GITHUB_TOKEN, or sign in with `gh auth login`, and start Workstation again.";

type ConversationOut = {
  resolved: boolean;
  outdated: boolean;
  path: string | null;
  line: number | null;
  comments: { author: string | null; body: string; createdAt: string; url: string }[];
  commentsTotal: number;
  olderCommentsOmitted: number;
};

/** Keep conversation comment text within {@link MAX_BODY_CHARS}, newest comments first per thread. */
function capConversations(conversations: ConversationOut[]): { conversations: ConversationOut[]; truncated: boolean } {
  let budget = MAX_BODY_CHARS;
  let truncated = false;
  const out: ConversationOut[] = [];
  for (const conv of conversations) {
    const kept: ConversationOut["comments"] = [];
    for (const comment of conv.comments) {
      if (budget <= 0) {
        truncated = true;
        break;
      }
      if (comment.body.length > budget) {
        kept.push({ ...comment, body: comment.body.slice(0, budget) });
        budget = 0;
        truncated = true;
        break;
      }
      kept.push(comment);
      budget -= comment.body.length + 1;
    }
    if (kept.length < conv.comments.length) truncated = true;
    out.push({ ...conv, comments: kept });
    if (budget <= 0) break;
  }
  if (out.length < conversations.length) truncated = true;
  return { conversations: out, truncated };
}

/** Build `readGitHub` and `readReviewConversations`, keyed by their tool names. */
export function githubReadTools(options: GitHubReadToolsOptions) {
  const api = new URL((options.apiUrl ?? "https://api.github.com").replace(/\/+$/, "") + "/");
  const send = async (ctx: BlockContext, url: URL, init: { method: "GET" | "POST"; body?: string }) => {
    const token = await options.token(ctx);
    if (token === undefined || token.length === 0) throw new Error(NO_TOKEN);
    let res: Response;
    try {
      res = await (options.fetch ?? fetch)(url.href, {
        ...init,
        // A redirect is refused, never followed: `readGitHub`'s origin check covers only the URL it checked.
        redirect: "manual",
        headers: {
          authorization: `Bearer ${token}`,
          accept: "application/vnd.github+json",
          "x-github-api-version": "2022-11-28",
          ...(init.body === undefined ? {} : { "content-type": "application/json" }),
        },
        ...(ctx.signal === undefined ? {} : { signal: ctx.signal }),
      });
    } catch (error) {
      // A failed fetch may carry its request headers; the bearer never reaches the model.
      throw new Error(redact(`couldn't reach GitHub: ${errorText(error)}`, [token]));
    }
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      const location = res.headers.get("location");
      throw new Error(
        `GitHub answered ${res.status}, a redirect${location === null ? "" : ` to ${location}`}, which these tools don't follow. ` +
          "A renamed repository's new path can be read directly; a log or archive download can't be read here.",
      );
    }
    return res;
  };
  /** The body as text, streamed under {@link MAX_BODY_BYTES}: a log or a large page is refused, never buffered whole. */
  const bodyOf = async (ctx: BlockContext, res: Response, what: string, narrower: string) => {
    try {
      return new TextDecoder().decode(await readCapped(res, what, MAX_BODY_BYTES, ctx.signal));
    } catch (error) {
      if (!(error instanceof ResponseTooLargeError)) throw error;
      throw new Error(`GitHub's answer for ${what} is larger than ${MAX_BODY_BYTES / 1024 / 1024} MB, so it wasn't read.${narrower}`);
    }
  };
  const warned = async (ctx: BlockContext, source: string, text: string) => options.outsideText?.warn({ source, text }, ctx);

  const readGitHub = handler({
    name: "readGitHub",
    description:
      "Read GitHub's REST API (GET only) as the operator. `path` is the part after https://api.github.com, such as " +
      "/repos/OWNER/REPO/pulls/12 (mergeable, mergeable_state \"dirty\" means conflicts, merged_by, merged_at), " +
      "/repos/OWNER/REPO/commits/SHA/check-runs (each check's conclusion), /repos/OWNER/REPO/commits/SHA/status (each status's state), " +
      "/repos/OWNER/REPO/actions/runs/RUN_ID/jobs, or /repos/OWNER/REPO/pulls/12/reviews. " +
      "It can't comment, push, merge or change anything.",
    inputSchema: z.object({ path: z.string().min(1).describe("A REST path starting with /, with any query string") }),
    outputSchema: readOutputSchema,
    execute: async ({ path }, ctx) =>
      withDeadline(
        async (signal) => {
          const run = { ...ctx, ...(signal === undefined ? {} : { signal }) };
          // Relative to the API root, and checked to stay on its origin: `//host` or `@host` can't take the token elsewhere.
          const url = path.startsWith("/") ? new URL(`.${path}`, api) : undefined;
          if (url === undefined || url.origin !== api.origin || !url.pathname.startsWith(api.pathname)) {
            throw new Error(`readGitHub reads a path on GitHub's API, starting with "/": not ${JSON.stringify(path)}.`);
          }
          const res = await send(run, url, { method: "GET" });
          const text = await bodyOf(run, res, url.pathname, " Ask for a smaller page, such as with `per_page`.");
          const truncated = text.length > MAX_BODY_CHARS;
          const body = truncated ? text.slice(0, MAX_BODY_CHARS) : text;
          const note = await warned(run, `GitHub ${url.pathname}`, body);
          return { ...(note === undefined ? {} : { warning: note }), status: res.status, body, truncated };
        },
        { signal: ctx.signal, timeoutMs: GITHUB_READ_TIMEOUT_MS, label: "GitHub read" },
      ),
  });

  const readReviewConversations = handler({
    name: "readReviewConversations",
    description:
      "Read a pull request's review threads, each with whether it is resolved or outdated, its file and line, and its comments. " +
      "Read-only: it can't reply to or resolve a thread.",
    inputSchema: z.object({
      repository: z.string().regex(/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/, "owner/repo").describe("owner/repo"),
      number: z.number().int().positive().describe("The pull request's number"),
      after: z.string().nullable().describe("`nextPage` from the last read, or null for the first page"),
    }),
    outputSchema: threadsOutputSchema,
    execute: async ({ repository, number, after }, ctx) =>
      withDeadline(
        async (signal) => {
          const run = { ...ctx, ...(signal === undefined ? {} : { signal }) };
          const [owner, name] = repository.split("/");
          const res = await send(run, new URL("graphql", api.href.replace(/\/v3\/$/, "/")), {
            method: "POST",
            body: JSON.stringify({ query: REVIEW_THREADS_QUERY, variables: { owner, name, number, after } }),
          });
          const text = await bodyOf(run, res, `${repository}#${number}'s review conversations`, "");
          let answer: ThreadsAnswer = {};
          try {
            answer = JSON.parse(text) as ThreadsAnswer;
          } catch {
            // Not JSON: the status below says why.
          }
          const page = answer.data?.repository?.pullRequest?.reviewThreads;
          if (!res.ok || page === undefined || page === null) {
            const why = answer.errors?.map((e) => e.message).join("; ") || answer.message || `GitHub answered ${res.status}`;
            throw new Error(`Couldn't read ${repository}#${number}'s review conversations: ${why}`);
          }
          const mapped = page.nodes.map((t) => {
            const total = t.comments.totalCount ?? t.comments.nodes.length;
            const nodes = t.comments.nodes.map((c) => ({ author: c.author?.login ?? null, body: c.body, createdAt: c.createdAt, url: c.url }));
            return {
              resolved: t.isResolved,
              outdated: t.isOutdated,
              path: t.path ?? null,
              line: t.line ?? null,
              comments: nodes,
              commentsTotal: total,
              olderCommentsOmitted: Math.max(0, total - nodes.length),
            };
          });
          const { conversations, truncated } = capConversations(mapped);
          const note = await warned(run, `GitHub ${repository}#${number} review conversations`, conversations.flatMap((t) => t.comments.map((c) => c.body)).join("\n"));
          return {
            ...(note === undefined ? {} : { warning: note }),
            conversations,
            nextPage: page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null,
            truncated,
          };
        },
        { signal: ctx.signal, timeoutMs: GITHUB_READ_TIMEOUT_MS, label: "GitHub read" },
      ),
  });

  return { readGitHub, readReviewConversations };
}

/** What GitHub's GraphQL API answers `REVIEW_THREADS_QUERY`. */
interface ThreadsAnswer {
  message?: string;
  errors?: { message: string }[];
  data?: {
    repository?: {
      pullRequest?: {
        reviewThreads: {
          pageInfo: { hasNextPage: boolean; endCursor: string | null };
          nodes: {
            isResolved: boolean;
            isOutdated: boolean;
            path?: string | null;
            line?: number | null;
            comments: { totalCount?: number; nodes: { author?: { login: string } | null; body: string; createdAt: string; url: string }[] };
          }[];
        };
      } | null;
    } | null;
  };
}
