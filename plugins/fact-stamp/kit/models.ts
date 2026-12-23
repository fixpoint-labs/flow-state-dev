/** Which model decides the stamps: one the draft wasn't written on, from another maker when there is one. */
import { describeModelRoute, extractProviderName } from "@flow-state-dev/core/models";

/** One small model per maker, for an app that lists only the model its team runs on. */
const KNOWN = ["anthropic/claude-haiku-5-5", "openai/gpt-6-luna", "google/gemini-3.8-flash"];

/** A model's id without the date some makers put behind it, which names the same model. */
const undated = (model: string): string => model.replace(/-(?:\d{4}-\d{2}-\d{2}|\d{8})$/, "");

/** @param offered The models the app lists. Each is used only when this server has a key for it. */
export function pickStamper(writer: string, offered: readonly string[]): { model: string; same: boolean } {
  const not = undated(writer);
  const usable = [...offered, ...KNOWN].filter((model) => undated(model) !== not && describeModelRoute(model).available);
  const model = usable.find((one) => extractProviderName(one) !== extractProviderName(not)) ?? usable[0];
  return model === undefined ? { model: writer, same: true } : { model, same: false };
}
