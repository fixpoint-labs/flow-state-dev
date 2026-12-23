/** Which model writes the next version. */
import { describeModelRoute } from "@flow-state-dev/core/models";

/** The models that may, best first. Never one named by the request: its sender could then run any model on this server's keys. */
const KNOWN = ["openai/gpt-6-sol", "anthropic/claude-sonnet-5-6", "openai/gpt-6-luna", "anthropic/claude-haiku-5-5", "google/gemini-3.8-flash"];

/** The first this server has a key for. With none, the first, whose error then says what is missing. */
export const pickReviser = (): string => KNOWN.find((model) => describeModelRoute(model).available) ?? KNOWN[0]!;
