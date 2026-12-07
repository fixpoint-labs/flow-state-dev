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
 * A flow's resolved fills: for each declaring block the build walk reached,
 * each of its declarations and the blocks that fill it, in order (empty when
 * nothing fills it).
 */
export type HookFills = ReadonlyMap<
  BlockDefinition<any, any>,
  ReadonlyMap<HookDeclaration, readonly BlockDefinition<any, any>[]>
>;

/**
 * The block a definition's fills are resolved under: its original when it is
 * an adapted copy (see `BlockDefinition.hookOwner`), else itself. The resolver
 * keys by it and the engine looks fills up by it.
 *
 * @internal
 */
export function hookIdentityOf(block: BlockDefinition<any, any>): BlockDefinition<any, any> {
  return block.hookOwner ?? block;
}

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

    // Every declaring block the walk reached gets an entry, even with no
    // fills: the engine refuses a raise from a block that has none, because
    // the flow never saw it and so never resolved its fills.
    const owner = hookIdentityOf(block);
    if (declarations.length > 0 && !resolved.has(owner)) {
      resolved.set(owner, new Map(declarations.map((declaration) => [declaration, []])));
    }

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
      const byDeclaration = resolved.get(owner)!;
      for (const declaration of declared) byDeclaration.set(declaration, [...list]);
    }
  }
  return resolved;
}
