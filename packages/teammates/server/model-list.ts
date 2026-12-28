/**
 * The models Teammates offers. We ship a list with every model on, and update it with each release; an
 * install that writes a list of its own (`models`) starts from that one instead. Settings saves only what
 * was turned off (`modelsOff`) and added (`modelsAdded`), never a copy of the list. Its own file, with no
 * server code: the server and the Settings screen both read it.
 */
import { sameModel } from "@flow-state-dev/core/helpers";

/** The shipped models, by maker, each under an id both OpenRouter and Vercel AI Gateway serve. */
export const SHIPPED_MODELS: readonly { readonly id: string; readonly name: string }[] = [
  { id: "anthropic/claude-fable-5-2", name: "Claude Fable 5.2" },
  { id: "anthropic/claude-opus-5-6", name: "Claude Opus 5.6" },
  { id: "anthropic/claude-sonnet-5-6", name: "Claude Sonnet 5.6" },
  { id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5" },
  { id: "openai/gpt-6.3-astra", name: "GPT-6.3 Astra" },
  { id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol" },
  { id: "openai/gpt-6.1-terra", name: "GPT-6.1 Terra" },
  { id: "openai/gpt-6-luna", name: "GPT-6 Luna" },
  { id: "google/gemini-4-carbon", name: "Gemini 4 Carbon" },
  { id: "google/gemini-4-neon", name: "Gemini 4 Neon" },
  { id: "google/gemini-helium", name: "Gemini Helium" },
  { id: "google/gemini-3.1-flash-lite", name: "Gemini 3.1 Flash Lite" },
];

/** Whether `ids` names `id`, in either spelling. */
export const namesModel = (ids: readonly string[], id: string): boolean => ids.some((each) => sameModel(each, id));

/** What `id` reads as on the page: its name when we ship it, else the id. */
export const modelName = (id: string): string => SHIPPED_MODELS.find((shipped) => sameModel(shipped.id, id))?.name ?? id;

/** The list an install starts from: its own `models` when set, else the shipped one. */
export const startingModels = (models: readonly string[] | undefined): readonly string[] => models ?? SHIPPED_MODELS.map((shipped) => shipped.id);

/** The models an install offers: the team's own first, which can't be off, then its starting list and those it added, less the ones it turned off. */
export function enabledModels({ model, models, off = [], added = [] }: { model: string; models?: readonly string[]; off?: readonly string[]; added?: readonly string[] }): string[] {
  const enabled = [model];
  for (const id of [...startingModels(models), ...added]) if (!namesModel(off, id) && !namesModel(enabled, id)) enabled.push(id);
  return enabled;
}
