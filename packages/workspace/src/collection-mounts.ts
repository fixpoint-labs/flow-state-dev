/**
 * Which resource collections on a block context can be mounted into a place.
 *
 * One rule for every door onto the projection: the bash blocks, the bash
 * capability's prompt, `createBashTool` and the Claude Code workspace all
 * discover their mounts here, so a collection one of them can project is one
 * all of them can. Each door adds only what is its own (bash's scratch
 * folder, Claude Code's outcome log) on top.
 */
import { getPatternPrefix, isParameterizedPattern } from "@flow-state-dev/core/types";
import type { JsonObject, ResourceCollectionRef } from "@flow-state-dev/core/types";

/** A collection named for mounting: its key, or its key and whether a flush writes back to it. */
export type CollectionMountSpec = string | { key: string; writable?: boolean };

/** A collection that can be mounted: its key, its folder in the place, and whether a flush writes back to it. */
export interface CollectionMount {
  key: string;
  collection: ResourceCollectionRef<JsonObject>;
  prefix: string;
  writable: boolean;
}

/**
 * Why a collection on the context gets no mount:
 *
 * - `no-prefix`: its pattern names no folder, so it would own every loose file.
 * - `projected`: a read-through projection. It answers the collection
 *   duck-type, but its `list` is paged, so hydrate throws, and it has no
 *   mutators for a flush to write through.
 * - `parameterized`: its prefix stops at the first parameter, and the flush
 *   addresses entries by a string key, which core refuses for that pattern.
 */
export type CollectionMountSkip = "no-prefix" | "projected" | "parameterized";

/** A collection spec as its key and write flag. */
export function collectionMountSpec(spec: CollectionMountSpec): { key: string; writable?: boolean } {
  return typeof spec === "string" ? { key: spec } : spec;
}

/** Duck-type check: is this entry on `ctx.resources` a collection ref? */
function isCollectionRef(value: unknown): value is ResourceCollectionRef<JsonObject> {
  if (value === null || typeof value !== "object") return false;
  const v = value as Record<string, unknown>;
  return typeof v.pattern === "string" && typeof v.list === "function";
}

/**
 * Every collection ref in `resources` that can be mounted, narrowed by an
 * explicit spec list or an `exclude` list, each at its pattern prefix.
 * Entries that are not collection refs (the registry's own `get` and `list`)
 * are passed over; a collection that cannot be mounted is skipped and
 * `onSkip` hears why. Sorted longest prefix first, so nested prefixes
 * (`a/b/**`) come before their parents (`a/**`).
 */
export function mountsOf(
  resources: object | undefined,
  explicit: readonly CollectionMountSpec[] | undefined,
  exclude: readonly string[] | undefined,
  onSkip?: (key: string, pattern: string, why: CollectionMountSkip) => void,
): CollectionMount[] {
  const excludeSet = new Set(exclude ?? []);
  const wantByKey = explicit ? new Map(explicit.map(collectionMountSpec).map((s) => [s.key, s])) : undefined;
  const mounts: CollectionMount[] = [];
  for (const [key, value] of Object.entries(resources ?? {})) {
    if (wantByKey ? !wantByKey.has(key) : excludeSet.has(key)) continue;
    if (!isCollectionRef(value)) continue;
    // The brand separates a projection from a collection; the shape does not.
    if ((value as { projected?: unknown }).projected === true) {
      onSkip?.(key, value.pattern, "projected");
      continue;
    }
    const prefix = getPatternPrefix(value.pattern);
    if (!prefix) {
      onSkip?.(key, value.pattern, "no-prefix");
      continue;
    }
    if (isParameterizedPattern(value.pattern)) {
      onSkip?.(key, value.pattern, "parameterized");
      continue;
    }
    mounts.push({ key, collection: value, prefix, writable: wantByKey?.get(key)?.writable ?? true });
  }
  mounts.sort((a, b) => b.prefix.length - a.prefix.length);
  return mounts;
}
