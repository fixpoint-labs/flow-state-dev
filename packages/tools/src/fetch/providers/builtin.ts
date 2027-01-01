import type { FetchProviderAdapter, FetchResult } from "../types";
import { htmlToMarkdown } from "../../_internal/html-to-markdown";
import {
  blockedUrlFetchError,
  httpFetchError,
  responseTooLargeFetchError,
  transportFetchError,
  truncateBody,
} from "../errors";
import { BlockedUrlError, fetchValidated, ResponseTooLargeError } from "@flow-state-dev/workspace/internal";

/** HTML first; JSON and other text are read as they are (see {@link isText}). */
const ACCEPT = "text/html,application/xhtml+xml,application/json;q=0.9,text/*;q=0.8";

/**
 * Whether a response is text to return as written rather than a page to parse:
 * JSON (`application/json`, `*+json`) and any `text/*` but HTML. A body with no
 * markup, such as an npm registry answer, is not something the page parser reads.
 */
function isText(contentType: string): boolean {
  const type = contentType.split(";")[0]!.trim().toLowerCase();
  if (type === "text/html") return false;
  return type.startsWith("text/") || type === "application/json" || type.endsWith("+json");
}

export const builtinFetchAdapter: FetchProviderAdapter = {
  name: "builtin",
  async fetch(url, options): Promise<FetchResult> {
    let response: Response;
    let finalUrl: string;
    let readBody: () => Promise<string>;

    try {
      ({ response, finalUrl, readBody } = await fetchValidated(url, {
        // The tool's own limit is on the signal; no second deadline here.
        signal: options.signal,
        timeoutMs: false,
        allowedHosts: options.allowedHosts,
        accept: ACCEPT,
      }));
    } catch (cause) {
      // A blocked destination is a policy refusal — permanent, so non-retryable,
      // and its own `errorType` rather than a transport class. Everything else
      // — DNS, the socket, the deadline, an over-long redirect chain — is a
      // transport failure and keeps the shaping callers already expect, so
      // `ENOTFOUND`/`EAI_AGAIN` still classify as network and stay retryable.
      if (cause instanceof BlockedUrlError) throw blockedUrlFetchError("builtin", url, cause);
      throw transportFetchError("builtin", url, cause);
    }

    if (!response.ok) {
      // The status decides the error and its retry; a body that cannot be read
      // (too large, reset mid-read) only loses the excerpt.
      const excerpt = await readBody().then(truncateBody, () => "");
      throw httpFetchError("builtin", finalUrl, response, excerpt);
    }

    let body: string;
    try {
      body = await readBody();
    } catch (cause) {
      if (cause instanceof ResponseTooLargeError) {
        throw responseTooLargeFetchError("builtin", url, cause);
      }
      throw transportFetchError("builtin", url, cause);
    }

    const contentType = response.headers.get("content-type") ?? "text/html";
    const parsed = isText(contentType)
      ? { title: "", markdown: body, wordCount: body.split(/\s+/).filter(Boolean).length }
      : htmlToMarkdown(body);

    return {
      url: finalUrl,
      title: parsed.title,
      markdown: parsed.markdown,
      metadata: {
        statusCode: response.status,
        contentType,
        wordCount: parsed.wordCount,
      },
      source: "builtin" as const,
    };
  },
};
