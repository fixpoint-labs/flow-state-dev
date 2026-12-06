/**
 * Resolve the typed entry a dispatched request runs: for an action, the
 * `ActionCore` (handler block plus execution policy) every dispatch type shares.
 *
 * The engine's half of addressing: the envelope's trusted `source` decides the
 * dispatch type (`transport-sources.ts`), and `core`'s `resolveEntry` reads
 * exactly that type's one map with no fallback:
 *
 * - `public` — a caller-addressed `ActionConfig` in `flow.actions` (HTTP / MCP),
 *   named by the caller and authorized per principal;
 * - `internal` / `task` — `flow.internal.actions[name]` / `flow.task.actions[name]`,
 *   dispatched by the seam from inside a running request;
 * - `webhook` / `schedule` — the binding carried inline on its transport map,
 *   selected by the adapter's coordinate in the namespaced metadata slot
 *   (`metadata.webhook` / `metadata.schedule`).
 *
 * An absent entry returns `undefined`, which the caller turns into a named
 * refusal; a dispatch's name is provenance for every type but `public`, so it
 * never falls through to a caller-addressed handler whose key collides. See
 * `packages/core/src/flow/resolve-entry.ts`.
 *
 * Security: `source` is set only by adapters and the dispatch seam, never from
 * a request body, whereas `metadata` on a caller-addressed dispatch is
 * attacker-controlled (the HTTP action endpoint spreads `body.metadata`).
 * Because the type comes from the source and the coordinate is read only for
 * the type it belongs to, a caller POSTing `{ metadata: { webhook: { provider, eventType } } }`
 * to the public action endpoint still resolves a `public` entry by name — it
 * cannot pivot into a webhook, schedule, task or internal handler and run it
 * with forged input and no transport authentication.
 *
 * The one path with no static coordinate is the dynamic schedule, whose
 * core is produced at dispatch time by a resolver — handled upstream by a
 * carried core on the dispatch envelope (`resolvedActionCore`), see
 * `runAction`'s `resolveAction`.
 */
import { resolveEntry as resolveTypedEntry, type EntryCoordinate, type EntryMaps } from "@flow-state-dev/core";
import { dispatchTypeOf } from "./transport-sources";

/**
 * Find the entry for a dispatch, or `undefined` when its type's map declares
 * none (or the source has no type). Callers decide whether that is a hard
 * error (initial dispatch) or a tolerable absence (optional prefetch /
 * token-budget reads).
 */
export function resolveEntry<TEntry>(
  flow: EntryMaps<TEntry>,
  actionName: string,
  source: string | undefined,
  metadata: unknown
): TEntry | undefined {
  const type = dispatchTypeOf(source);
  if (type === undefined) return undefined;
  return resolveTypedEntry(flow, type, actionName, metadata as EntryCoordinate | undefined);
}
