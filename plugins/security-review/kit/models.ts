/** Which models read the code: the team's own, by type of work. The user picks them in Settings; no request can name one. */
import { describeModelRoute } from "@flow-state-dev/core/models";
import type { BlockContext } from "@flow-state-dev/core/types";
import type { Models } from "../ui/rules";

/** Finds, and reads again after a fix: the model the team answers on. */
export const READS = "intent/chat";
/** Tries to knock a finding down: the model for hard questions, or the team's when none is chosen for those. */
export const DOUBTS = "intent/reason";

/** The models those are now, or null when this server has no key for the team's. A view can't ask: it has no models. */
export function modelsNow(ctx: BlockContext): Models | null {
  const [reader, second] = [ctx.resolveModel.resolveId(READS), ctx.resolveModel.resolveId(DOUBTS)];
  return describeModelRoute(reader).available ? { reader, second } : null;
}
