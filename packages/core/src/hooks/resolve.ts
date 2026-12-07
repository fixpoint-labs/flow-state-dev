/**
 * The fill resolver: one flow's hooks, checked and resolved as the flow is built.
 *
 * It runs over the closure `defineFlow`'s second walk already built, so it adds
 * no walk of its own. The registry is per flow and keyed by the hook's
 * identity: no module-global state.
 *
 * Every way to fill a point passes through here, in one order (epic ER-2):
 * the declaring block's own `hooks` config, then the capabilities its own
 * `uses` lists, in `uses` order ({@link hookSourcesOf}). Every block declares the
 * two block lifecycle points (`blockCompleted`, `blockErrored`) without saying
 * so; the request and action points are filled from `request.hooks` and an
 * entry's `hooks`, which the runtime reads off the flow.
 */
import type { BlockDefinition } from "../types/block";
import type { HookDeclaration, HookDefinition, HookFillsConfig } from "./define-hook";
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

/** One source of a block's fills. */
type HookSource = {
  /** Who listed the fill, for a refusal: the block's config, or a capability's preset. */
  readonly from: () => string;
  readonly hooks: HookFillsConfig;
};

/**
 * A block's fill sources, in the order its fills run: the block's own `hooks`
 * config, then each capability its own `uses` lists, in `uses` order. The
 * resolver reads these; `filledPointsOf` reads the same two fields, so a point
 * the resolver fills is never skipped at run time.
 *
 * @internal
 */
export function hookSourcesOf(block: BlockDefinition<any, any>): HookSource[] {
  return [
    ...(block.config.hooks === undefined ? [] : [{ from: () => `block "${block.name}"`, hooks: block.config.hooks }]),
    ...(block.capabilityHooks ?? []).map((entry) => ({
      from: () => `capability "${entry.capability}" (preset "${entry.preset}"), which block "${block.name}" lists in uses,`,
      hooks: entry.hooks
    }))
  ];
}

/**
 * The names of the points a block's own config and its capabilities fill,
 * computed once as the block is built. A block lifecycle point is raised only
 * when it is in this set.
 *
 * @internal
 */
export function filledPointsOf(
  config: HookFillsConfig | undefined,
  capabilityHooks: readonly { readonly hooks: HookFillsConfig }[]
): ReadonlySet<string> {
  const points = new Set<string>();
  for (const hooks of [...(config === undefined ? [] : [config]), ...capabilityHooks.map((entry) => entry.hooks)]) {
    for (const [name, list] of Object.entries(hooks)) if (list.length > 0) points.add(name);
  }
  return points;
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

    // Every source's fills, in ER-2 order, gathered per block and then set,
    // so a copy the walk reaches beside its original resolves to one list.
    const gathered = new Map<HookDeclaration, BlockDefinition<any, any>[]>();
    for (const source of hookSourcesOf(block)) {
      for (const [name, list] of Object.entries(source.hooks)) {
        const declared = declarations.filter((declaration) => declaration.hook.name === name);
        if (declared.length === 0) {
          throw new Error(
            `Flow "${kind}": ${source.from()} fills hook "${name}", but "${block.name}" does not declare "${name}". ` +
              "A fill reaches only a block that declares its point (.hook() in a sequencer, declares in a handler, " +
              "and the two every block has, blockCompleted and blockErrored); a capability's fill reaches only a block " +
              "whose own uses lists it."
          );
        }
        for (const declaration of declared) gathered.set(declaration, [...(gathered.get(declaration) ?? []), ...list]);
      }
    }
    const byDeclaration = resolved.get(owner)!;
    for (const [declaration, list] of gathered) byDeclaration.set(declaration, list);
  }
  return resolved;
}
