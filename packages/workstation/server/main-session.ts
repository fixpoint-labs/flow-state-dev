/**
 * Workstation's main sessions: the rule every teammate's prompt carries (`mainSessionMixin`), and the
 * session resolver (workforce's `messages.resolveSession`): `main:<worker id>` names that
 * worker's main session, the one it always has with the user beside any the user starts, which the page opens for it
 * (`ensureWorkerSession({ worker })`, at the derived address for the turn's own user and organization
 * and the worker's flow). Anything else, and `main:<id>` for a worker not on the roster, is returned as
 * given, so workforce's check refuses a name that isn't a session.
 */
import { defineMixin } from "@flow-state-dev/core";
import type { BlockContext } from "@flow-state-dev/core/types";
import { deriveWorkerSessionId, type SessionResolver, type WorkerInstallation } from "@flow-state-dev/workforce";
import { sessionTitleMixin } from "./session-title.ts";
import { waitingCardsMixin } from "./waiting-card.ts";

/** What a main session's name starts with, before the worker's id. */
const MAIN = "main:";

/**
 * The resolver, reading the installation when a tell runs.
 *
 * @param installation The workforce installation, once the kit has hired it.
 */
export function mainSessionResolver(installation: () => WorkerInstallation | undefined): SessionResolver {
  return async (ctx: BlockContext, session: string) => {
    if (!session.startsWith(MAIN)) return session;
    const id = session.slice(MAIN.length);
    const on = installation();
    const { userId, orgId } = ctx.session.identity as { userId?: string; orgId?: string };
    if (on === undefined || userId === undefined || orgId === undefined) return session;
    const worker = await on.rosterWorker(ctx, id);
    if (worker === undefined) return session;
    return deriveWorkerSessionId({ userId, orgId, flow: worker.flow, criteria: { worker: worker.id } });
  };
}

/**
 * The rule, on every teammate's prompt, the team's and the ones the user hires: tell a teammate's main
 * session when the user should be part of it.
 */
const mainSessionMixin = defineMixin({
  name: "workstationMainSession",
  presets: {
    default: ["context"],
    context: {
      context:
        "Each teammate has one **main session** with the user, beside any other sessions the user starts with it. " +
        "When the user should be part of something you tell a teammate (plan it with the user, anything it must take up with them), tell " +
        '`{ session: "main:<id>" }`: `main:` followed by the teammate\'s id. A tell by id goes on the board you ' +
        "share with that teammate, which the user doesn't read: keep that for news between the two of you.",
    },
  },
});

/** What a teammate has for its sessions with the user: the rule for its main one, a name for each the user starts, and, for one whose file picks it, the tool that shows a waiting task's card. */
export const sessionMixins = [mainSessionMixin, sessionTitleMixin, waitingCardsMixin];
