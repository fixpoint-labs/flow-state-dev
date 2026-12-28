import { MODEL_LIST, modelKey } from "@flow-state-dev/core/helpers";

/**
 * The types of model work a flow can name without naming a model (`model: "intent/<name>"`), each with
 * the setting that chooses its model. `intent/chat` is the team's own `model`, so it has no second
 * setting. Its own file, with no server code: the settings schema, the server and the Settings screen read it.
 */
export const WORK_MODELS = {
  utilityModel: "utility",
  planModel: "plan",
  synthesizeModel: "synthesize",
  codeModel: "code",
  reasonModel: "reason",
} as const;

/** The setting that chooses the model for one type of work. */
export type WorkModelSetting = keyof typeof WORK_MODELS;

/** The model small helper calls (`intent/utility`) run on, unless the first account in the order serves only another maker's. */
export const UTILITY_MODEL = "openai/gpt-6-luna";

/** Who can be asked to serve a model: your own key with its maker, or a gateway. */
export const ROUTES = ["direct", "openrouter", "vercel"] as const;

/** Each account's key, and the small model it serves. Your own keys are tried in this order. */
const SMALL_MODELS: readonly { route: (typeof ROUTES)[number]; key: string; model: string }[] = [
  { route: "direct", key: "OPENAI_API_KEY", model: UTILITY_MODEL },
  { route: "direct", key: "ANTHROPIC_API_KEY", model: "anthropic/claude-haiku-5-5" },
  { route: "direct", key: "GOOGLE_GENERATIVE_AI_API_KEY", model: "google/gemini-3.1-flash-lite" },
  { route: "openrouter", key: "OPENROUTER_API_KEY", model: UTILITY_MODEL },
  { route: "vercel", key: "AI_GATEWAY_API_KEY", model: UTILITY_MODEL },
];

/** Who the key named `key` lets the app ask, or `undefined` for one no model call uses (a coding agent's, GitHub's). */
export function routeOfKey(key: string): (typeof ROUTES)[number] | undefined {
  return SMALL_MODELS.find((small) => small.key === key)?.route;
}

/** The key that lets `route` serve `model`: its maker's for your own keys, or `undefined` for a maker with none here. */
export function keyOfRoute(route: string, model: string): string | undefined {
  return SMALL_MODELS.find((small) => small.route === route && (route !== "direct" || small.model.split("/")[0] === model.split("/")[0]))?.key;
}

/** The small model, one of `allowed`, on the first account in `order` that has a key in `env`, or `undefined` when none does. */
export function helperModel(order: readonly string[], env: Readonly<Record<string, string | undefined>>, allowed: readonly string[]): string | undefined {
  return order
    .flatMap((route) => SMALL_MODELS.filter((small) => small.route === route))
    .find((small) => Boolean(env[small.key]) && includesModel(allowed, small.model))?.model;
}

/** Whether `models` names `model`, in either spelling of its version. */
export const includesModel = (models: readonly string[], model: string): boolean => models.some((each) => modelKey(each) === modelKey(model));

/** The models that may be called: the shipped list and `modelsAdded`, without `modelsOff`. */
export function allowedModels({ modelsAdded = [], modelsOff = [] }: { modelsAdded?: readonly string[]; modelsOff?: readonly string[] }): string[] {
  const shipped = MODEL_LIST.map(({ id }) => id);
  return [...shipped, ...modelsAdded.filter((model) => !includesModel(shipped, model))].filter((model) => !includesModel(modelsOff, model));
}

/** Whether `model` names the account that serves it (`openrouter:…`). A teammate saved with one runs on the team's model: Settings chooses the account. */
export const namesGateway = (model: unknown): boolean => typeof model === "string" && /^(openrouter|vercel):/.test(model.trim());
