/**
 * The one way a handler is built: `handler()`, and the hook block builders
 * (`../hook-block.ts`), which also hand over an `execute` that gets the running
 * definition and the hook the block places. Internal: not on any package entry.
 */
import type { BlockConfig, BlockDefinition } from "../../types/block";
import type { HandlerConfig } from "../handler";
import { buildBlock, type BuildBlockOptions } from "./build-block";
import { resolveCapabilities } from "./resolve-capabilities";

/**
 * Build a handler. `internal` is a builder's own: an `execute` that also gets
 * the running definition, and the hook a hook block places. Without it,
 * `buildBlock` runs the author's `config.execute` with `(input, ctx)` only,
 * and still refuses a handler that has none.
 *
 * @internal
 */
export function buildHandler(
  config: HandlerConfig<any, any, any, any>,
  internal?: Pick<BuildBlockOptions, "execute" | "hookPlacement">
): BlockDefinition<any, any> {
  // retired-name-refusal: `declares` and `ctx.hook()` were how a handler raised a point.
  if ((config as { declares?: unknown }).declares !== undefined) {
    throw new Error(
      `Block "${config.name}": declares was removed. A handler that raises a point mid-work is the hook's placement: ` +
        "h.handler({ execute(input, ctx, { fills, hook }) }), calling hook(fill, value) for each fill. A sequencer places it with .tap(h.block)."
    );
  }
  const { declaredResources, resolvedCapabilities, stateSchema } = resolveCapabilities(config, "handler");

  return buildBlock({
    kind: "handler",
    config: { ...config, stateSchema } as unknown as BlockConfig,
    declaredResources,
    // A handler is a leaf — its OWN declarations equal its bubble-up set
    // (own `resources` + capability-injected resources, no descendants).
    ownDeclaredResources: declaredResources,
    resolvedCapabilities,
    ...internal
  });
}
