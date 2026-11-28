/**
 * Resolve a `ResourceCollectionRef` from the unified `ctx.resources` registry
 * by its accessor key.
 *
 * Lives at the tasks layer so both the skills runtime and the durable
 * task-board capability share one lookup without the task board importing
 * from `skills`.
 *
 * Resolution strategy:
 *   1. Direct lookup by accessor key — `ctx.resources[key]`.
 *   2. Fall back to `ctx.resources.get(key)` — typed registry path.
 *   3. As a last resort, scan `ctx.resources.list()` for a ref whose pattern
 *      starts with `${key}/`.
 *
 * Returns `undefined` when the collection isn't registered. Callers decide
 * whether that's a hard error or a soft "not available" condition.
 */

import type {
  BlockContext,
  ResourceCollectionRef,
} from "@flow-state-dev/core/types";

function looksLikeCollectionRef(value: unknown): value is ResourceCollectionRef {
  return (
    typeof value === "object" &&
    value !== null &&
    "pattern" in value &&
    "create" in value
  );
}

/**
 * Resolve a resource collection ref from the unified resource registry: the
 * running context's, or another session's (`{ resources: ctx.resources.at({ session }) }`).
 */
export function resolveResourceCollection(
  ctx: Pick<BlockContext, "resources">,
  key: string
): ResourceCollectionRef | undefined {
  const registry = ctx.resources;
  if (!registry) return undefined;

  // 1. Direct property lookup — accessor keys are exposed on the registry.
  const direct = registry[key];
  if (looksLikeCollectionRef(direct)) return direct;

  // 2. Typed `get(key)` if the registry exposes one.
  if (typeof registry.get === "function") {
    const ref = registry.get(key);
    if (looksLikeCollectionRef(ref)) return ref;
  }

  // 3. Pattern-prefix scan via list().
  if (typeof registry.list === "function") {
    for (const entry of registry.list()) {
      if (looksLikeCollectionRef(entry) && entry.pattern.startsWith(`${key}/`)) {
        return entry;
      }
    }
  }
  return undefined;
}
