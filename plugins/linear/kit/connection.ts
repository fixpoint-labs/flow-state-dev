/** Linear's key, and the check on what other people wrote there. */
import { utility } from "@flow-state-dev/core";

export const keyOf = () => process.env.LINEAR_API_KEY?.trim() || undefined;

/** Asked of the model the team uses for small jobs, then the team's own. The check takes no `intent/` name, so each is resolved first. */
export const outsideText = {
  warn: async (text, ctx) => {
    const ids = ["intent/utility", "intent/chat"].map((intent) => ctx.resolveModel.resolveId(intent)).filter((id) => !id.startsWith("intent/"));
    return ids.length === 0 ? utility.outsideTextLine({ verdict: "unchecked" }) : utility.outsideTextCheck({ model: [...new Set(ids)] }).warn(text, ctx);
  },
} as Pick<utility.OutsideTextCheck, "warn"> as utility.OutsideTextCheck;
