/**
 * What the user is told when a round fails: what went wrong, and what they can do about it. Models are
 * asked on the user's own keys, so nearly every failure is one only they can put right.
 */
import { containsSecret } from "@flow-state-dev/core";
import { revisers, routeOf } from "./models";

/** Thrown when the second answer still can't be placed in the document. */
export class Misfit extends Error {}

const SAFE = "Your comments are safe: send them again.";
const KEYS = "in Settings, under Keys";
const NAMES: Readonly<Record<string, string>> = { "openai key": "OpenAI", "anthropic key": "Anthropic", "google key": "Google" };

/** What providers say, most telling first, as [their words, ours, what to do]. */
const REASONS: readonly (readonly [RegExp, (who: string) => string, string])[] = [
  [/no provider available|not installed|failed to load/i, (who) => `Teammates can't run ${who}'s models with the key it has.`, `Add a key for OpenAI, Anthropic or a gateway ${KEYS}.`],
  [/budget|quota|credit|billing|payment|\b402\b/i, (who) => `${who} says this key has no credit left or has reached its limit.`, `Add credit or raise the limit with that provider, or add another provider's key ${KEYS}.`],
  [/api[ -]?key|x-api-key|unauthori[sz]ed|authenticat|\b401\b/i, (who) => `${who} didn't accept its key.`, `Check the key ${KEYS}.`],
  [/rate.?limit|too many requests|overloaded|\b(429|529)\b/i, (who) => `${who} is too busy right now.`, "Wait a minute first."],
  [/context.?(length|window)|too long|maximum context/i, (who) => `The document is too long for ${who}.`, "Review it in parts."],
  [/fetch failed|cannot connect|network|ECONN|ENOTFOUND|ETIMEDOUT|timed? ?out|socket/i, (who) => `${who} couldn't be reached.`, "Check your internet connection first."],
  [/does not exist|not.?found|no access|not have access|permission|forbidden|not allowed|\b(403|404)\b/i, (who) => `${who} doesn't let this key use the models Draft Review needs.`, `Give the key access to them with that provider, or add another provider's key ${KEYS}.`],
];

/** What each model answered. A group of models fails as one error, with a line for each try. */
function triesOf(error: Error): { model: string | null; said: string }[] {
  const lines = [...error.message.matchAll(/^ {2}(\S+\/\S+): (.*)$/gm)];
  return lines.length > 0 ? lines.map(([, model, said]) => ({ model: model!, said: said! })) : [{ model: revisers()[0] ?? null, said: error.message }];
}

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
  if (revisers().length === 0 && /no provider available|no available models/i.test(failure.message)) {
    return `Draft Review writes with a model of its own, and Teammates has no model key to run it on. Add one for OpenAI, Anthropic or a gateway ${KEYS}, and restart Teammates. Your comments are safe: then send them again.`;
  }
  const told = new Map<string, readonly [string, string]>();
  for (const { model, said } of triesOf(failure)) {
    const via = model === null ? null : routeOf(model);
    const who = via === null ? "The model's provider" : (NAMES[via] ?? via);
    if (told.has(who)) continue;
    const reason = REASONS.find(([words]) => words.test(said));
    told.set(who, reason === undefined ? [`${who} didn't answer.${quoted(said)}`, ""] : [reason[1](who), reason[2]]);
  }
  const all = [...told.values()];
  return ["The new version couldn't be written.", ...all.map(([what]) => what), ...new Set(all.map(([, todo]) => todo).filter((todo) => todo !== "")), SAFE].join(" ");
}
