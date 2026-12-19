/**
 * Teammates' session resolver (workforce's `messages.resolveSession`): `main:<worker id>` names that
 * worker's main session, its one conversation with the user, the one the page opens for it
 * (`ensureWorkerSession({ worker })`, at the derived address for the turn's own user and organization
 * and the worker's flow). Anything else, and `main:<id>` for a worker not on the roster, is returned as
 * given, so workforce's check refuses a name that isn't a session.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { deriveWorkerSessionId, type SessionResolver, type WorkerInstallation } from "@flow-state-dev/workforce";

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
