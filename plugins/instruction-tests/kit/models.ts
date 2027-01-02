/** Which models a test runs on. The request names the two versions' models, so the server decides what each may be. */
import { modelKey } from "@flow-state-dev/core/helpers";
import { modelName } from "../ui/models";
import { Refused, type Version } from "../ui/rules";

/** What decides the judged checks: the model Settings chooses for hard questions, or the team's when it chooses none. */
export const JUDGE = "intent/reason";

/**
 * What `version` runs on. A teammate on the team's model is answered by the team's model, whatever the
 * request calls it. One with a model of its own goes by maker and model alone: the app calls only the
 * models that are on in Settings, and chooses the account. An app too old to hold calls to that list has
 * no `modelKey` either, so this plugin doesn't start there.
 */
export function runnable({ model, team }: Version): string {
  if (team === true) return "intent/chat";
  const named = modelKey(model);
  if (!/^[^\s:/]+\/\S+$/.test(named) || named.startsWith("intent/")) throw new Refused(`Instruction Tests can't run ${modelName(model)}.`);
  return named;
}
