/**
 * Where a block's own lifecycle point runs its fills.
 *
 * @internal
 */
import { blockPathBranch } from "../blocks/internal/block-instance-id";

/**
 * The path segment a block's own lifecycle point (`blockCompleted`,
 * `blockErrored`) runs its fills under: `hook[<name>][<n>]`. The hook's name is
 * escaped as a branch name is (`blockPathBranch`'s escaping, reused).
 */
export function blockPathHook(hookName: string, call: number): string {
  return `hook${blockPathBranch(hookName).slice("branch".length)}[${call}]`;
}
