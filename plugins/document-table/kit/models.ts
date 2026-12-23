/** Which model reads the documents: the one the server's owner pinned, or the first of these with a key. Never one named by a request, which would let its sender run any model on this server's keys. */
import { describeModelRoute } from "@flow-state-dev/core/models";

const KNOWN = ["openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"] as const;
const NAMES: Record<string, string> = { "openai/gpt-6-luna": "GPT-6 Luna by OpenAI", "anthropic/claude-haiku-5-5": "Claude Haiku 5.5 by Anthropic", "google/gemini-3.8-flash": "Gemini 3.8 Flash by Google" };

/** The model the server's owner pinned, or the first here with a key. */
const usable = (): string | undefined => process.env.TEAMMATES_MODEL?.trim() || KNOWN.find((model) => describeModelRoute(model).available);
/** The reading model. With no key for any, the first, so the failure names a model. */
export const readingModel = (): string => usable() ?? KNOWN[0];
/** The reading model's name for the user, or `null` when there is no key for one. */
export const readerName = (): string | null => {
  const model = usable();
  return model === undefined ? null : (NAMES[model] ?? model);
};
