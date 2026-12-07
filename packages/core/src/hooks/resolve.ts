/**
 * The fill resolver: one flow's hooks, checked and resolved as the flow is built.
 *
 * It runs over the closure `defineFlow`'s second walk already built, so it adds
 * no walk of its own. The registry is per flow and keyed by the hook's
 * identity: no module-global state.
 *
 * Every way to fill a point passes through here, in one order. Today the one
 * source is the declaring block's own `hooks` config. Every block declares the
 * two block lifecycle points (`blockCompleted`, `blockErrored`) without saying
 * so; the request and action points are filled from `request.hooks` and an
 * entry's `hooks`, which the runtime reads off the flow.
 */
import type { BlockDefinition } from "../types/block";
import type { HookDeclaration, HookDefinition } from "./define-hook";
import { BLOCK_LIFECYCLE_DECLARATIONS, LIFECYCLE_HOOKS } from "./lifecycle";

/**
 * A flow's resolved fills: for each declaring block, each of its declarations
 * and the blocks that fill it, in order. A declaration nothing fills is absent.
 */
export type HookFills = ReadonlyMap<
  BlockDefinition<any, any>,
  ReadonlyMap<HookDeclaration, readonly BlockDefinition<any, any>[]>
>;

/**
 * Check and resolve every hook the reachable blocks declare and fill.
 *
 * Refuses, naming the flow:
 * - two different hooks with one name;
 * - a fill on a block that does not declare that point.
 *
 * @internal
 */
export function resolveHookFills(kind: string, blocks: readonly BlockDefinition<any, any>[]): HookFills {
  // The lifecycle points come first, so a `defineHook` of a flow's own under
  // one of their names is refused as a second hook with that name.
  const registry = new Map<string, HookDefinition>(LIFECYCLE_HOOKS.map((hook) => [hook.name, hook]));
  const register = (block: BlockDefinition<any, any>, hook: HookDefinition): void => {
    const existing = registry.get(hook.name);
    if (existing === undefined) {
      registry.set(hook.name, hook);
      return;
    }
    if (existing !== hook) {
      throw new Error(
        `Flow "${kind}": two hooks are named "${hook.name}" (block "${block.name}" declares the second). ` +
          "A hook name means one point in a flow: import the one defineHook() result, or rename one."
      );
    }
  };

  const resolved = new Map<BlockDefinition<any, any>, Map<HookDeclaration, readonly BlockDefinition<any, any>[]>>();
  for (const block of blocks) {
    const own = block.declaredHooks ?? [];
    for (const declaration of own) register(block, declaration.hook);
    // Every block declares `blockCompleted` and `blockErrored` without saying so.
    const declarations = [...own, ...BLOCK_LIFECYCLE_DECLARATIONS];

    const fills = block.config.hooks;
    if (fills === undefined) continue;
    for (const [name, list] of Object.entries(fills)) {
      const declared = declarations.filter((declaration) => declaration.hook.name === name);
      if (declared.length === 0) {
        throw new Error(
          `Flow "${kind}": block "${block.name}" fills hook "${name}", but "${block.name}" does not declare "${name}". ` +
            "A block's hooks config fills only the points that block declares (.hook() in a sequencer, declares in a handler), " +
            "and the two every block has, blockCompleted and blockErrored."
        );
      }
      if (list.length === 0) continue;
      const byDeclaration = resolved.get(block) ?? new Map();
      for (const declaration of declared) byDeclaration.set(declaration, [...list]);
      resolved.set(block, byDeclaration);
    }
  }
  return resolved;
}
