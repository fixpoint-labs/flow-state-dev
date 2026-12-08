/**
 * Kit fills: the blocks a kit's hooks slot merged, as a flow receives them.
 *
 * A kit installs flows it did not define (an app's own worker flows), so its
 * fills cannot ride a block's config. They ride the session config the kit
 * hands every such flow, under {@link SESSION_HOOK_FILLS}, and `defineFlow`
 * reads them there as one source of the fill resolver, after the declaring
 * block's own config and before nothing else: kits in install order, the
 * app's last, as the slot merged them.
 *
 * Framework-facing, like `SESSION_REQUEST_END_HOOK`: set by the package that
 * builds the session config, never written by a flow author.
 */
import type { HookSlotFill } from "../kit/define-kit";

/** The session-config slot a kit's merged hook fills ride into the flows it serves. */
export const SESSION_HOOK_FILLS: unique symbol = Symbol.for("@flow-state-dev/session-hook-fills");

/** What sits under {@link SESSION_HOOK_FILLS}: the kit's fills, in order. */
export type SessionHookFills = readonly HookSlotFill[];

/**
 * The kit fills a session config carries, checked: each a `{ hook, block }`.
 * Empty when it carries none.
 *
 * @internal
 */
export function kitFillsOf(kind: string, session: unknown): SessionHookFills {
  const fills = (session as { [SESSION_HOOK_FILLS]?: unknown } | undefined)?.[SESSION_HOOK_FILLS];
  if (fills === undefined) return [];
  if (!Array.isArray(fills)) {
    throw new Error(`Flow "${kind}": the session config's kit fills must be a list.`);
  }
  for (const fill of fills as HookSlotFill[]) {
    if (fill?.hook?.kind !== "hook" || typeof fill?.block?.name !== "string") {
      throw new Error(`Flow "${kind}": a kit fill on its session config is not a hook and a block.`);
    }
  }
  return fills as SessionHookFills;
}
