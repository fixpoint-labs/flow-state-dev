// FIX-2086.
/**
 * The worker's steer context. The row is the conversation ledger
 * on the board of the session its birth state names (`./birth-state-board`): the one
 * it was born for, or the routing conversation in a workstream's session. An
 * inline plan step reads its task's steers; a step takes none of its own.
 */
import { defineCapability } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { createSteerContext } from "@flow-state-dev/orchestration/internal";
import { boardSessionFromBirthState } from "./birth-state-board";
import { conversationLedgerAt, conversationLedgerResources } from "./ledger";

const steerContext = createSteerContext({
  resolve: async (ctx: BlockContext) => {
    const session = boardSessionFromBirthState(ctx);
    return session === undefined ? undefined : conversationLedgerAt(ctx, session);
  }
});

/** One instance per turn: compose it once, beside the task tools. */
export const taskSteers = defineCapability({
  name: "taskSteers",
  resources: { ...conversationLedgerResources },
  presets: {
    steers: { context: (input, ctx) => steerContext(input, ctx) },
    default: ["steers"]
  }
});
