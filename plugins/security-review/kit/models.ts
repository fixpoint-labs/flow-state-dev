/** Which models read the code: the ones the user chose on the screen, or the team's own by type of work. */
import { describeModelRoute } from "@flow-state-dev/core/models";
import type { BlockContext, GeneratorModel, GeneratorModelResult } from "@flow-state-dev/core/types";

/** The team's models now, for when none was chosen: the one it answers on, and the one for hard questions. Null when this server has no key for the first. A view can't ask: it has no models. */
export function modelsNow(ctx: BlockContext): { reader: string; second: string } | null {
  const [reader, second] = [ctx.resolveModel.resolveId("intent/chat"), ctx.resolveModel.resolveId("intent/reason")];
  return reachable(reader) ? { reader, second: reachable(second) ? second : reader } : null;
}
/** Every account a call can go to. Without them, a gateway's key counts only for the few makers the framework knows. */
const ACCOUNTS = { routeOrder: ["direct", "openrouter", "vercel"] };
/** Whether `id` names one model, and this server has a key for it. */
export const reachable = (id: string): boolean => /^[\w.-]+[/:]\S+$/.test(id) && !id.startsWith("intent/") && describeModelRoute(id, process.env, ACCOUNTS).available;

/** A model's own name: no maker, no account, dots as dashes. */
const bare = (id: string) => id.split(/[/:]/).at(-1)!.replaceAll(".", "-").toLowerCase();
/** The model `id` and no other. When a backup from Settings answers in its place, that answer isn't used: it would stand under the wrong name. */
export function only(ctx: BlockContext, id: string): GeneratorModel {
  const model = ctx.resolveModel(id);
  const own = async (answer: Promise<GeneratorModelResult>) => {
    const result = await answer;
    const { fellBackFrom = [], actual = id } = result.resolvedIdentity ?? {};
    if (fellBackFrom.length > 0 && !bare(actual).startsWith(bare(id))) throw new Error(`${id} didn't answer, and another model did.`);
    return result;
  };
  const step = model.generateStep?.bind(model);
  return { modelId: model.modelId, generate: (options) => own(model.generate(options)), ...(step === undefined ? {} : { generateStep: (options) => own(step(options)) }) };
}
