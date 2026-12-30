/**
 * Where a hook raised outside a placing block runs its hook block or fills.
 *
 * @internal
 */
import { blockPathBranch } from "../blocks/internal/block-instance-id";

/** `[<value>]`, escaped as a branch name is (`blockPathBranch`'s escaping, reused). */
function escapedBracket(value: string): string {
  return blockPathBranch(value).slice("branch".length);
}

/**
 * The path segment a hook runs under, beneath the block that raises it:
 * `hook[<name>][<n>]` for a block's own lifecycle point (`blockCompleted`,
 * `blockErrored`), its `n`th raise; or `hook[<name>][<k1>][<k2>]…` for a hook
 * block a collection carries, keyed by what the raise is about, so a durable
 * replay of the same raise finds its recorded run. The hook's name and each
 * key are escaped as a branch name is.
 */
export function blockPathHook(hookName: string, call: number | readonly string[]): string {
  const at = typeof call === "number" ? `[${call}]` : call.map(escapedBracket).join("");
  return `hook${escapedBracket(hookName)}${at}`;
}
