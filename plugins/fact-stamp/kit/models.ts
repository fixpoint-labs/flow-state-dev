/** Which model decides the stamps: one the draft wasn't written on, from another maker when there is one. */
import { describeModelRoute, extractProviderName } from "@flow-state-dev/core/models";

/** The models that may decide: a small one per maker, then a second for a server with one maker's key. */
const KNOWN = ["anthropic/claude-haiku-5-5", "openai/gpt-6-luna", "google/gemini-3.8-flash", "openai/gpt-6-sol", "anthropic/claude-sonnet-5-6"];

/** A model's own name, whatever route it is reached by, how its version is written, and the date some makers put behind it. */
const nameOf = (model: string): string => model.split(/[/:]/).at(-1)!.replaceAll(".", "-").replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "");

/** Each is used only when this server has a key for it. With none of them, the writer's own model decides, which this app already runs on, and the draft says so. */
export function pickStamper(writer: string): { model: string; same: boolean } {
  const usable = KNOWN.filter((model) => nameOf(model) !== nameOf(writer) && describeModelRoute(model).available);
  const model = usable.find((one) => extractProviderName(one) !== extractProviderName(writer)) ?? usable[0];
  return model === undefined ? { model: writer, same: true } : { model, same: false };
}
