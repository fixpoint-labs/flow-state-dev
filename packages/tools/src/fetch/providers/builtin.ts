import type { FetchProviderAdapter, FetchResult } from "../types";
import { htmlToMarkdown } from "../../_internal/html-to-markdown";
import {
  blockedUrlFetchError,
  httpFetchError,
  responseTooLargeFetchError,
  transportFetchError,
  truncateBody,
  unsupportedContentFetchError,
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

    // An image, a PDF or an archive decoded as text is noise, and the page
    // parser can throw on it. Refuse it by its type, without reading the body.
    const mediaType = mediaTypeOf(response.headers.get("content-type"));
    if (mediaType !== undefined && isBinary(mediaType)) {
      await response.body?.cancel();
      throw unsupportedContentFetchError("builtin", finalUrl, mediaType);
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

/** The `type/subtype` of a `Content-Type` header, lowercased; `undefined` when there is none. */
function mediaTypeOf(header: string | null): string | undefined {
  const type = header?.split(";")[0]!.trim().toLowerCase();
  return type ? type : undefined;
}

/** The `application/*` types that are text rather than a file format. */
const TEXT_APPLICATION_TYPES = new Set(["application/json", "application/xml", "application/javascript"]);

/**
 * Whether a response is binary: anything but `text/*`, a `+json` or `+xml` type
 * (XHTML, RSS, JSON-LD), or a text `application/*` type. An image, a PDF, an
 * archive and `application/octet-stream` are binary.
 */
function isBinary(mediaType: string): boolean {
  if (mediaType.startsWith("text/")) return false;
  if (mediaType.endsWith("+json") || mediaType.endsWith("+xml")) return false;
  return !TEXT_APPLICATION_TYPES.has(mediaType);
}
