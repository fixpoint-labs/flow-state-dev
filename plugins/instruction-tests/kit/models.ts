/** Which models a test runs on. The request names the two versions' models, so both are checked here. */
import { describeModelRoute } from "@flow-state-dev/core/models";
import { listed, modelName } from "../ui/models";
import { Refused, type Version } from "../ui/rules";

/** What decides the judged checks: the model Settings chooses for hard questions, or the team's when it chooses none. */
export const JUDGE = "intent/reason";

/**
 * What `version` runs on. A teammate on the team's model is answered by the team's model, whatever the
 * request calls it. One with a model of its own goes by the gateway and dated version it is written
 * with, once it names a listed model: refuses one a test may not run, or that this server has no key for.
 */
export function runnable({ model, team }: Version): string {
  if (team === true) return "intent/chat";
  if (listed(model) === undefined) throw new Refused(`Instruction Tests can't run ${modelName(model)}.`);
  if (!describeModelRoute(model).available) throw new Refused(`There is no key here for ${modelName(model)}.`);
  return model;
}
