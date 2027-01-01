/**
 * The models an app offers when it doesn't pick its own: `MODEL_LIST`. It holds
 * no server code, so a page can read it.
 *
 * Someone must add a model here when it ships, and take one out when its maker
 * stops serving it: `node scripts/check-model-list.mjs` compares the list with
 * the two gateways' own.
 */

/** What a call for a model the app doesn't allow is passed over with: the reason on the answer, and the words a refusal uses. */
export const NOT_ALLOWED = "not allowed in this app";

/** One model on {@link MODEL_LIST}. */
export interface ListedModel {
  /** The model string: its maker, then the model (`anthropic/claude-sonnet-5-6`). */
  readonly id: string;
  /** Its name as its maker writes it (`Claude Sonnet 5.6`). */
  readonly name: string;
  /** It answers an evaluator's questions and can't write a reply. */
  readonly evaluatorOnly?: true;
}

/** The models the framework ships as an app's `allow` list, each maker's newest first. */
export const MODEL_LIST: readonly ListedModel[] = [
  { id: "anthropic/claude-fable-5-2", name: "Claude Fable 5.2" },
  { id: "anthropic/claude-opus-5-6", name: "Claude Opus 5.6" },
  { id: "anthropic/claude-opus-5-5", name: "Claude Opus 5.5" },
  { id: "anthropic/claude-sonnet-5-6", name: "Claude Sonnet 5.6" },
  { id: "anthropic/claude-sonnet-5-5", name: "Claude Sonnet 5.5" },
  { id: "anthropic/claude-haiku-5-5", name: "Claude Haiku 5.5" },
  { id: "openai/gpt-6.3-astra", name: "GPT-6.3 Astra" },
  { id: "openai/gpt-6.2-astra", name: "GPT-6.2 Astra" },
  { id: "openai/gpt-6.2-sol", name: "GPT-6.2 Sol" },
  { id: "openai/gpt-6.1-sol", name: "GPT-6.1 Sol" },
  { id: "openai/gpt-6.1-terra", name: "GPT-6.1 Terra" },
  { id: "openai/gpt-6-sol", name: "GPT-6 Sol" },
  { id: "openai/gpt-6-luna", name: "GPT-6 Luna" },
  { id: "google/gemini-helium", name: "Gemini Helium" },
  { id: "google/gemini-4-argon", name: "Gemini 4 Argon" },
  { id: "google/gemini-4-carbon", name: "Gemini 4 Carbon" },
  { id: "google/gemini-4-neon", name: "Gemini 4 Neon" },
  { id: "google/gemini-4-hydrogen", name: "Gemini 4 Hydrogen" },
  { id: "google/gemini-3.8-flash", name: "Gemini 3.8 Flash" },
  { id: "google/gemini-3.1-flash-lite", name: "Gemini 3.1 Flash-Lite" },
  { id: "typesafe-ai/jev", name: "Jev", evaluatorOnly: true },
];

/**
 * What two model strings for the same model share: the maker and the model, in
 * one spelling. The account a string names (`openrouter:…`) is dropped, and
 * Anthropic's versions are read with a hyphen, however they are written. A
 * string that isn't a model string comes back as it is.
 */
export function modelKey(model: string): string {
  const name = model.trim();
  const colon = name.indexOf(":");
  const slash = name.indexOf("/");
  let id = name;
  if (colon !== -1 && (slash === -1 || colon < slash)) {
    const rest = name.slice(colon + 1);
    id = rest.includes("/") ? rest : `${name.slice(0, colon)}/${rest}`;
  }
  return id.startsWith("anthropic/") ? id.replaceAll(".", "-") : id;
}

/** The account `routeFirst` names for `model`, in either spelling. Of two spellings the last wins: settings laid over others come after them. */
export function firstRouteOf(model: string, routeFirst: Readonly<Record<string, string>>): string | undefined {
  return Object.entries(routeFirst).filter(([name]) => modelKey(name) === modelKey(model)).at(-1)?.[1];
}

/** The versions of a model that OpenRouter names itself, alone or together (`google/gemma-4-31b-it:free:nitro`). No maker and no other gateway answers to these names. */
const OPENROUTER_VERSION = /\/[^:]+(:(free|batch|thinking|extended|nitro|floor|exacto|online))+$/;

/** `routeOrder` as `model` walks it: its own first account, when the order has it, then the others. A model only one account has is asked of that one alone. */
export function routesInOrder(model: string, routeOrder: readonly string[], routeFirst: Readonly<Record<string, string>> = {}): readonly string[] {
  if (OPENROUTER_VERSION.test(model)) return routeOrder.filter((name) => name !== "direct" && name !== "vercel");
  const first = firstRouteOf(model, routeFirst);
  if (first === undefined || !routeOrder.includes(first)) return routeOrder;
  return [first, ...routeOrder.filter((name) => name !== first)];
}
