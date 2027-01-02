// FIX-3549.
/**
 * Server-side, for `coding-harnesses.ts`: the one tool a read-only coding run is given to read GitHub
 * (`workstation.githubReads`, off by default), and nothing that writes to it.
 *
 * `readGitHub` does one `GET` of a pull request, an issue, a check run or an Actions run and what hangs off
 * it (reviews, comments, files, jobs), on one token. The token stays in the server: the run's process never
 * gets it in its environment, and a failed request's error is redacted before the run reads it. What keeps
 * it read-only and on GitHub:
 * - only `GET` is sent, through `githubRequest` (`@flow-state-dev/github`), which bounds the request in time;
 * - the path must match a short list of those reads. Nothing else under `/repos/` is read, so a run can't
 *   ask for a secret-scanning alert or an Actions variable, which GitHub answers with the value;
 * - a path with a percent escape, a backslash or a dot segment is refused, so it can't be rewritten on the
 *   way to GitHub into one outside the list, and a query is held to a short charset (`per_page=50&page=2`);
 * - a redirect is refused rather than followed, so the token reaches GitHub's API alone;
 * - the answer is streamed under a size cap.
 *
 * What GitHub returns is text from outside: the run's `outsideText` check already covers every MCP tool.
 * It does not read whether a review conversation is resolved: only GitHub's GraphQL API answers that.
 */
import type { ClaudeCodeMcpTools } from "@flow-state-dev/claude-code";
import { githubRequest } from "@flow-state-dev/github";

/** The longest answer the run is handed; a longer one is cut, and says so. */
const MAX_BODY_CHARS = 60_000;
/** The most of GitHub's answer downloaded, streamed and refused past it. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

const NO_TOKEN = "GitHub reads need a token: set GITHUB_TOKEN, or sign in with `gh auth login`, and start Workstation again.";

/** The server name a run sees the tool under: `mcp__github__readGitHub`. */
export const GITHUB_READ_SERVER = "github";

const NAME = "[A-Za-z0-9_.-]+";
const NUMBER = "[0-9]+";
const REPOSITORY = `/repos/${NAME}/${NAME}`;
/** What the tool reads: a pull request, an issue, a check run or an Actions run, and the parts of each. Each ends the path. */
const READS = [
  `/pulls`,
  `/pulls/${NUMBER}`,
  `/pulls/${NUMBER}/(?:reviews|comments|commits|files|requested_reviewers)`,
  `/pulls/${NUMBER}/reviews/${NUMBER}/comments`,
  `/pulls/comments/${NUMBER}`,
  `/issues/${NUMBER}`,
  `/issues/${NUMBER}/(?:comments|timeline|labels)`,
  `/issues/comments/${NUMBER}`,
  `/commits/[0-9a-fA-F]{7,40}/(?:check-runs|status|statuses)`,
  `/check-runs/${NUMBER}`,
  `/check-runs/${NUMBER}/annotations`,
  `/check-suites/${NUMBER}/check-runs`,
  `/actions/runs/${NUMBER}`,
  `/actions/runs/${NUMBER}/jobs`,
  `/actions/jobs/${NUMBER}`,
].map((read) => `${REPOSITORY}${read}`);
const ALLOWED = new RegExp(`^(?:${READS.join("|")})$`);

/** Whether `path` (before its query) is one of {@link READS}, with no escape or dot segment that could turn it into another. */
function allowed(path: string): boolean {
  if (/[%\\]/.test(path) || path.split("/").some((part) => part === "." || part === "..")) return false;
  return ALLOWED.test(path);
}

/** The tool set a read-only run is handed when `workstation.githubReads` is on: `readTools` for `claudeCodeHarness`. */
export function githubReadTools(options: {
  /** The token to read with. Without one every read says how to set it. */
  readonly token: string | undefined;
  /** GitHub's REST API root. Default `https://api.github.com`. */
  readonly apiUrl?: string;
  /** The `fetch` it calls. Default the global one. */
  readonly fetch?: typeof fetch;
}): ClaudeCodeMcpTools {
  const api = new URL(`${(options.apiUrl ?? "https://api.github.com").replace(/\/+$/, "")}/`);
  const call = async (args: Record<string, unknown>, { signal }: { signal?: AbortSignal }): Promise<unknown> => {
    const path = args.path;
    const [route = "", ...query] = typeof path === "string" ? path.split("?") : [];
    const queryString = query.join("?");
    // A query only pages or filters these reads: a short charset, with no escape, fragment or second `?`.
    if (typeof path !== "string" || !allowed(route) || !/^[A-Za-z0-9_=&.,:+-]*$/.test(queryString)) {
      throw new Error(`readGitHub reads a pull request, issue, check run or Actions run of a repository, and its reviews, comments, files or jobs: not ${JSON.stringify(path)}.`);
    }
    const url = new URL(`.${route}${queryString === "" ? "" : `?${queryString}`}`, api);
    // Checked after resolving too: the origin and the root are where the token goes.
    if (url.origin !== api.origin || !url.pathname.startsWith(`${api.pathname}repos/`)) {
      throw new Error(`readGitHub reads a path on GitHub's API, not ${JSON.stringify(path)}.`);
    }
    const token = options.token;
    if (token === undefined || token === "") throw new Error(NO_TOKEN);
    const res = await githubRequest({ url: url.href, token, redirect: "manual", ...(signal === undefined ? {} : { signal }), ...(options.fetch === undefined ? {} : { fetch: options.fetch }) });
    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => {});
      throw new Error(`GitHub answered ${res.status}, a redirect, which readGitHub doesn't follow. A renamed repository's new path can be read directly.`);
    }
    const text = await readCapped(res, url.pathname);
    const truncated = text.length > MAX_BODY_CHARS;
    return { status: res.status, body: truncated ? text.slice(0, MAX_BODY_CHARS) : text, truncated };
  };
  return {
    [GITHUB_READ_SERVER]: {
      tools: [
        {
          name: "readGitHub",
          description:
            "Read GitHub's REST API (GET only). `path` starts /repos/OWNER/REPO/ and is one of: pulls/N (and /reviews, /comments, /commits, /files, " +
            "/requested_reviewers), issues/N (and /comments, /timeline), commits/SHA/check-runs (or /status), check-runs/ID, actions/runs/ID (and /jobs), " +
            "actions/jobs/ID. Name a commit by its SHA, not its branch. It can't comment, push, merge or change anything, and it doesn't say whether a review " +
            "conversation is resolved.",
          inputSchema: {
            type: "object",
            properties: { path: { type: "string", description: "A REST path such as /repos/OWNER/REPO/pulls/12/reviews, with any query string, such as ?per_page=50" } },
            required: ["path"],
            additionalProperties: false,
          },
          call,
        },
      ],
    },
  };
}

/** The body as text, streamed and refused past {@link MAX_BODY_BYTES} rather than buffered whole. A stall ends with the request's own timeout. */
async function readCapped(res: Response, what: string): Promise<string> {
  const reader = res.body?.getReader();
  if (reader === undefined) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => {});
      throw new Error(`GitHub's answer for ${what} is larger than ${MAX_BODY_BYTES / 1024 / 1024} MB, so it wasn't read. Ask for a smaller page, such as with \`per_page\`.`);
    }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}
