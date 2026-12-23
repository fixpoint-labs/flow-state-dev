/** Which model reads the edits. */
import { describeModelRoute, extractProviderName } from "@flow-state-dev/core/models";

/** The models that may read them, a small one per maker first. The request can only point at one of these, or its sender could run any model on this server's keys. */
const KNOWN = ["openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "google/gemini-3.8-flash", "openai/gpt-6-sol", "anthropic/claude-sonnet-5-6"];

/** The app's own model when it is a known one, else a known one from the same maker, else any other this server has a key for. Never one from outside the list: with a key for none of them the call fails, and the screen says so. */
export function pickReader(app: string): string {
  const usable = KNOWN.filter((model) => describeModelRoute(model).available);
  return usable.find((model) => model === app) ?? usable.find((model) => extractProviderName(model) === extractProviderName(app)) ?? usable[0] ?? KNOWN[0]!;
}
