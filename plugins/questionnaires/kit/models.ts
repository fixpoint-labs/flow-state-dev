/** The model that looks for answers: the first of a short list this server has a key for. Never one the request names, which would let its sender run any model on this server's keys. */
import { describeModelRoute } from "@flow-state-dev/core/models";

const KNOWN = [
  { id: "openai/gpt-6-luna", name: "GPT-6 Luna by OpenAI" },
  { id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5 by Anthropic" },
  { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash by Google" },
] as const;

/** Without a key for any, the first: its call fails, and the screen says so. */
export const pickModel = () => KNOWN.find((model) => describeModelRoute(model.id).available) ?? KNOWN[0];
