/**
 * A collection's entries across the running owner's sessions, every page of
 * them: `acrossSessions()` hands out one page at a time.
 */
import type { HeldSessionSeam } from "../types/held-session-seam";
import type { AcrossSessionsEntry, AcrossSessionsWhere } from "../types/resource";

/**
 * Every entry of collection `name`, each with the session that holds it, or
 * none where the flow installs no such collection in session scope. `where`
 * narrows it in the store's query; `enough` stops paging once that many
 * entries are read, those the caller then drops included. A page can be empty
 * while more follow, so only an absent `next` ends it.
 *
 * `reach` is `ctx.resources`, which refuses a run a webhook started. Pass
 * `heldSessionReach(ctx)` only for a read that starts from what the server
 * recorded, never from an id a model or a caller named.
 */
export async function entriesAcrossSessions(
  reach: Pick<HeldSessionSeam, "acrossSessions">,
  name: string,
  where?: AcrossSessionsWhere,
  enough = Number.POSITIVE_INFINITY
): Promise<AcrossSessionsEntry[]> {
  const across = reach.acrossSessions()[name];
  if (across === undefined) return [];
  const entries: AcrossSessionsEntry[] = [];
  let after: string | undefined;
  do {
    const page = await across.list({ ...(where !== undefined ? { where } : {}), ...(after !== undefined ? { after } : {}) });
    entries.push(...page.entries);
    after = page.next;
  } while (after !== undefined && entries.length < enough);
  return entries;
}
