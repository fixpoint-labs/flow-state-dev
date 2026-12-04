import type {
  FetchConfig,
  FetchProviderAdapter,
  FetchProviderName,
} from "./types";
import { getAdapter } from "./providers";
import { detectApiKey } from "../_internal/env";

export const ENV_VAR_MAP: Partial<Record<FetchProviderName, string>> = {
  firecrawl: "FIRECRAWL_API_KEY",
  jina: "JINA_API_KEY",
};

export function resolveProvider(config: FetchConfig): {
  adapter: FetchProviderAdapter;
  apiKey?: string;
} {
  if (config.allowedHosts !== undefined) {
    // A hosted provider follows redirects on its own servers, where no hop can
    // be checked, so an allowlist is only kept by the built-in provider.
    if (config.provider !== undefined && config.provider !== "builtin") {
      throw new Error(
        `Fetch provider "${config.provider}" cannot enforce allowedHosts; ` +
          `use the builtin provider or remove allowedHosts`
      );
    }
    return { adapter: getAdapter("builtin") };
  }

  if (config.provider) {
    if (config.provider === "builtin") {
      return { adapter: getAdapter("builtin") };
    }
    const apiKey = resolveKey(config.provider, config);
    if (!apiKey && config.provider !== "jina") {
      throw new Error(
        `Fetch provider "${config.provider}" requested but no API key found. ` +
          `Set ${ENV_VAR_MAP[config.provider]} or pass it via config.keys.${config.provider}`
      );
    }
    return { adapter: getAdapter(config.provider), apiKey };
  }

  // Auto-select: Firecrawl → Jina (with key) → Built-in
  const firecrawlKey = resolveKey("firecrawl", config);
  if (firecrawlKey) {
    return { adapter: getAdapter("firecrawl"), apiKey: firecrawlKey };
  }

  const jinaKey = resolveKey("jina", config);
  if (jinaKey) {
    return { adapter: getAdapter("jina"), apiKey: jinaKey };
  }

  // Built-in (fetch + Readability + Turndown) always available
  return { adapter: getAdapter("builtin") };
}

function resolveKey(
  name: keyof NonNullable<FetchConfig["keys"]>,
  config: FetchConfig
): string | undefined {
  return config.keys?.[name] ?? detectApiKey(ENV_VAR_MAP[name]!);
}
