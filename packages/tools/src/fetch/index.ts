import { handler } from "@flow-state-dev/core";
import { withDeadline } from "@flow-state-dev/core/helpers";
import {
  fetchInputSchema,
  fetchResultSchema,
  type FetchConfig,
  type FetchResult,
} from "./types";
import { resolveProvider } from "./resolver";
import { deadlineFetchError } from "./errors";
import { withPageWarning } from "./warning";

/** One fetch's limit when the config sets none: what the built-in provider has always had. */
const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * Creates a fetch tool for use in generator blocks.
 * Auto-detects the best available fetch provider from env vars.
 * Always works — falls back to built-in fetch + readability.
 *
 * Provider priority: Firecrawl → Jina Reader → Built-in
 *
 * Every provider is bounded by `timeoutMs` (30s by default), and a person's
 * stop reaches the request.
 */
export function fetch(config: FetchConfig = {}) {
  return handler({
    name: "fetch",
    description:
      "Fetch a web page and return its content as markdown. " +
      "Use this to read the full content of a URL found via search or provided by the user.",
    inputSchema: fetchInputSchema,
    outputSchema: fetchResultSchema,
    execute: async (input, ctx): Promise<FetchResult> => {
      const { adapter, apiKey } = resolveProvider(config);
      const page = await withDeadline(
        (signal) =>
          adapter.fetch(input.url, {
            waitForJS: config.waitForJS ?? false,
            apiKey,
            signal,
            allowedHosts: config.allowedHosts,
          }),
        {
          signal: ctx.signal,
          timeoutMs: config.timeoutMs ?? DEFAULT_TIMEOUT_MS,
          label: 'tool "fetch"',
          onTimeout: (message) => deadlineFetchError(adapter.name, input.url, message),
        },
      );
      return withPageWarning(config.outsideText, ctx, page);
    },
  });
}

// Direct provider tools — locked to a specific provider
export function firecrawlFetch(config: Omit<FetchConfig, "provider"> = {}) {
  return fetch({ ...config, provider: "firecrawl" });
}

export function jinaFetch(config: Omit<FetchConfig, "provider"> = {}) {
  return fetch({ ...config, provider: "jina" });
}

export function builtinFetch(config: Omit<FetchConfig, "provider"> = {}) {
  return fetch({ ...config, provider: "builtin" });
}

// Re-export types
export type {
  FetchConfig,
  FetchResult,
  FetchProviderName,
  FetchProviderAdapter,
  FetchInput,
} from "./types";
export { fetchInputSchema, fetchResultSchema, fetchProviders } from "./types";
