// FIX-3549.
/**
 * One request to GitHub's API on a token: the headers GitHub asks for, a bound
 * on how long it may take, and the token kept out of any error. The provider's
 * reads and Workstation's read tool both go through it, so the timeout and the
 * redaction are one policy.
 */
import { redact } from "@flow-state-dev/workforce";
import { errorText } from "@flow-state-dev/core/helpers";

/** How long one request to GitHub may take, its body included, so a GitHub that never answers holds nobody. */
export const GITHUB_TIMEOUT_MS = 20_000;

/** What {@link githubRequest} sends. */
export interface GitHubRequest {
  /** The URL, on GitHub's API: the caller has checked it. */
  readonly url: string;
  /** The token to send as a bearer. */
  readonly token: string;
  /** Headers beside the standard ones; they win over them, but for `authorization`, which is always the token. */
  readonly headers?: Readonly<Record<string, string>>;
  /** A JSON body; sent as a `POST`. Absent: a `GET`. */
  readonly body?: unknown;
  /** `"manual"` hands back a redirect instead of following it with the token. Default: `fetch`'s own. */
  readonly redirect?: RequestRedirect;
  /** Stops the request early, beside the timeout. */
  readonly signal?: AbortSignal;
  /** The `fetch` it calls. Default the global one. */
  readonly fetch?: typeof fetch;
}

/**
 * Send `request`. The answer is the response, whatever its status; the timeout covers the body, which a
 * caller reads from the response.
 *
 * @throws With the token redacted from the message, when the request can't be made or runs past the timeout.
 */
export async function githubRequest(request: GitHubRequest): Promise<Response> {
  const timeout = AbortSignal.timeout(GITHUB_TIMEOUT_MS);
  try {
    return await (request.fetch ?? fetch)(request.url, {
      headers: {
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...request.headers,
        // Last: what is sent is always the token the error is redacted of.
        authorization: `Bearer ${request.token}`
      },
      signal: request.signal === undefined ? timeout : AbortSignal.any([request.signal, timeout]),
      ...(request.redirect === undefined ? {} : { redirect: request.redirect }),
      ...(request.body === undefined ? { method: "GET" } : { method: "POST", body: JSON.stringify(request.body) })
    });
  } catch (error) {
    // Fetch failures may carry request headers; neither poll diagnostics nor stored errors may keep the bearer.
    const safe = new Error(redact(errorText(error), [request.token]));
    safe.name = error instanceof Error ? error.name : "Error";
    throw safe;
  }
}
