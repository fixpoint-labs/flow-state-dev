/** Which model reads the documents: the one the server's owner pinned, or the first of these with a key. Never one named by a request, which would let its sender run any model on this server's keys. */
import { describeModelRoute } from "@flow-state-dev/core/models";

const KNOWN = ["openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"] as const;
const NAMES: Record<string, string> = { "openai/gpt-6-luna": "GPT-6 Luna by OpenAI", "anthropic/claude-haiku-5-5": "Claude Haiku 5.5 by Anthropic", "google/gemini-3.8-flash": "Gemini 3.8 Flash by Google" };

/** The model the server's owner pinned, or the first here with a key. */
const usable = (): string | undefined => process.env.TEAMMATES_MODEL?.trim() || KNOWN.find((model) => describeModelRoute(model).available);
/** The reading model. With no key for any, the first, so the failure names a model. */
export const readingModel = (): string => usable() ?? KNOWN[0];
/** Why a call to the model failed, for the user. What the provider wrote is matched, never shown: it may hold a key. */
export function whyFailed(error: unknown): string {
  const said: string[] = [];
  const statuses: number[] = [];
  const look = (one: unknown, depth: number): void => {
    if (typeof one !== "object" || one === null || depth > 5) return;
    const { message, statusCode, cause, errors } = one as { message?: unknown; statusCode?: unknown; cause?: unknown; errors?: unknown };
    if (typeof message === "string") said.push(message);
    if (typeof statusCode === "number") statuses.push(statusCode);
    look(cause, depth + 1);
    if (Array.isArray(errors)) for (const each of errors) look(each, depth + 1);
  };
  look(error, 0);
  const says = (words: RegExp): boolean => words.test(said.join("\n"));
  if (statuses.includes(402) || says(/budget|quota|credit balance|insufficient (?:funds|credit)|billing/i)) return "The model key has reached its spending limit. Raise it with the model's provider, then try again.";
  if (statuses.includes(401) || statuses.includes(403) || says(/api key|no key|unauthori[sz]ed|authentication|no model is configured/i)) return "The model key is missing or was refused. Check it in Settings, then try again.";
  if (statuses.includes(429) || says(/rate limit|too many requests/i)) return "The model is taking too many requests just now. Try again in a minute.";
  if (says(/context length|context_length|context window|maximum context|(?:prompt|input) is too long/i)) return "It's too long for the model to read in one go. Split it into parts.";
  return "The model didn't answer.";
}
/** The reading model's name for the user, or `null` when there is no key for one. */
export const readerName = (): string | null => {
  const model = usable();
  return model === undefined ? null : (NAMES[model] ?? model);
};
