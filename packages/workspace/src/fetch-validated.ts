/**
 * The single network policy for a server-side fetch of a URL someone else
 * chose: tools' built-in fetch and crawl providers (a URL the model chose or a
 * page linked) and the app kit's registry fetch of a plugin's dependencies (a
 * package a plugin's author named).
 *
 * Each opens sockets to a URL it didn't pick, so each needs the same bounds, and they live here rather than once per caller:
 * two copies of a security decision drift, and the next tweak would only land
 * on one of them.
 *
 * - Every hop is checked, against the public-address policy and, when the app
 *   set one, its allowed hosts. Redirects are followed by hand rather than with
 *   `redirect: "follow"`, which would hide the hop that matters: a public front
 *   door that redirects to `127.0.0.1` is the standard way past a check that
 *   only looks at the URL it was handed.
 * - The address checked is the address connected to. The dispatcher's
 *   `connect.lookup` is {@link publicAddressLookup}, so a hostname that
 *   re-resolves to a private address after a check (DNS rebinding) is refused
 *   at the socket.
 * - Time and size are bounded. One deadline, combined with the caller's signal,
 *   covers the whole redirect chain and the body; the body is streamed and cut
 *   off at a byte cap instead of buffered whole.
 */
import { Agent } from "undici";
import { withDeadline } from "@flow-state-dev/core/helpers";
import {
  assertPublicHttpUrl,
  BlockedUrlError,
  normalizeHostname,
  publicAddressLookup,
} from "./public-url";

const MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** Deadline for one fetch: every redirect hop plus reading the body. */
const FETCH_TIMEOUT_MS = 30_000;
/** Largest response body read, in bytes. */
const MAX_BODY_BYTES = 5 * 1024 * 1024;

const dispatcher = new Agent({ connect: { lookup: publicAddressLookup } });

/**
 * `fetch`, for a client that makes its own requests and judges each URL and redirect itself: a hostname is
 * connected to only at a public address. A literal address never reaches the lookup, so the client must refuse those.
 */
export const publicHostFetch: typeof globalThis.fetch = (input, init) => globalThis.fetch(input, { ...init, dispatcher } as RequestInit);

/** Thrown when a redirect chain outlives its budget. */
class TooManyRedirectsError extends Error {
  constructor(url: string) {
    super(`Too many redirects while fetching ${url}`);
    this.name = "TooManyRedirectsError";
  }
}

/** Thrown when a response body is larger than the byte cap. */
export class ResponseTooLargeError extends Error {
  constructor(url: string, maxBytes: number) {
    super(`Response from ${url} is larger than the ${maxBytes}-byte limit`);
    this.name = "ResponseTooLargeError";
  }
}

/**
 * The final response and the URL it actually came from after any redirects.
 * Read the body only through `readBody`, which applies the byte cap and stays
 * under the deadline; a caller that skips the body cancels `response.body`.
 */
export interface ValidatedFetchResult {
  response: Response;
  finalUrl: string;
  /** The body as UTF-8 text; rejects with {@link ResponseTooLargeError} past the cap. */
  readBody(): Promise<string>;
  /** The body as bytes, under the same cap and deadline. */
  readBytes(): Promise<Uint8Array>;
}

export interface FetchValidatedOptions {
  /** The run's signal; aborting it aborts the fetch. */
  signal?: AbortSignal;
  /**
   * Hostnames the fetch may reach, matched exactly (no subdomains). Checked on
   * the starting URL and every redirect hop. Unset: any public host. An empty
   * list allows no host.
   */
  allowedHosts?: readonly string[];
  /** The `Accept` header sent; default, an HTML page's. */
  accept?: string;
  /**
   * The deadline in milliseconds, for the redirect chain and the body together;
   * default 30s. `false` sets none, for a caller that bounds the fetch itself.
   */
  timeoutMs?: number | false;
  /** Overrides the byte cap. Tests only. */
  maxBytes?: number;
  /**
   * Tests only: `host:port` pairs on a loopback literal (`127.0.0.1`, `[::1]`) the fetch may reach
   * although they aren't public, a test's own server, named by the process that runs it and never
   * by the URL's author. Checked on every hop like any other host. Unset: none.
   */
  loopbackHosts?: readonly string[];
}

/** Whether `url` is a loopback literal at a `host:port` the caller's `loopbackHosts` names. */
function namedLoopback(url: URL, loopbackHosts: readonly string[] | undefined): boolean {
  const host = normalizeHostname(url.hostname);
  return (url.protocol === "http:" || url.protocol === "https:") && (host === "127.0.0.1" || host === "::1") && (loopbackHosts ?? []).includes(url.host);
}

/**
 * The form a listed host is compared in: the one `URL.hostname` gives for the
 * same host, so a Unicode name (`bücher.de`) matches its punycode hop
 * (`xn--bcher-kva.de`). An entry `URL` cannot parse is compared as written.
 */
function allowedHostKey(entry: string): string {
  const host = normalizeHostname(entry);
  if (host.includes(":")) return host; // an IPv6 literal, already in canonical-enough form
  try {
    return normalizeHostname(new URL(`http://${host}`).hostname);
  } catch {
    return host;
  }
}

/**
 * Fetches `url` within the policy above, up to the response headers.
 *
 * Throws {@link BlockedUrlError} for a refused destination (a host outside
 * `allowedHosts`, or one the socket's lookup refused), and otherwise whatever
 * the resolver or the transport threw — a
 * `TimeoutError` when the deadline passes. Callers shape those into their own
 * error types, since a policy refusal and a DNS blip warrant different
 * treatment.
 */
export async function fetchValidated(
  url: string,
  options: FetchValidatedOptions = {},
): Promise<ValidatedFetchResult> {
  const timeoutMs = options.timeoutMs ?? FETCH_TIMEOUT_MS;
  const deadlineAt = timeoutMs === false ? undefined : Date.now() + timeoutMs;
  const maxBytes = options.maxBytes ?? MAX_BODY_BYTES;
  const { response, finalUrl } = await withDeadline(
    (signal) => followRedirects(url, options, signal),
    { signal: options.signal, timeoutMs, label: `fetch of ${url}` },
  );
  // The body is read later, under what is left of the same deadline.
  const read = () =>
    withDeadline((signal) => readCapped(response, finalUrl, maxBytes, signal), {
      signal: options.signal,
      timeoutMs: deadlineAt === undefined ? false : Math.max(1, deadlineAt - Date.now()),
      label: `fetch of ${url}`,
    });
  return {
    response,
    finalUrl,
    readBody: async () => new TextDecoder().decode(await read()),
    readBytes: read,
  };
}

/** Each hop, checked, up to the response that is not a redirect. */
async function followRedirects(
  url: string,
  options: FetchValidatedOptions,
  signal: AbortSignal | undefined,
): Promise<{ response: Response; finalUrl: string }> {
  const allowedHosts = options.allowedHosts && new Set(options.allowedHosts.map(allowedHostKey));
  let currentUrl = url;

  try {
    for (let redirects = 0; ; redirects++) {
      const named = URL.canParse(currentUrl) && namedLoopback(new URL(currentUrl), options.loopbackHosts);
      const host = normalizeHostname((named ? new URL(currentUrl) : assertPublicHttpUrl(currentUrl)).hostname);
      if (allowedHosts && !allowedHosts.has(host)) {
        const hop = redirects === 0 ? "the starting URL" : `redirect hop ${redirects}`;
        throw new BlockedUrlError(`Host "${host}" is not an allowed host (${hop}: ${currentUrl})`);
      }

      const response = await globalThis.fetch(currentUrl, {
        headers: {
          "User-Agent": "Mozilla/5.0 (compatible; FlowStateDev/1.0)",
          Accept: options.accept ?? "text/html,application/xhtml+xml",
        },
        redirect: "manual",
        signal,
        // Node's fetch takes an undici dispatcher; the DOM `RequestInit` type
        // does not declare it.
        dispatcher,
      } as RequestInit);

      const location = REDIRECT_STATUSES.has(response.status)
        ? response.headers.get("location")
        : null;
      if (location === null) return { response, finalUrl: currentUrl };

      // Release the redirect body rather than leaving it unread — including the
      // one that exhausts the budget, or an endless redirect chain would strand a
      // connection on every attempt.
      await response.body?.cancel();
      if (redirects === MAX_REDIRECTS) throw new TooManyRedirectsError(url);

      currentUrl = new URL(location, currentUrl).href;
    }
  } catch (error) {
    // A refusal from the socket's lookup arrives wrapped in fetch's
    // `TypeError: fetch failed`; surface it as the refusal it is.
    let cause: unknown = error;
    for (let depth = 0; depth < 4 && cause !== null && typeof cause === "object"; depth++) {
      if (cause instanceof BlockedUrlError) throw cause;
      cause = (cause as { cause?: unknown }).cause;
    }
    throw error;
  }
}

/**
 * Reads `response`'s body as bytes, refusing past `maxBytes` with
 * {@link ResponseTooLargeError} as soon as the stream passes it, and stops
 * reading when `signal` aborts. For a caller whose request `fetchValidated`
 * can't make (one carrying its own credentials) but whose body needs the same cap.
 */
export async function readCapped(response: Response, url: string, maxBytes: number, signal: AbortSignal | undefined): Promise<Uint8Array> {
  if (response.body === null) return new Uint8Array();
  const reader = response.body.getReader();
  const onAbort = () => void reader.cancel(signal!.reason).catch(() => {});
  signal?.addEventListener("abort", onAbort, { once: true });
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks);
      bytes += value.byteLength;
      if (bytes > maxBytes) {
        await reader.cancel();
        throw new ResponseTooLargeError(url, maxBytes);
      }
      chunks.push(value);
    }
  } finally {
    // With no deadline the signal is the caller's long-lived one, so a
    // listener left behind here would pile up, one per page read.
    signal?.removeEventListener("abort", onAbort);
  }
}
