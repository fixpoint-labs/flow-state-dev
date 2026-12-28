/** The models a test may run on besides the team's own. A test runs on the server's keys and its models come with the request, so the server runs only these. */

export const MODELS = [
  "anthropic/claude-haiku-5-5",
  "anthropic/claude-sonnet-5",
  "anthropic/claude-sonnet-5-5",
  "anthropic/claude-sonnet-5-6",
  "anthropic/claude-opus-5",
  "anthropic/claude-opus-5-5",
  "anthropic/claude-opus-5-6",
  "openai/gpt-6-luna",
  "openai/gpt-6-sol",
  "openai/gpt-6.1-sol",
  "openai/gpt-6.1-terra",
  "openai/gpt-6.2-sol",
  "google/gemini-3.5-flash",
  "google/gemini-3.7-flash",
  "google/gemini-3.8-flash",
  "deepseek/deepseek-v4-pro",
  "deepseek/deepseek-v4.1-flash",
  "moonshotai/kimi-k3",
  "moonshotai/kimi-k3.1-pro",
  "spacexai/grok-4.7",
] as const;

/** One spelling for the ways a model id is written: gateway, dots and dates aside. A route of the app's own keeps its name, since what it leads to isn't known here. */
const plain = (model: string): string =>
  model
    .toLowerCase()
    .replace(/^(vercel|openrouter):(?=.*\/)/, "")
    .replace(/\./g, "-")
    .replace(/-20\d{2}-?\d{2}-?\d{2}$/, "");
export const sameModel = (a: string, b: string): boolean => plain(a) === plain(b);

/** The listed model `model` names, or `undefined` when a test can't run it. */
export const listed = (model: string): string | undefined => MODELS.find((one) => sameModel(one, model));

/** A model's name as shown: `openai/gpt-6-luna` is "GPT 6 Luna". */
export function modelName(model: string): string {
  const words = model.slice(model.lastIndexOf("/") + 1).replace(/-20\d{6}$/, "").split("-");
  const named = words[0]?.toLowerCase() === "claude" && words.length > 1 ? words.slice(1) : words;
  return named
    .map((word) => (/^gpt$/i.test(word) ? "GPT" : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ")
    .replace(/(\d) (\d)/g, "$1.$2");
}
