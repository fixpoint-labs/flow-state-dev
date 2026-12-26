/** The model for a runbook's own two jobs: checking a result against its proof, and drafting steps from notes. */
import { describeModelRoute } from "@flow-state-dev/core/models";

/** Small models that read carefully. Teammates runs its own helper calls on the first. */
const SMALL = ["openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"];
/** The one the server's owner pins, or one this server has a key for. Never one a page names: that would let any user pick what runs on these keys. */
export function readingModel(env: Readonly<Record<string, string | undefined>> = process.env): string {
  return env.TEAMMATES_MODEL?.trim() || (SMALL.find((model) => describeModelRoute(model, env).available) ?? SMALL[0]!);
}
