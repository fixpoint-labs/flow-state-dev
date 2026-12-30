/**
 * Internal session ids: the prefix that reserves a session to the server's
 * own runs, and the check for one. A leaf module beside the transport
 * sources, so the routes and the host can each refuse the prefix without
 * importing anything else.
 *
 * It is for a session whose id server code derives from values a caller can
 * know (a flow, an org, a user), so that every boot finds the same one. A
 * session row is keyed by its id and the tenant, not the flow, and belongs to
 * the user who created it. Without a reserved prefix, a second user who
 * computed the id and created the session first, on any flow of the store,
 * would lock its owner out.
 *
 * So no caller-facing transport may create a session under the prefix or run
 * in one. Only an internal dispatch may name one, and its `source` is stamped
 * by the dispatch seam, never by a caller. An in-process `runAction` passes
 * through none of these checks. The session's owner still lists and reads it,
 * as a schedule session's does.
 *
 * Colon-free, as the schedule and write prefixes are: the session storage key
 * is `${tenant}:${sessionId}`.
 */

/** Every internal session id starts with this; no caller-facing transport may name one. */
export const INTERNAL_SESSION_PREFIX = "fsd-internal.";

/** Whether `id` (bare, or tenant-namespaced as `tenant:id`) is an internal session's. */
export function isInternalSessionId(id: string): boolean {
  return id.startsWith(INTERNAL_SESSION_PREFIX) || id.includes(`:${INTERNAL_SESSION_PREFIX}`);
}

/** A client or a caller-facing dispatch named an internal session: only the server's own run does. */
export class InternalSessionIdError extends Error {
  constructor(readonly sessionId: string) {
    super(`Session "${sessionId}" is an internal session, the server's to create and run in: a client can't name one.`);
    this.name = "InternalSessionIdError";
  }
}
