/** Which model checks a plan. The page names the one the teammates use; only one allowed here runs. */
import { describeModelRoute, extractProviderName } from "@flow-state-dev/core/models";

/** Without this list, whoever is signed in could run any model on this server's keys. */
const KNOWN = ["openai/gpt-6-luna", "openai/gpt-6-sol", "anthropic/claude-haiku-5-5", "anthropic/claude-sonnet-5-6", "google/gemini-3.8-flash"];
/** What whoever started this server set for Teammates is allowed too. */
const given = (): string[] => [process.env.TEAMMATES_MODEL, process.env.TEAMMATES_MODELS].flatMap((list) => (list ?? "").split(",")).map((one) => one.trim()).filter((one) => one !== "");

/** `wanted` when it is allowed and has a key here, else one that does, from the same maker when there is one. `undefined` when there is none. */
export function modelFor(wanted: string): string | undefined {
  const usable = [...given(), ...KNOWN].filter((model) => describeModelRoute(model).available);
  return usable.find((model) => model === wanted) ?? usable.find((model) => extractProviderName(model) === extractProviderName(wanted)) ?? usable[0];
}
