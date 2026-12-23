/** The models the six answer on: a small one per maker, so they sound different. */
import { describeModelRoute } from "@flow-state-dev/core/models";

/** The only models the plugin runs. A request naming another is turned away: it would let its sender run anything on this server's keys. */
export const MODELS = ["openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"] as const;

/** Those this server has a key for. */
export const readyModels = (): string[] => MODELS.filter((model) => describeModelRoute(model).available);
