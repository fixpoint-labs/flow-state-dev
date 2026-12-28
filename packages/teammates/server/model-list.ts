/**
 * The models Teammates offers. We ship the list with every model on, and update it with each release; an
 * install saves only what it turned off (`modelsOff`) and what it added (`modelsAdded`), so it never keeps
 * an old copy. Its own file, with no server code: the server and the Settings screen both read it.
 */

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

/** An Anthropic id with its version as Anthropic writes it (`5-6`; the gateways write `5.6`). Other makers use one spelling. */
const spelled = (id: string): string => (/(^|:)anthropic[/:]/.test(id) ? id.replaceAll(".", "-") : id);
/** Whether two ids name one model. */
export const sameModel = (a: string, b: string): boolean => spelled(a) === spelled(b);
/** Whether `ids` names `id`, in either spelling. */
export const namesModel = (ids: readonly string[], id: string): boolean => ids.some((each) => sameModel(each, id));

/** What `id` reads as on the page: its name when we ship it, else the id. */
export const modelName = (id: string): string => SHIPPED_MODELS.find((shipped) => sameModel(shipped.id, id))?.name ?? id;

/** The models an install offers: the team's own first, which can't be off, then the shipped ones it left on, then those it added. */
export function enabledModels({ model, off = [], added = [] }: { model: string; off?: readonly string[]; added?: readonly string[] }): string[] {
  const enabled = [model];
  for (const id of [...SHIPPED_MODELS.map((shipped) => shipped.id), ...added]) if (!namesModel(off, id) && !namesModel(enabled, id)) enabled.push(id);
  return enabled;
}
