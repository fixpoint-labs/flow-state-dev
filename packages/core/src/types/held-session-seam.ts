// FIX-2686; FIX-2942 D1.
/**
 * The held-session seam: how a framework package reads a session the server
 * itself recorded, in a run that untrusted input started.
 *
 * `ctx.resources.at({ session })` refuses such a run every session but its
 * own, because the session it names may come from what the outsider wrote. A
 * task board's own reads name a session no one typed: the one a claim was
 * verified on, or the one a task session was opened for. Those go through
 * here, past that one refusal. Every other check stays: the session must
 * still be the running owner's.
 *
 * Framework-facing, on `core/internal` only. Never pass a session or a task id
 * a model, a payload or a caller named.
 */
import type { AcrossSessionsCollection, SessionReachTarget } from "./resource";
import type { BlockContext } from "./block";

/** The slot the engine's resource registry answers a held session's reads under. */
export const HELD_SESSION_SEAM: unique symbol = Symbol.for("@flow-state-dev/held-session-seam");

/** `ctx.resources`' two reads of other sessions, for a session the server recorded. */
export interface HeldSessionSeam {
  at(target: SessionReachTarget): BlockContext["resources"];
  acrossSessions(): Record<string, AcrossSessionsCollection | undefined>;
}

/** The reads of a session the server recorded; `ctx.resources`' own where the registry has no seam (a hand-built test context). */
export function heldSessionReach(ctx: Pick<BlockContext, "resources">): HeldSessionSeam {
  const seam = (ctx.resources as unknown as { readonly [HELD_SESSION_SEAM]?: HeldSessionSeam })[HELD_SESSION_SEAM];
  return seam ?? (ctx.resources as unknown as HeldSessionSeam);
}
