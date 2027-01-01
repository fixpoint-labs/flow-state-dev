/** Which models read the code: the ones the user chose on the screen, or the team's own by type of work. */
import { describeModelRoute } from "@flow-state-dev/core/models";
import type { BlockContext, GeneratorModel } from "@flow-state-dev/core/types";
import { pinned } from "./account";

/** The team's models now, for when none was chosen: the one it answers on, and the one for hard questions. Null when this server has no key for the first. A view can't ask: it has no models. */
export function modelsNow(ctx: BlockContext): { reader: string; second: string } | null {
  const [reader, second] = [ctx.resolveModel.resolveId("intent/chat"), ctx.resolveModel.resolveId("intent/reason")];
  return reachable(reader) ? { reader, second: reachable(second) ? second : reader } : null;
}
/** Every account a call can go to. Without them, a gateway's key counts only for the few makers the framework knows. */
const ACCOUNTS = { routeOrder: ["direct", "openrouter", "vercel"] };
/** Whether `id` names one model, and this server has a key for it. */
export const reachable = (id: string): boolean => /^[\w.-]+[/:]\S+$/.test(id) && !id.startsWith("intent/") && describeModelRoute(id, process.env, ACCOUNTS).available;

/** The model `id` through one account, and no other model: a backup from Settings would be sent the code although nobody chose it. `via` is that account as the app's list has it. */
export function only(ctx: BlockContext, id: string, via: string | undefined): GeneratorModel {
  const known = describeModelRoute(id, process.env, ACCOUNTS);
  return ctx.resolveModel(pinned(id, via ?? (known.available ? known.via : "")));
}
