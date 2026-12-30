/** Which models review: the ones the user chose on the screen, or the team's own. */
import { describeModelRoute } from "@flow-state-dev/core/models";
import type { BlockContext, GeneratorModel, GeneratorModelResult } from "@flow-state-dev/core/types";

/** The model the team answers on, or null when this server has no key for it. A view can't ask: it has no models. */
export function teamModel(ctx: BlockContext): string | null {
  const id = ctx.resolveModel.resolveId("intent/chat");
  return reachable(id) ? id : null;
}
/** Every account a call can go to. Without them, a gateway's key counts only for the few makers the framework knows. */
const ACCOUNTS = { routeOrder: ["direct", "openrouter", "vercel"] };
/** Whether `id` names one model, and this server has a key for it. */
export const reachable = (id: string): boolean => /^[\w.-]+[/:]\S+$/.test(id) && !id.startsWith("intent/") && describeModelRoute(id, process.env, ACCOUNTS).available;

/** A model's own name: no maker, no account, dots as dashes. */
const bare = (id: string) => id.split(/[/:]/).at(-1)!.replaceAll(".", "-").toLowerCase();
/**
 * The model `id` and no other. When a backup from Settings answers in its place, that answer isn't used: it would
 * stand under the wrong name. `onFail` hears why a call gave nothing.
 */
export function only(ctx: BlockContext, id: string, onFail: (why: string) => void): GeneratorModel {
  const heard = async <T>(call: () => Promise<T> | T): Promise<T> => {
    try {
      return await call();
    } catch (error) {
      onFail((error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 300));
      throw error;
    }
  };
  const own = (answer: () => Promise<GeneratorModelResult>) =>
    heard(async () => {
      const result = await answer();
      const { fellBackFrom = [], actual = id } = result.resolvedIdentity ?? {};
      if (fellBackFrom.length > 0 && !bare(actual).startsWith(bare(id))) throw new Error(`It didn’t answer (${fellBackFrom[0]!.reason}), and ${actual} did in its place. That answer wasn’t used.`);
      return result;
    });
  let model: GeneratorModel;
  try {
    model = ctx.resolveModel(id);
  } catch (error) {
    onFail(error instanceof Error ? error.message : String(error));
    throw error;
  }
  const step = model.generateStep?.bind(model);
  return { modelId: model.modelId, generate: (options) => own(() => model.generate(options)), ...(step === undefined ? {} : { generateStep: (options) => own(() => step(options)) }) };
}
