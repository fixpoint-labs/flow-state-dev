import { namesModel } from "./model-list.ts";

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

/** The model a new folder answers on. */
export const DEFAULT_MODEL = "openai/gpt-6-luna";

/** A model as the server can start on it: `maker/model`, or `route:model`. An `intent/…` or a bare name is neither. */
export const MODEL_ID = /^(?!intent\/)([\w-]+\/[^\s/]+|[\w-]+:\S+)$/;
export const MODEL_ID_PROBLEM = "write it as maker/model, such as openai/gpt-6.1-sol";
/** A model by its maker and name, with no account in front: Settings chooses the account. */
export const MODEL_NAME = /^(?!intent\/)[\w-]+\/[^\s/]+$/;

/** The model small helper calls (`intent/utility`) run on, unless the first account in the order serves only another maker's. */
export const UTILITY_MODEL = "openai/gpt-6-luna";

/** The evaluation model that reads the operator's message for the trusted reviewers' edit check, and every text from outside before a worker does. */
export const JUDGE_MODEL = "typesafe-ai/jev";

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
    .find((small) => Boolean(env[small.key]) && namesModel(allowed, small.model))?.model;
}
