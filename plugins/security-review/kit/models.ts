/** Which models read the code: ones this plugin knows, with a key on this server. Never a name from the request alone. */
import { describeModelRoute, extractProviderName } from "@flow-state-dev/core/models";

const KNOWN = ["openai/gpt-6-sol", "anthropic/claude-sonnet-5-6", "google/gemini-3.8-flash", "openai/gpt-6-luna", "anthropic/claude-haiku-5-5"];
/** What whoever started this server set for Teammates may be used too. */
const given = (): string[] => [process.env.TEAMMATES_MODEL, process.env.TEAMMATES_MODELS].flatMap((list) => (list ?? "").split(",")).map((one) => one.trim()).filter((one) => one !== "");

/** The models that can read the code here. When the server names its own, only those: its owner chose where words may go. */
export function readers(): string[] {
  const own = given();
  return [...new Set(own.length > 0 ? own : KNOWN)].filter((model) => describeModelRoute(model).available);
}
/** The model that checks what `reader` found: from another maker when there is one. */
export function secondFor(reader: string): string {
  const others = readers().filter((model) => model !== reader);
  return others.find((model) => extractProviderName(model) !== extractProviderName(reader)) ?? reader;
}
