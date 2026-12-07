/**
 * The fill resolver: one flow's hooks, checked and resolved as the flow is built.
 *
 * It runs over the closure `defineFlow`'s second walk already built, so it adds
 * no walk of its own. The registry is per flow and keyed by the hook's
 * identity: no module-global state.
 *
 * Every way to fill a point passes through here, in one order: the declaring
 * block's own `hooks` config, then a kit's fills (in install order, the app's
 * last), which reach the flow on its session config (`./kit-fills`). Every
 * block declares the two block lifecycle points (`blockCompleted`,
 * `blockErrored`) without saying so; the request and action points are filled
 * from `request.hooks`, an entry's `hooks` and a kit's request-point fills,
 * which `resolveLifecycleFills` resolves and the runtime reads off the flow.
 */
import type { BlockDefinition } from "../types/block";
import type { HookSlotFill } from "../kit/define-kit";
import type { HookDeclaration, HookDefinition } from "./define-hook";
import { BLOCK_LIFECYCLE_DECLARATIONS, ENTRY_POINTS, LIFECYCLE_HOOKS, REQUEST_POINTS } from "./lifecycle";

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
 * Whether a kit fill is for a request point, which `resolveLifecycleFills`
 * resolves. Refuses the points a kit never fills: the action and block
 * lifecycle points, which a kit has no declaring block to target.
 *
 * @internal
 */
export function isRequestPointFill(kind: string, fill: HookSlotFill): boolean {
  const lifecycle = LIFECYCLE_HOOKS.find((hook) => hook === fill.hook);
  if (lifecycle === undefined) return false;
  if ((REQUEST_POINTS as readonly string[]).includes(lifecycle.name)) {
    if (fill.at !== undefined) {
      throw new Error(
        `Flow "${kind}": a kit fills "${lifecycle.name}" at block "${fill.at}", but the request raises "${lifecycle.name}", ` +
          `not a block. Fill it without .at().`
      );
    }
    return true;
  }
  const where = (ENTRY_POINTS as readonly string[]).includes(lifecycle.name) ? "an entry's hooks" : "a block's own hooks config";
  throw new Error(
    `Flow "${kind}": a kit fills "${lifecycle.name}" (block "${fill.block.name}"), which a kit's hooks slot does not take. Fill it through ${where}.`
  );
}

/**
 * Check and resolve every hook the reachable blocks declare and fill.
 *
 * Refuses, naming the flow:
 * - two different hooks with one name;
 * - a fill on a block that does not declare that point;
 * - a kit fill `.at(name)` that names no declaring block of that point in the
 *   flow, or names more than one (block names can repeat).
 *
 * @param kitFills A kit's fills for points blocks declare (not the request
 *   points), as the session config carries them. Each joins every declaring
 *   block of its point, or the one `.at()` names, after that block's own.
 * @internal
 */
export function resolveHookFills(
  kind: string,
  blocks: readonly BlockDefinition<any, any>[],
  kitFills: readonly HookSlotFill[] = []
): HookFills {
  // The lifecycle points come first, so a `defineHook` of a flow's own under
  // one of their names is refused as a second hook with that name.
  const registry = new Map<string, HookDefinition>(LIFECYCLE_HOOKS.map((hook) => [hook.name, hook]));
  const register = (by: string, hook: HookDefinition): void => {
    const existing = registry.get(hook.name);
    if (existing === undefined) {
      registry.set(hook.name, hook);
      return;
    }
    if (existing !== hook) {
      throw new Error(
        `Flow "${kind}": two hooks are named "${hook.name}" (${by} names the second). ` +
          "A hook name means one point in a flow: import the one defineHook() result, or rename one."
      );
    }
  };

  const resolved = new Map<BlockDefinition<any, any>, Map<HookDeclaration, readonly BlockDefinition<any, any>[]>>();
  for (const block of blocks) {
    const own = block.declaredHooks ?? [];
    for (const declaration of own) register(`block "${block.name}"`, declaration.hook);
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

  // A kit's fills, after each block's own (ER-2's order), in the order the
  // slot merged them.
  for (const fill of kitFills) {
    register(`a kit's fill "${fill.block.name}"`, fill.hook);
    const targets: [BlockDefinition<any, any>, HookDeclaration[]][] = [];
    for (const [owner, byDeclaration] of resolved) {
      if (fill.at !== undefined && owner.name !== fill.at) continue;
      const declared = [...byDeclaration.keys()].filter((declaration) => declaration.hook === fill.hook);
      if (declared.length > 0) targets.push([owner, declared]);
    }
    if (fill.at !== undefined && targets.length !== 1) {
      throw new Error(
        targets.length === 0
          ? `Flow "${kind}": a kit fills "${fill.hook.name}" at block "${fill.at}" (fill "${fill.block.name}"), ` +
              `but no block named "${fill.at}" in this flow declares "${fill.hook.name}".`
          : `Flow "${kind}": a kit fills "${fill.hook.name}" at block "${fill.at}" (fill "${fill.block.name}"), ` +
              `and ${targets.length} blocks named "${fill.at}" declare it (${targets.map(([owner]) => `a ${owner.kind} "${owner.name}"`).join(", ")}): ` +
              "block names can repeat, so .at() must name exactly one. Rename one, or fill the point without .at()."
      );
    }
    for (const [owner, declared] of targets) {
      const byDeclaration = resolved.get(owner)!;
      for (const declaration of declared) byDeclaration.set(declaration, [...byDeclaration.get(declaration)!, fill.block]);
    }
  }
  return resolved;
}
