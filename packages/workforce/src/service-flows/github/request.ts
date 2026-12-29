/**
 * One request to GitHub's REST API, the way every caller here makes it: the headers, a JSON body, and
 * an error that never carries the bearer.
 */
import { errorText, sleep } from "@flow-state-dev/core/helpers";
import type { BlockContext } from "@flow-state-dev/core/types";
import { redact } from "../../error-reporter/redact";
import type { GitHubCall } from "./poll";

/** Where a request goes, and as whom. */
export interface GitHubRequest {
  /** The REST API's root, with no trailing slash. */
  readonly api: string;
  readonly token: string;
  readonly fetch?: typeof fetch;
  readonly signal?: AbortSignal;
}

/** How long a POST may take. A review's claim on its head outlasts it (`app-reviews.ts`), so no post lands after another took the head. */
const POST_TIMEOUT_MS = 30_000;

/** Send one request: a GET, or with `body` a POST of it as JSON. @throws when GitHub can't be reached, the token taken out of the message. */
export async function githubRequest(to: GitHubRequest, path: string, options: { readonly body?: unknown; readonly etag?: string } = {}): Promise<Response> {
  const signal = to.signal ?? (options.body === undefined ? undefined : AbortSignal.timeout(POST_TIMEOUT_MS));
  try {
    return await (to.fetch ?? fetch)(`${to.api}${path}`, {
      headers: {
        authorization: `Bearer ${to.token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        ...(options.etag === undefined ? {} : { "if-none-match": options.etag }),
        ...(options.body === undefined ? {} : { "content-type": "application/json" })
      },
      ...(options.body === undefined ? {} : { method: "POST", body: JSON.stringify(options.body) }),
      ...(signal === undefined ? {} : { signal })
    });
  } catch (error) {
    // Fetch failures may carry request headers; neither poll diagnostics nor stored errors may keep the bearer.
    const safe = new Error(redact(errorText(error), [to.token]));
    safe.name = error instanceof Error ? error.name : "Error";
    throw safe;
  }
}

/** How long a read waits before each next try. */
const RETRY_WAITS_MS = [500, 1_500, 4_000];

/** What GitHub answers when it, not the request, is at fault. */
const BUSY = new Set([502, 503, 504]);

/** Run `attempt` again for a few seconds while it throws or its answer is `unanswered`, then answer whatever the last try did. Reads only: a POST that got no answer may have landed. */
export async function patiently<T>(ctx: BlockContext, attempt: () => T | Promise<T>, unanswered: (value: T) => boolean): Promise<T> {
  for (const wait of RETRY_WAITS_MS) {
    try {
      const value = await attempt();
      if (!unanswered(value)) return value;
    } catch (error) {
      if (ctx.signal?.aborted === true) throw error;
    }
    await sleep(wait, ctx.signal);
  }
  return attempt();
}

/** `call`, tried again when the connection drops or GitHub answers 502, 503 or 504. */
export const patientCall =
  (call: GitHubCall): GitHubCall =>
  (ctx, path, etag) =>
    patiently(ctx, () => call(ctx, path, etag), (res) => res !== undefined && BUSY.has(res.status));
