/**
 * One resource's entry in a session snapshot, found by its key across the
 * snapshot's scopes (session first, then user, then org). A collection's entry
 * carries `count` and/or `prefetched`; a single resource's carries
 * `clientData`/`content`. `kind` says which to find, so a single resource and
 * a collection under one key never answer for each other. Shared by
 * `useResource`, `useResourceContent` and `useResourceCollection`. Not
 * exported from the package.
 */
import type {
  CollectionSnapshotEntry,
  ResourceSnapshotEntry,
  SessionStateSnapshotResponse,
} from "@flow-state-dev/client";

type SnapshotEntry<K extends "single" | "collection"> = K extends "collection"
  ? CollectionSnapshotEntry
  : ResourceSnapshotEntry;

/** The snapshot entry for `ref`, or `undefined` when the snapshot has none of that kind. */
export function findSnapshotResource<K extends "single" | "collection">(
  resources: SessionStateSnapshotResponse["resources"],
  ref: string,
  kind: K
): SnapshotEntry<K> | undefined {
  if (!resources) return undefined;
  for (const scope of ["session", "user", "org"] as const) {
    const scopeResources = resources[scope];
    if (!scopeResources || !(ref in scopeResources)) continue;
    const candidate = scopeResources[ref]!;
    const isCollection = "count" in candidate || "prefetched" in candidate;
    if (isCollection === (kind === "collection")) return candidate as SnapshotEntry<K>;
  }
  return undefined;
}
