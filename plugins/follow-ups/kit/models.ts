/** Which model reads the notes: chosen on the server, never by the request, which would let its sender run any model on this server's keys. */
import { describeModelRoute } from "@flow-state-dev/core/models";

/** Best first on our own test notes. Notes are read once, so a missed promise costs more than the call. */
const READERS = ["openai/gpt-6-sol", "anthropic/claude-sonnet-5-6", "google/gemini-3.8-flash", "openai/gpt-6-luna"];
/** The model the server's owner pins, or the first of ours this server has a key for. */
export const readingModel = (env: Readonly<Record<string, string | undefined>> = process.env): string =>
  env.TEAMMATES_MODEL?.trim() || (READERS.find((model) => describeModelRoute(model, env).available) ?? READERS[0]!);
