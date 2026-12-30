/** The models the plugin runs. */
import { describeModelRoute } from "@flow-state-dev/core/models";

/** The only models it ever runs, best first. Never one a request names: its sender could then run anything on this server's keys. */
export const MODELS = ["openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"] as const;

/** The first this server has a key for. */
export const readyModel = (): string | undefined => MODELS.find((model) => describeModelRoute(model).available);
export function model(): string {
  const ready = readyModel();
  if (ready === undefined) throw new Error("No model is ready. Add a key for OpenAI, Anthropic or Google first.");
  return ready;
}
