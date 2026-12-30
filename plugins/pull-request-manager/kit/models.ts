/** Which models review: the ones the user chose on the screen, or the team's own. */
import { describeModelRoute } from "@flow-state-dev/core/models";
import type { BlockContext, GeneratorModel, GeneratorModelResult } from "@flow-state-dev/core/types";
import { pinned } from "./account";

/** The model the team answers on, or null when this server has no key for it. A view can't ask: it has no models. */
export function teamModel(ctx: BlockContext): string | null {
  const id = ctx.resolveModel.resolveId("intent/chat");
  return reachable(id) ? id : null;
}
/** Every account a call can go to. Without them, a gateway's key counts only for the few makers the framework knows. */
const ACCOUNTS = { routeOrder: ["direct", "openrouter", "vercel"] };
/** Whether `id` names one model, and this server has a key for it. */
export const reachable = (id: string): boolean => /^[\w.-]+[/:]\S+$/.test(id) && !id.startsWith("intent/") && describeModelRoute(id, process.env, ACCOUNTS).available;

/** The model `id` through one account, and no other model. `onFail` hears why a call gave nothing. */
export function only(ctx: BlockContext, id: string, via: string | undefined, onFail: (why: string) => void): GeneratorModel {
  const failed = (error: unknown): never => {
    onFail((error instanceof Error ? error.message : String(error)).replace(/\s+/g, " ").slice(0, 300));
    throw error;
  };
  const heard = async (answer: () => Promise<GeneratorModelResult>) => {
    try {
      return await answer();
    } catch (error) {
      return failed(error);
    }
  };
  const known = describeModelRoute(id, process.env, ACCOUNTS);
  let model: GeneratorModel;
  try {
    model = ctx.resolveModel(pinned(id, via ?? (known.available ? known.via : "")));
  } catch (error) {
    return failed(error);
  }
  const step = model.generateStep?.bind(model);
  return { modelId: model.modelId, generate: (options) => heard(() => model.generate(options)), ...(step === undefined ? {} : { generateStep: (options) => heard(() => step(options)) }) };
}
