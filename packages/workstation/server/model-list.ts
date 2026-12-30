/**
 * The models Workstation may call and offers. It starts from the list core ships (`MODEL_LIST`), every model
 * on, or from an install's own (`models`) when it writes one. Settings saves only what was turned off
 * (`modelsOff`) and added (`modelsAdded`), never a copy of the list. Its own file, with no server code: the
 * server and the Settings screen both read it.
 */
import { MODEL_LIST, modelKey } from "@flow-state-dev/core/helpers";

/** Whether two ids name one model, in either spelling of an Anthropic version (`5-6`, `5.6`). */
export const sameModel = (a: string, b: string): boolean => modelKey(a) === modelKey(b);
/** Whether `ids` names `id`, in either spelling. */
export const namesModel = (ids: readonly string[], id: string): boolean => ids.some((each) => sameModel(each, id));

const shippedModel = (id: string) => MODEL_LIST.find((shipped) => sameModel(shipped.id, id));

/** What `id` reads as on the page: its name when we ship it, else the id. */
export const modelName = (id: string): string => shippedModel(id)?.name ?? id;

/** Whether `id` can write a reply. An evaluator's model only answers checks, so no field offers it. */
export const canReply = (id: string): boolean => shippedModel(id)?.evaluatorOnly !== true;

/** The list an install starts from: its own `models` when set, each without the account it names, else the shipped one. */
export const startingModels = (models: readonly string[] | undefined): readonly string[] => models?.map(modelKey) ?? MODEL_LIST.map((shipped) => shipped.id);

/** The only models an install calls: the team's own first, which can't be off, then its starting list and those it added, less the ones it turned off. */
export function enabledModels({ model, models, off = [], added = [] }: { model: string; models?: readonly string[]; off?: readonly string[]; added?: readonly string[] }): string[] {
  const enabled = [model];
  for (const id of [...startingModels(models), ...added]) if (!namesModel(off, id) && !namesModel(enabled, id)) enabled.push(id);
  return enabled;
}

/** Whether `model` names the account that serves it (`openrouter:…`). A teammate saved with one runs on the team's model: Settings chooses the account. */
export const namesGateway = (model: unknown): boolean => typeof model === "string" && /^(openrouter|vercel):/.test(model.trim());
