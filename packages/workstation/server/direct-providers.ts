// FIX-3427.
/**
 * The providers Workstation calls on their own key, built from the packages it ships. Core looks for a
 * provider's package from its own folder and from where the server was started; under pnpm neither
 * reaches a dependency of Workstation, and a model written `anthropic/…` then ran through a gateway, on
 * the gateway's budget, with the Anthropic key set.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createGoogle } from "@ai-sdk/google";
import { createOpenAI } from "@ai-sdk/openai";

/** Anthropic spells a version with a hyphen where the gateways use a dot: `claude-sonnet-5.6` is `claude-sonnet-5-6`. */
const anthropicId = (id: string) => id.replaceAll(".", "-");

/** One provider per key set in `env`, by the name a model string starts with. */
export function directProviders(env: Readonly<Record<string, string | undefined>>): Record<string, unknown> {
  const providers: Record<string, unknown> = {};
  if (env.ANTHROPIC_API_KEY) {
    const anthropic = createAnthropic({ apiKey: env.ANTHROPIC_API_KEY });
    providers.anthropic = Object.assign((id: string) => anthropic(anthropicId(id)), {
      evaluationModel: (id: string) => anthropic.evaluationModel(anthropicId(id)),
    });
  }
  if (env.OPENAI_API_KEY) providers.openai = createOpenAI({ apiKey: env.OPENAI_API_KEY });
  if (env.GOOGLE_GENERATIVE_AI_API_KEY) providers.google = createGoogle({ apiKey: env.GOOGLE_GENERATIVE_AI_API_KEY });
  return providers;
}

/** The same keys, by provider: a provider built here hides its key, so the server is told it, to count each call to its key by the last four characters. */
export function directKeys(env: Readonly<Record<string, string | undefined>>): Record<string, string> {
  const named = { anthropic: env.ANTHROPIC_API_KEY, openai: env.OPENAI_API_KEY, google: env.GOOGLE_GENERATIVE_AI_API_KEY };
  return Object.fromEntries(Object.entries(named).filter((entry): entry is [string, string] => Boolean(entry[1])));
}
