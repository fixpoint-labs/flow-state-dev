/** Models as the screens compare and name them. Which ones may run is the app's to say: those that are on in its Settings. */

/** One spelling for the ways a model id is written: account, dots and dates aside. */
const plain = (model: string): string =>
  model
    .toLowerCase()
    .replace(/^(vercel|openrouter):(?=.*\/)/, "")
    .replace(/\./g, "-")
    .replace(/-20\d{2}-?\d{2}-?\d{2}$/, "");
export const sameModel = (a: string, b: string): boolean => plain(a) === plain(b);

/** A model's name as shown: `openai/gpt-6-luna` is "GPT 6 Luna". */
export function modelName(model: string): string {
  const words = model.slice(model.lastIndexOf("/") + 1).replace(/-20\d{6}$/, "").split("-");
  const named = words[0]?.toLowerCase() === "claude" && words.length > 1 ? words.slice(1) : words;
  return named
    .map((word) => (/^gpt$/i.test(word) ? "GPT" : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ")
    .replace(/(\d) (\d)/g, "$1.$2");
}
