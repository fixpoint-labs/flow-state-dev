/**
 * The kinds of model work a flow can name without naming a model (`model: "intent/<kind>"`), each with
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

/** The setting that chooses the model for one kind of work. */
export type WorkModelSetting = keyof typeof WORK_MODELS;

/** The model small helper calls (`intent/utility`) run on when no setting chooses one and a key reaches it. */
export const UTILITY_MODEL = "openai/gpt-6-luna";
