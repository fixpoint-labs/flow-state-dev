import { providerNames, type GatewayConfig } from "./types";
import { modelKey } from "./model-list";
import { errorText } from "@flow-state-dev/contracts/helpers/error-text";

// ---------------------------------------------------------------------------
// Standard env var mappings
// ---------------------------------------------------------------------------

/** Env-var name that supplies the API key for each built-in provider. */
export const PROVIDER_ENV_VARS: Record<string, string> = {
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  google: "GOOGLE_GENERATIVE_AI_API_KEY",
};

/** Env-var name that supplies the API key for each known gateway. */
export const GATEWAY_ENV_VARS: Record<string, string> = {
  vercel: "AI_GATEWAY_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface ProviderAvailability {
  provider: string;
  source: "key" | "gateway";
  apiKey?: string;
  gatewayType?: string;
  gatewayName?: string;
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

/**
 * Detect which providers are available based on:
 * 1. Explicit keys (highest priority)
 * 2. Environment variables for direct provider keys
 * 3. Gateway keys (Vercel AI Gateway, OpenRouter) — make all providers available
 *
 * Accepts an optional `env` parameter for testing (defaults to `process.env`).
 */
export function detectAvailableProviders(config: {
  keys?: Partial<Record<string, string>>;
  gateways?: Record<string, GatewayConfig | unknown>;
  env?: Record<string, string | undefined>;
}): Map<string, ProviderAvailability> {
  const env = config.env ?? process.env;
  const available = new Map<string, ProviderAvailability>();

  // Phase 1: Check direct provider keys (explicit config + env vars)
  for (const [provider, envVar] of Object.entries(PROVIDER_ENV_VARS)) {
    const key = config.keys?.[provider] ?? env[envVar];
    if (key) {
      available.set(provider, { provider, source: "key", apiKey: key });
    }
  }

  // Phase 2: Check explicitly configured gateways.
  // Entries can be GatewayConfig objects ({ type, apiKey }) or raw instances
  // (objects with languageModel/chat methods). Raw instances make all
  // gateway-supported providers available without needing an API key here
  // (the key is already baked into the instance).
  if (config.gateways) {
    for (const [name, entry] of Object.entries(config.gateways)) {
      const isConfig = typeof entry === "object" && entry !== null && "type" in entry && typeof (entry as GatewayConfig).type === "string";

      if (isConfig) {
        const gwConfig = entry as GatewayConfig;
        const envVar = GATEWAY_ENV_VARS[gwConfig.type];
        const key = gwConfig.apiKey ?? (envVar ? env[envVar] : undefined);
        if (!key) continue;

        for (const provider of providerNames) {
          if (!available.has(provider)) {
            available.set(provider, {
              provider,
              source: "gateway",
              apiKey: key,
              gatewayType: gwConfig.type,
              gatewayName: name,
            });
          }
        }
      } else if (entry !== null && entry !== undefined) {
        // Raw gateway instance — mark all providers as available
        for (const provider of providerNames) {
          if (!available.has(provider)) {
            available.set(provider, {
              provider,
              source: "gateway",
              apiKey: "",
              gatewayType: name,
              gatewayName: name,
            });
          }
        }
      }
    }
  }

  // Phase 3: Auto-detect gateways from env vars (even if not explicitly configured).
  // This enables zero-config on Vercel deployments.
  for (const [gwType, envVar] of Object.entries(GATEWAY_ENV_VARS)) {
    const key = env[envVar];
    if (!key) continue;

    for (const provider of providerNames) {
      if (!available.has(provider)) {
        available.set(provider, {
          provider,
          source: "gateway",
          apiKey: key,
          gatewayType: gwType,
          gatewayName: `auto-${gwType}`,
        });
      }
    }
  }

  return available;
}

// ---------------------------------------------------------------------------
// Model string parsing
// ---------------------------------------------------------------------------

/** A model string split into a lane. Whether an alias is a gateway or a provider is the resolver's call. */
export type ParsedModelString =
  | {
      type: "direct";
      /** Provider name (e.g., "openai"). */
      provider: string;
      /** The part after the slash (`gpt-6.1-sol`). */
      modelId: string;
    }
  | {
      type: "alias";
      /** The route name before the first colon (e.g., "vercel", "triage"). */
      alias: string;
      /** Everything after the first colon, untouched (`anthropic/claude-sonnet-5-5`). */
      modelId: string;
    }
  | {
      type: "intent";
      /** Intent name (e.g., "utility"). */
      intentName: string;
    };

/** Allowed shape for intent names referenced via `intent/<name>`. */
export const INTENT_NAME_REGEX = /^[a-zA-Z][a-zA-Z0-9_-]*$/;

/**
 * Canonicalize an intent name into the suffix used in `FSDEV_INTENT_<NAME>`
 * environment-variable overrides: uppercased, with hyphens replaced by
 * underscores. Two distinct intent names that produce the same canonical
 * form (`my-custom` and `my_custom`) will collide as env-var overrides;
 * `createModelResolver` rejects such configurations at construction.
 */
export function canonicalizeIntentName(intentName: string): string {
  return intentName.toUpperCase().replace(/-/g, "_");
}

/**
 * Parse a model string into its lane: `provider/model`, `intent/name`, or
 * `name:model` (first `:` before the first `/`, so `openai/gpt-oss:free` stays
 * a slash id). Any other shape throws as an invalid format.
 */
export function parseModelString(modelString: string): ParsedModelString {
  const trimmed = modelString.trim();
  if (trimmed.length === 0) {
    throw new Error("Model string cannot be empty.");
  }

  const colon = trimmed.indexOf(":");
  const slash = trimmed.indexOf("/");
  if (colon !== -1 && (slash === -1 || colon < slash)) {
    const alias = trimmed.slice(0, colon);
    const modelId = trimmed.slice(colon + 1);
    if (alias.length === 0 || modelId.length === 0) {
      throw new Error(
        `Invalid model format: "${modelString}". ` +
          `A named route needs a name and a model id, e.g. "vercel:openai/gpt-6.1-sol" or "openai:gpt-6.1-sol".`
      );
    }
    return { type: "alias", alias, modelId };
  }

  const parts = trimmed.split("/");

  if (parts.length === 2) {
    if (parts[0] === "intent") {
      const name = parts[1];
      if (!INTENT_NAME_REGEX.test(name)) {
        throw new Error(
          `Invalid intent name: "${name}". Intent names must match ${INTENT_NAME_REGEX.source}.`
        );
      }
      return { type: "intent", intentName: name };
    }
    return { type: "direct", provider: parts[0], modelId: parts[1] };
  }

  if (parts.length >= 3 && parts[0] === "intent") {
    throw new Error(
      `Invalid model format: "${modelString}". intent/* model strings must be 2 parts (intent/name).`
    );
  }

  throw new Error(
    `Invalid model format: "${modelString}". ` +
      `Expected "provider/model" (e.g., "openai/gpt-6.1-sol") or a named route ` +
      `"name:model" (e.g., "vercel:openai/gpt-6.1-sol").`
  );
}

/**
 * Provider name with no app config. A named route uses the model id's first
 * slash segment, else the name itself. `"unknown"` for an intent or a bad
 * string. Use it only without a resolver: `ModelResolver.providerOf`
 * classifies against the app's maps, and agrees with this on every string
 * whose route does not depend on them.
 */
export function extractProviderName(modelString: string): string {
  try {
    const parsed = parseModelString(modelString);
    if (parsed.type === "intent") return "unknown";
    if (parsed.type === "alias") {
      const slash = parsed.modelId.indexOf("/");
      return slash > 0 ? parsed.modelId.slice(0, slash) : parsed.alias;
    }
    return parsed.provider;
  } catch {
    return "unknown";
  }
}

/** The words a gateway goes by, for a person choosing a model. */
const GATEWAY_LABELS: Record<string, string> = { vercel: "Vercel AI Gateway", openrouter: "OpenRouter" };

/** The options of `createModelResolver` that decide where a model's call goes. */
export interface ModelRouteOptions {
  routeOrder?: readonly string[];
  routeFirst?: Readonly<Record<string, string>>;
  allow?: readonly string[];
}

/** What a call for a model the app doesn't allow is passed over with. */
export const NOT_ALLOWED = "not allowed in this app";

/** `routeOrder` as `model` walks it: its own first account, when the order has it, then the others. */
export function routesInOrder(model: string, routeOrder: readonly string[], routeFirst: Readonly<Record<string, string>> = {}): readonly string[] {
  const key = modelKey(model);
  const first = Object.entries(routeFirst).find(([name]) => modelKey(name) === key)?.[1];
  if (first === undefined || !routeOrder.includes(first)) return routeOrder;
  return [first, ...routeOrder.filter((name) => name !== first)];
}

/**
 * Where a model string would go with no resolver configuration, from the keys
 * in `env`: through a provider's own key, a gateway, or nowhere (and why). For
 * a picker that shows the route beside each model. It reads env names only
 * and returns no key. An intent, or a named route that isn't a known gateway,
 * depends on the app's resolver config, so it reports that rather than a guess.
 * `options` are the app's own (`models.*`): the first account in its order with
 * a key is the one a call tries first, and a model it doesn't allow goes nowhere.
 */
export function describeModelRoute(
  modelString: string,
  env: Record<string, string | undefined> = process.env,
  { routeOrder, routeFirst, allow }: ModelRouteOptions = {}
): { available: true; via: string } | { available: false; reason: string } {
  let parsed: ParsedModelString;
  try {
    parsed = parseModelString(modelString);
  } catch (error) {
    return { available: false, reason: errorText(error) };
  }
  if (parsed.type === "intent") return { available: true, via: `intent ${parsed.intentName}` };
  if (allow !== undefined && !allow.some((name) => modelKey(name) === modelKey(modelString))) {
    return { available: false, reason: NOT_ALLOWED };
  }
  if (parsed.type === "alias") {
    const envVar = GATEWAY_ENV_VARS[parsed.alias];
    if (envVar === undefined) return { available: true, via: parsed.alias };
    return env[envVar] ? { available: true, via: GATEWAY_LABELS[parsed.alias]! } : { available: false, reason: `${envVar} is not set` };
  }
  if (routeOrder !== undefined) {
    const via = routesInOrder(modelString, routeOrder, routeFirst).find((name) => env[(name === "direct" ? PROVIDER_ENV_VARS[parsed.provider] : GATEWAY_ENV_VARS[name]) ?? ""]);
    if (via === undefined) return { available: false, reason: `no key or gateway for ${parsed.provider}` };
    return { available: true, via: via === "direct" ? `${parsed.provider} key` : GATEWAY_LABELS[via]! };
  }
  const found = detectAvailableProviders({ env }).get(parsed.provider);
  if (found === undefined) return { available: false, reason: `no key or gateway for ${parsed.provider}` };
  return found.source === "key"
    ? { available: true, via: `${parsed.provider} key` }
    : { available: true, via: GATEWAY_LABELS[found.gatewayType ?? ""] ?? found.gatewayType ?? "a gateway" };
}
