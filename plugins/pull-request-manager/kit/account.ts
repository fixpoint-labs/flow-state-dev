/**
 * `id` with the account that serves it named, `openai:gpt-6-sol` or `vercel:openai/gpt-6-sol`. A model asked for so has
 * no backups: a backup from Settings would be sent the change although nobody chose it. `account` is worded as in the
 * app's list of models.
 */
export function pinned(id: string, account: string): string {
  const slash = id.indexOf("/");
  const colon = id.indexOf(":");
  // It names its account already. In `openai/gpt-oss:free` the colon is part of the model's name.
  if (slash < 0 || (colon >= 0 && colon < slash)) return id;
  const [maker, model] = [id.slice(0, slash), id.slice(slash + 1)];
  const gateway = account === "OpenRouter" ? "openrouter" : account === "Vercel AI Gateway" ? "vercel" : undefined;
  // Anthropic writes a version with a hyphen, and the gateways with a dot.
  if (gateway === undefined) return `${maker}:${maker === "anthropic" ? model.replaceAll(".", "-") : model}`;
  return `${gateway}:${maker}/${maker === "anthropic" ? model.replace(/(\d)-(\d{1,2})(?!\d)/, "$1.$2") : model}`;
}
