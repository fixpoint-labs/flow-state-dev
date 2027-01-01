/**
 * The name of a session the user started with a teammate: a few words on what it is about, written by the
 * *small helper jobs* model beside the teammate's answer. The user's own name for it stands
 * (`sessionTitleGenerator`'s `once`), and one with nothing to go on yet is named on a later line.
 */
import { defineMixin, sequencer, utility } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { FILING_SESSION_STATE_KEY, isDerivedWorkerSessionId, TASK_ID_STATE_KEY } from "@flow-state-dev/workforce";
import { z } from "zod";

/** Whether the turn is in a session the user started: a main session, and one opened for a task or a message, has no name to give. */
function userStarted(ctx: BlockContext): boolean {
  const state = ctx.session.state as Readonly<Record<string, unknown>>;
  return !isDerivedWorkerSessionId(ctx.session.identity.id) && state[FILING_SESSION_STATE_KEY] === undefined && state[TASK_ID_STATE_KEY] === undefined;
}

/** On every teammate: names its sessions as they start, without holding the answer back. */
export const sessionTitleMixin = defineMixin({
  name: "workstationSessionTitle",
  presets: {
    default: ["title"],
    title: {
      hooks: {
        answerStarted: [
          sequencer({ name: "workstation-session-title", inputSchema: z.unknown() }).sideChainIf(
            (_input, ctx) => userStarted(ctx),
            utility.sessionTitleGenerator({ name: "session-title", model: "intent/utility", once: true }),
          ),
        ],
      },
    },
  },
});
