/** Which models a test runs on. The request names the two versions' models, so both are checked here. */
import { describeModelRoute } from "@flow-state-dev/core/models";
import { listed, modelName } from "../ui/models";
import { Refused } from "../ui/rules";

/** The models that may judge, first the one to prefer. Never one from the request. */
const JUDGES = ["openai/gpt-6-sol", "anthropic/claude-sonnet-5-6", "google/gemini-3.8-flash", "openai/gpt-6-luna", "anthropic/claude-haiku-5-5"];

/** The listed model `model` names. Refuses one a test may not run, or that this server has no key for. */
export function runnable(model: string): string {
  const found = listed(model);
  if (found === undefined) throw new Refused(`Instruction Tests can't run ${modelName(model)}.`);
  if (!describeModelRoute(found).available) throw new Refused(`There is no key here for ${modelName(found)}.`);
  return found;
}
/** The model that decides the judged checks. */
export function pickJudge(): string {
  const found = JUDGES.find((model) => describeModelRoute(model).available);
  if (found === undefined) throw new Refused("There is no key here for a model that can judge.");
  return found;
}
