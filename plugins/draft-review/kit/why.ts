/**
 * What the user is told when a round fails: what went wrong, and what they can do about it. Rounds run
 * on the team's model with the user's own keys, so nearly every failure is one only they can put right.
 */
import { containsSecret } from "@flow-state-dev/core";

/** Thrown when the second answer still can't be placed in the document. */
export class Misfit extends Error {}

const SAFE = "Your comments are safe: send them again.";
const PICK = "or choose another Model in Settings";

/** What the resolver and providers say, most telling first, as [their words, ours, what to do]. */
const REASONS: readonly (readonly [RegExp, string, string])[] = [
  [/no model is configured/i, "This version of Draft Review needs a newer Workstation.", "Update Workstation first."],
  [/no provider available|not installed|failed to load/i, "Workstation has no key that reaches the team's model.", "Add one under Keys in Settings, or choose another Model there, and restart Workstation."],
  [/budget|quota|credit|billing|payment|\b402\b/i, "The key for the team's model has no credit left or has reached its limit.", `Add credit or raise the limit with its provider, ${PICK}.`],
  [/api[ -]?key|x-api-key|unauthori[sz]ed|authenticat|\b401\b/i, "The key for the team's model wasn't accepted.", "Check it in Settings, under Keys."],
  [/rate.?limit|too many requests|overloaded|\b(429|529)\b/i, "The team's model is too busy right now.", "Wait a minute first."],
  [/context.?(length|window)|too long|maximum context/i, "The document is too long for the team's model.", `Review it in parts, ${PICK}.`],
  [/fetch failed|cannot connect|network|ECONN|ENOTFOUND|ETIMEDOUT|timed? ?out|socket/i, "The team's model couldn't be reached.", "Check your internet connection first."],
  [/does not exist|not.?found|no access|not have access|permission|forbidden|not allowed|\b(403|404)\b/i, "Your key can't use the team's model.", `Give the key access to it with its provider, ${PICK}.`],
];

/** What the model answered. The team's model fails as a group of one, with a line that names it before its words. */
const saidBy = (error: Error): string => /^ {2}\S+\/\S+: ([\s\S]*)$/m.exec(error.message)?.[1] ?? error.message;

/** The provider's own first sentence, unless a key might be in it. */
function quoted(said: string): string {
  const first = said.replace(/\s+/g, " ").trim().split(/(?<=[.!?]) /)[0]!.slice(0, 160);
  return first === "" || containsSecret(said) ? "" : ` It said: “${first}”`;
}

/** Why the round failed with `error`, for the review to show. */
export function whyFailed(error: unknown): string {
  const failure = error instanceof Error ? error : new Error(String(error));
  if (failure instanceof Misfit || failure.name === "OutputValidationError") {
    return `The model answered twice, but its changes didn't fit the document. Try fewer comments at once. ${SAFE}`;
  }
  const said = saidBy(failure);
  const reason = REASONS.find(([words]) => words.test(said));
  const told = reason === undefined ? `The team's model didn't answer.${quoted(said)}` : `${reason[1]} ${reason[2]}`;
  return `The new version couldn't be written. ${told} ${SAFE}`;
}
