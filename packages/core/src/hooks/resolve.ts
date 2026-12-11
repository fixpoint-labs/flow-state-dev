/**
 * The fill resolver: one flow's hooks, checked and resolved as the flow is built.
 *
 * It runs over the closure `defineFlow`'s second walk already built, so it adds
 * no walk of its own. The registry is per flow and keyed by the hook's
 * identity: no module-global state.
 *
 * A hook is placed as a block (`h.block`, `h.handler()`), and each placement
 * gets its own fills, in one order (epic ER-2, FIX-3196 D1): the placing
 * block's own `hooks` config, then the capabilities its own `uses` lists, in
 * `uses` order ({@link hookSourcesOf}), then a kit's fills (in install order,
 * the app's last), which reach the flow on its session config
 * (`./kit-fills`). Every block has the two block lifecycle points
 * (`blockCompleted`, `blockErrored`), filled from the same two sources of its
 * own; the request and action points are filled from `request.hooks`, an
 * entry's `hooks` and a kit's request-point fills, which
 * `resolveLifecycleFills` resolves and the runtime reads off the flow.
 */
import type { BlockDefinition } from "../types/block";
import type { HookSlotFill } from "../kit/define-kit";
import type { HookFillsConfig, HookPoint } from "./define-hook";
import { BLOCK_LIFECYCLE_DECLARATIONS, ENTRY_POINTS, LIFECYCLE_HOOKS, REQUEST_POINTS } from "./lifecycle";

/**
 * A flow's resolved fills: for each block the build walk reached, each point
 * it runs (its two lifecycle points and, for a hook block, the hook it places)
 * and the blocks that fill it there, in order (empty when nothing fills it).
 */
export type HookFills = ReadonlyMap<
  BlockDefinition<any, any>,
  ReadonlyMap<HookPoint, readonly BlockDefinition<any, any>[]>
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
 * Whether a kit fill is for a request point, which `resolveLifecycleFills`
 * resolves. Refuses the points a kit never fills: the action and block
 * lifecycle points, which a kit has no hook block to target.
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

/** One hook block the walk reached: its hook, the names it is placed under, and the block that places it. */
type Placement = {
  readonly hook: HookPoint;
  readonly isDefault: boolean;
  /** Every name a copy of it is placed under, for `.at()`. */
  readonly names: Set<string>;
  placer?: BlockDefinition<any, any>;
  /** Where each fill came from, in order, for a refusal. */
  readonly from: string[];
};

/**
 * Check and resolve every hook the reachable blocks place and fill.
 *
 * Refuses, naming the flow:
 * - two different hooks with one name;
 * - one hook block placed by two blocks (fills are looked up per placement);
 * - a fill for a hook its block places nowhere;
 * - a kit fill `.at(name)` that names no hook block of that point in the
 *   flow, or names more than one (block names can repeat);
 * - on a hook with an `outputSchema`, a default block (`h.block`) with more
 *   than one fill, or with none when the schema can't parse `{}`.
 *
 * @param kitFills A kit's fills for placed points (not the request points), as
 *   the session config carries them. Each joins every placement of its point,
 *   or the one `.at()` names, after that placement's own fills.
 * @returns The fills; for each placed hook block, the name of the block that
 *   places it; and the kit fills that joined a placement here. One no
 *   placement takes joins nothing, and is not in `joined`.
 * @internal
 */
export function resolveHookFills(
  kind: string,
  blocks: readonly BlockDefinition<any, any>[],
  kitFills: readonly HookSlotFill[] = []
): {
  readonly fills: HookFills;
  readonly placers: ReadonlyMap<BlockDefinition<any, any>, string>;
  readonly joined: ReadonlySet<HookSlotFill>;
} {
  // The lifecycle points come first, so a `defineHook` of a flow's own under
  // one of their names is refused as a second hook with that name.
  const registry = new Map<string, HookPoint>(LIFECYCLE_HOOKS.map((hook) => [hook.name, hook]));
  const register = (by: string, hook: HookPoint): void => {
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

  // Every hook block the walk reached, by identity (a `.rescue()` copy is its original).
  const placements = new Map<BlockDefinition<any, any>, Placement>();
  for (const block of blocks) {
    const placed = block.hookPlacement;
    if (placed === undefined) continue;
    register(`hook block "${block.name}"`, placed.hook);
    const id = hookIdentityOf(block);
    const placement = placements.get(id) ?? { hook: placed.hook, isDefault: placed.isDefault, names: new Set<string>(), from: [] };
    placement.names.add(block.name);
    placements.set(id, placement);
  }

  // The block that places each: the one whose children list it. Each
  // `h.block` read is a block of its own, so one placed twice was read once.
  const placedBy = new Map<BlockDefinition<any, any>, BlockDefinition<any, any>[]>();
  for (const parent of blocks) {
    const placer = hookIdentityOf(parent);
    for (const child of parent.childBlocks ?? []) {
      const placement = child.hookPlacement === undefined ? undefined : placements.get(hookIdentityOf(child));
      if (placement === undefined) continue;
      if (placement.placer !== undefined && placement.placer !== placer) {
        throw new Error(
          `Flow "${kind}": hook block "${child.name}" (hook "${placement.hook.name}") is placed by both a ${placement.placer.kind} ` +
            `"${placement.placer.name}" and a ${placer.kind} "${placer.name}". Its fills are looked up per placement, so read ` +
            `${placement.hook.name}.block once per placement: each read makes a block of its own.`
        );
      }
      if (placement.placer === undefined) {
        placement.placer = placer;
        placedBy.set(placer, [...(placedBy.get(placer) ?? []), hookIdentityOf(child)]);
      }
    }
  }

  const resolved = new Map<BlockDefinition<any, any>, Map<HookPoint, BlockDefinition<any, any>[]>>();
  const append = (owner: BlockDefinition<any, any>, hook: HookPoint, list: readonly BlockDefinition<any, any>[], from: string): void => {
    const byHook = resolved.get(owner)!;
    byHook.set(hook, [...byHook.get(hook)!, ...list]);
    placements.get(owner)?.from.push(...list.map((fill) => `fill "${fill.name}" (from ${from})`));
  };
  // Every block the walk reached gets an entry, even with no fills: the
  // engine refuses a block that has none, because the flow never saw it and
  // so never resolved its fills.
  for (const block of blocks) {
    const owner = hookIdentityOf(block);
    if (resolved.has(owner)) continue;
    const byHook = new Map<HookPoint, BlockDefinition<any, any>[]>(BLOCK_LIFECYCLE_DECLARATIONS.map(({ hook }) => [hook, []]));
    const placement = placements.get(owner);
    if (placement !== undefined) byHook.set(placement.hook, []);
    resolved.set(owner, byHook);
  }

  // Every source's fills, in ER-2 order, read once per block identity, so a
  // copy the walk reaches beside its original adds nothing twice.
  const read = new Set<BlockDefinition<any, any>>();
  for (const block of blocks) {
    const owner = hookIdentityOf(block);
    if (read.has(owner)) continue;
    read.add(owner);
    for (const source of hookSourcesOf(block)) {
      for (const [name, list] of Object.entries(source.hooks)) {
        const lifecycle = BLOCK_LIFECYCLE_DECLARATIONS.find(({ hook }) => hook.name === name);
        if (lifecycle !== undefined) {
          append(owner, lifecycle.hook, list, source.from());
          continue;
        }
        const targets = (placedBy.get(owner) ?? []).filter((id) => placements.get(id)!.hook.name === name);
        if (targets.length === 0) {
          throw new Error(
            `Flow "${kind}": ${source.from()} fills hook "${name}", but "${block.name}" places no "${name}" hook block. ` +
              `A fill reaches the hook blocks its block places (.tap(h.block), .step(h.block), a h.handler() step) and the two ` +
              "every block has, blockCompleted and blockErrored; a capability's fill reaches only a block whose own uses lists it."
          );
        }
        for (const target of targets) append(target, placements.get(target)!.hook, list, source.from());
      }
    }
  }

  // A kit's fills, after each placement's own (ER-2's order), in the order the
  // slot merged them.
  const joined = new Set<HookSlotFill>();
  for (const fill of kitFills) {
    register(`a kit's fill "${fill.block.name}"`, fill.hook);
    const targets = [...placements].filter(
      ([, placement]) => placement.hook === fill.hook && (fill.at === undefined || placement.names.has(fill.at))
    );
    if (fill.at !== undefined && targets.length !== 1) {
      throw new Error(
        targets.length === 0
          ? `Flow "${kind}": a kit fills "${fill.hook.name}" at block "${fill.at}" (fill "${fill.block.name}"), ` +
              `but no hook block named "${fill.at}" in this flow places "${fill.hook.name}".`
          : `Flow "${kind}": a kit fills "${fill.hook.name}" at block "${fill.at}" (fill "${fill.block.name}"), ` +
              `and ${targets.length} hook blocks named "${fill.at}" place it: block names can repeat, so .at() must name exactly one. ` +
              "Rename one (h.block.as({ name }), or name on h.handler()), or fill the point without .at()."
      );
    }
    if (targets.length > 0) joined.add(fill);
    for (const [owner, placement] of targets) append(owner, placement.hook, [fill.block], "a kit");
  }

  // The default block returns one value (FIX-3196 O1, O2).
  const placers = new Map<BlockDefinition<any, any>, string>();
  for (const [owner, placement] of placements) {
    if (placement.placer !== undefined) placers.set(owner, placement.placer.name);
    const schema = placement.hook.outputSchema;
    if (!placement.isDefault || schema === undefined) continue;
    const where = placement.placer === undefined ? "placed by no block (an entry's own block)" : `placed by ${placement.placer.kind} "${placement.placer.name}"`;
    const count = resolved.get(owner)!.get(placement.hook)!.length;
    if (count > 1) {
      throw new Error(
        `Flow "${kind}": hook "${placement.hook.name}" has an outputSchema, so its default block (${where}) returns one fill's answer, ` +
          `but ${count} fill it: ${placement.from.join(", ")}. Place a ${placement.hook.name}.handler() that combines their answers, or fill it once.`
      );
    }
    if (count === 0 && !schema.safeParse({}).success) {
      throw new Error(
        `Flow "${kind}": hook "${placement.hook.name}" ${where} has no fills, so its default block returns its outputSchema's ` +
          `empty value, but the outputSchema can't parse {}. Give its fields defaults, fill it, or place a ${placement.hook.name}.handler().`
      );
    }
  }
  return { fills: resolved, placers, joined };
}
