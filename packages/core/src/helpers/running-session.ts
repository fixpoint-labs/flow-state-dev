/**
 * The running session's identity, read where a context may have none: a user
 * or org view, whose `ctx.session` refuses every use with `NoSessionError`.
 */
import type { ScopeIdentity } from "../types/scope";

/**
 * The running session's identity, or `undefined` where there is none (a user
 * or org view, or a context with no `session`). Any failure other than
 * `NoSessionError` propagates.
 */
export function runningSessionOf(ctx: { readonly session?: { readonly identity?: ScopeIdentity } }): ScopeIdentity | undefined {
  try {
    return ctx.session?.identity;
  } catch (error) {
    if (error instanceof Error && error.name === "NoSessionError") return undefined;
    throw error;
  }
}
