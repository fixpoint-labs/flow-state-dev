/** Which model decides the stamps: one the draft wasn't written on, from another maker when there is one. */
import { describeModelRoute, extractProviderName } from "@flow-state-dev/core/models";

/** The models that may decide: a small one per maker, then a second for a server with one maker's key. Never a list from the request, which would let its sender run any model on this server's keys. */
const KNOWN = ["anthropic/claude-haiku-5-5", "openai/gpt-6-luna", "google/gemini-3.8-flash", "openai/gpt-6-sol", "anthropic/claude-sonnet-5-6"];

/** A model's id without the date some makers put behind it, which names the same model. */
const undated = (model: string): string => model.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "");

/** Each is used only when this server has a key for it. With none of them, the writer's own model decides, and the draft says so. */
export function pickStamper(writer: string): { model: string; same: boolean } {
  const not = undated(writer);
  const usable = KNOWN.filter((model) => undated(model) !== not && describeModelRoute(model).available);
  const model = usable.find((one) => extractProviderName(one) !== extractProviderName(not)) ?? usable[0];
  return model === undefined ? { model: writer, same: true } : { model, same: false };
}
