/**
 * Which provider an AI SDK language model sends requests through, read from
 * its `provider` string.
 */

/** The provider families the request layer treats differently. */
export type ProviderFamily = "anthropic" | "openrouter" | "gateway" | "other";

/**
 * Detects the provider family from an AI SDK language model. AI SDK
 * language models expose `provider` as `<name>.<submode>` (e.g.
 * `anthropic.messages`, `gateway.chat`). A gateway model reports `gateway`
 * even when it routes to Anthropic underneath; its model id names the
 * upstream provider (`anthropic/…`).
 */
export function detectProviderFamily(languageModel: unknown): ProviderFamily {
  const provider = (languageModel as { provider?: unknown } | undefined)?.provider;
  if (typeof provider !== "string") return "other";

  const dotIndex = provider.indexOf(".");
  const name = (dotIndex > 0 ? provider.slice(0, dotIndex) : provider).toLowerCase();

  if (name === "anthropic") return "anthropic";
  if (name === "openrouter") return "openrouter";
  if (name === "gateway") return "gateway";
  return "other";
}
