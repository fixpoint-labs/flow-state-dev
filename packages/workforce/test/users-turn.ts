// FIX-3540.
/**
 * A test's stand-in for the worker door's user-turn mark, for a block a test
 * mounts as a plain action (a routine verb, a model turn) in place of asking the
 * worker on its door. Only tests: a host never marks a turn this way.
 */
import { handler, sequencer } from "@flow-state-dev/core";
import type { BlockDefinition } from "@flow-state-dev/core/types";
import { z } from "zod";
import { USER_TURN_STATE } from "../src/standing-rules/user-turn-read";

const markUsersTurn = handler({
  name: "test-mark-users-turn",
  inputSchema: z.unknown(),
  outputSchema: z.object({}),
  requestStateSchema: z.object({ [USER_TURN_STATE]: z.boolean().optional() }),
  execute: async (_input, ctx) => {
    await ctx.request.patchState({ [USER_TURN_STATE]: true });
    return {};
  }
});

/** `block`, run as a turn the user's own message started. */
export function asUsersTurn<B extends BlockDefinition<any, any>>(block: B): B {
  return sequencer({ name: `${block.name}-as-users-turn`, inputSchema: block.inputSchema }).tap(markUsersTurn).step(block) as unknown as B;
}
