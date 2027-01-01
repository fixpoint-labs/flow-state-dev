// FIX-3549.
/**
 * Server-side, for `coding-harnesses.ts`: the one tool a read-only coding run is given to read GitHub
 * (`workstation.githubReads`, off by default), and nothing that writes to it.
 *
 * `readGitHub` does one `GET` of a repository's REST path (a pull request, its reviews and comments, its
 * check runs) on the operator's own token. The token stays in the server: the run's process never gets it
 * in its environment, and a failed request's error is redacted before the run reads it. What keeps it
 * read-only and on GitHub: only `GET` is sent; the path must start `/repos/`, so it can't reach the
 * operator's account, notifications or gists; it can't leave the API's origin; and a redirect is refused
 * rather than followed, so the token reaches GitHub's API alone. The answer is streamed under a size cap.
 *
 * It does not read whether a review conversation is resolved: only GitHub's GraphQL API answers that.
 */
import { errorText } from "@flow-state-dev/core/helpers";
import type { ClaudeCodeMcpTools } from "@flow-state-dev/claude-code";

/** The longest answer the run is handed; a longer one is cut, and says so. */
const MAX_BODY_CHARS = 60_000;
/** The most of GitHub's answer downloaded, streamed and refused past it. */
const MAX_BODY_BYTES = 2 * 1024 * 1024;

/** What {@link githubReadTools} is built with. */
export interface GitHubReadToolsOptions {
  /** The operator's token. Without one every read says how to set it. */
  readonly token: string | undefined;
  /** GitHub's REST API root. Default `https://api.github.com`. */
  readonly apiUrl?: string;
  /** The `fetch` it calls. Default the global one. */
  readonly fetch?: typeof fetch;
}

const NO_TOKEN = "GitHub reads need the operator's token: set GITHUB_TOKEN, or sign in with `gh auth login`, and start Workstation again.";

/** The server name a run sees the tool under: `mcp__github__readGitHub`. */
export const GITHUB_READ_SERVER = "github";

/** The tool set a read-only run is handed when `workstation.githubReads` is on: `readTools` for `claudeCodeHarness`. */
export function githubReadTools(options: GitHubReadToolsOptions): ClaudeCodeMcpTools {
  const api = new URL(`${(options.apiUrl ?? "https://api.github.com").replace(/\/+$/, "")}/`);
  const call = async (args: Record<string, unknown>, { signal }: { signal?: AbortSignal }): Promise<unknown> => {
    const path = args.path;
    if (typeof path !== "string" || !path.startsWith("/repos/")) {
      throw new Error(`readGitHub reads a repository's path on GitHub's API, starting with "/repos/": not ${JSON.stringify(path)}.`);
    }
    const url = new URL(`.${path}`, api);
    // `//host` and `@host` can't carry the token elsewhere: the origin and the root are checked after resolving.
    if (url.origin !== api.origin || !url.pathname.startsWith(`${api.pathname}repos/`)) {
      throw new Error(`readGitHub reads a path on GitHub's API, not ${JSON.stringify(path)}.`);
    }
    const token = options.token;
    if (token === undefined || token === "") throw new Error(NO_TOKEN);
    let res: Response;
    try {
      res = await (options.fetch ?? fetch)(url.href, {
        method: "GET",
        redirect: "manual",
        headers: { authorization: `Bearer ${token}`, accept: "application/vnd.github+json", "x-github-api-version": "2022-11-28" },
        ...(signal === undefined ? {} : { signal }),
      });
    } catch (error) {
      throw new Error(errorText(error).split(token).join("[token]"));
    }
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
            "Read GitHub's REST API (GET only) as the operator. `path` starts /repos/OWNER/REPO/, such as " +
            "/repos/OWNER/REPO/pulls/12, /repos/OWNER/REPO/pulls/12/reviews, /repos/OWNER/REPO/pulls/12/comments, " +
            "/repos/OWNER/REPO/commits/SHA/check-runs, or /repos/OWNER/REPO/actions/runs/RUN_ID/jobs. " +
            "It can't comment, push, merge or change anything, and it doesn't say whether a review conversation is resolved.",
          inputSchema: {
            type: "object",
            properties: { path: { type: "string", description: "A REST path starting with /repos/, with any query string, such as ?per_page=50" } },
            required: ["path"],
            additionalProperties: false,
          },
          call,
        },
      ],
    },
  };
}

/** The body as text, streamed and refused past {@link MAX_BODY_BYTES} rather than buffered whole. */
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
