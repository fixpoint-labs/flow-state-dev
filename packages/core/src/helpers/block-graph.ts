// FIX-1336.
/**
 * Walking a block graph — every block reachable from a set of roots.
 *
 * Its own module because its callers have nothing else in common: `defineFlow`
 * resolves dispatch targets from this walk (and collects flow-config
 * requirements and block-declared resources off it), `generator` walks what a
 * function-valued `tools` slot returned, and `defineFlow` imports `generator`,
 * so neither can host it. Written once rather than per caller because a check that traverses
 * one level shallower than the walk it mirrors is invisible: it type-checks, it
 * runs, and it silently passes the case it was written to catch.
 */
import type { BlockDefinition } from "../types/block";

// FIX-1074; FIX-1578.
/**
 * A generator's **statically declared** tools, or nothing.
 *
 * `tools` is a `ToolsSlot` — an array, or a function resolved per call with the
 * input and context in hand. Only the array is knowable at definition time, and
 * the function form is genuinely unknowable rather than merely inconvenient:
 * what it returns depends on runtime values that do not exist yet. That is why
 * `generator` re-walks what the function returned, once it has.
 *
 * Read off `staticTools`, never `config.tools`: `generator()` rewrites
 * `config.tools` into one resolver whenever a `uses` capability contributes
 * tools, so the authored array is only reliably there.
 */
function staticTools(block: BlockDefinition): readonly BlockDefinition[] {
  return block.staticTools ?? [];
}

// FIX-925; FIX-1074; FIX-1578.
/**
 * Every block reachable from the roots, through composition AND through a
 * generator's static `tools` array.
 *
 * **The tool edge is here because a board can be handed to a model as a tool**
 * (`tools: [board.drain]`). Without it a board
 * reached only that way was invisible to the walk: its dispatchers went
 * unresolved, so the first time the model called the tool the board failed on
 * a configuration the author had every reason to think was supported.
 *
 * Resource collection takes the same walk: composition bubbles a child's
 * declarations into its parent, but a tool does not, so a block reached only
 * as a generator's tool would otherwise never register what it declares.
 *
 * A block is visited once: blocks are shared freely (one handler across several
 * actions) and a router route may point back up the tree, so revisits and cycles
 * are ordinary rather than exceptional.
 */
export function walkBlockGraph(roots: readonly BlockDefinition[]): BlockDefinition[] {
  const seen = new Set<BlockDefinition>();
  const queue: BlockDefinition[] = [...roots];
  while (queue.length > 0) {
    const block = queue.pop()!;
    if (seen.has(block)) continue;
    seen.add(block);
    // Rescue handlers installed via `config.rescue` are already folded into
    // `childBlocks` by `buildBlock`.
    queue.push(...(block.childBlocks ?? []));
    queue.push(...staticTools(block));
    queue.push(...carriedHookBlocks(block.declaredResources));
  }
  return [...seen];
}

// FIX-3143 D1.
/**
 * The hook blocks the collections in `resources` carry
 * (`DefinedResourceCollection.__hookBlocks`). A collection is written from
 * any block that declares it, so the one place every writer shares is the
 * declaration: a flow that declares the collection places its hook blocks.
 * Each has no placing block, so only a kit's fills reach it.
 */
export function carriedHookBlocks(resources: Readonly<Record<string, unknown>> | undefined): readonly BlockDefinition[] {
  if (resources === undefined) return [];
  return Object.values(resources).flatMap(
    (resource) => (resource as { readonly __hookBlocks?: readonly BlockDefinition[] } | undefined)?.__hookBlocks ?? []
  );
}
