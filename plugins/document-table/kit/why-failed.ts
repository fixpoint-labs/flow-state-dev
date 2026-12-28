/** Why a call to the model failed, in words for the user. */
const BUSY = "The model is taking too many requests just now. Try again in a minute.";
/** Why a call to the model failed, for the user. What the provider wrote is matched, never shown: it may hold a key. */
export function whyFailed(error: unknown): string {
  const said: string[] = [];
  const statuses: number[] = [];
  const look = (one: unknown, depth: number): void => {
    if (typeof one !== "object" || one === null || depth > 5) return;
    const { message, statusCode, cause, errors } = one as { message?: unknown; statusCode?: unknown; cause?: unknown; errors?: unknown };
    if (typeof message === "string") said.push(message);
    if (typeof statusCode === "number") statuses.push(statusCode);
    look(cause, depth + 1);
    if (Array.isArray(errors)) for (const each of errors) look(each, depth + 1);
  };
  look(error, 0);
  const says = (words: RegExp): boolean => words.test(said.join("\n"));
  // A Teammates from before 28 December 2026 has no model for a plugin's own calls.
  if (says(/no model is configured/i)) return "This Teammates is too old to read documents with your team's model. Update it, then try again.";
  const spent = statuses.includes(402) || says(/budget (?:has been )?exceeded|exceeded [^.]{0,30}budget|insufficient[ _](?:funds|credit|quota)|credit balance/i);
  // A provider calls both a limit for each minute and money that ran out a "quota", and links to its billing page from either.
  if (!spent && says(/rate[ _-]?limit|too many requests|per (?:minute|second|hour|day)|(?:retry|try again) in \d/i)) return BUSY;
  if (spent || says(/quota|billing/i)) return "The model key has reached its spending limit. Raise it with the model's provider, then try again.";
  if (statuses.includes(401) || statuses.includes(403) || says(/api key|no key|unauthori[sz]ed|authentication/i)) return "The model key is missing or was refused. Check it in Settings, then try again.";
  if (statuses.includes(429)) return BUSY;
  if (says(/context length|context_length|context window|maximum context|(?:prompt|input) is too long/i)) return "It's too long for the model to read in one go. Split it into parts.";
  return "The model didn't answer.";
}
