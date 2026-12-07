/**
 * The fill resolver: one flow's hooks, checked and resolved as the flow is built.
 *
 * It runs over the closure `defineFlow`'s second walk already built, so it adds
 * no walk of its own. The registry is per flow and keyed by the hook's
 * identity: no module-global state.
 *
 * Every way to fill a point passes through here, in one order. Today the one
 * source is the declaring block's own `hooks` config.
 */
import type { BlockDefinition } from "../types/block";
import type { HookDeclaration, HookDefinition } from "./define-hook";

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
  const registry = new Map<string, HookDefinition>();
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
    const declarations = block.declaredHooks ?? [];
    for (const declaration of declarations) register(block, declaration.hook);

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
            "A block's hooks config fills only the points that block declares (.hook() in a sequencer, declares in a handler)."
        );
      }
      const byDeclaration = resolved.get(owner)!;
      for (const declaration of declared) byDeclaration.set(declaration, [...list]);
    }
  }
  return resolved;
}
