/**
 * A user's stored board rows, read from the store across every session of
 * theirs: each session keeps its own conversation and plan boards. For tests
 * that check what a board stored, not what a board read answers.
 */
import type { StoreRegistry } from "@flow-state-dev/engine";

/**
 * Every row under `prefix` (`"tasks/"`, `"plan/"`) on the boards of `userId`'s
 * sessions in `orgId`, each with the session whose board holds it.
 */
export async function storedBoardEntries(
  stores: Pick<StoreRegistry, "session" | "resourceState">,
  userId: string,
  orgId: string,
  prefix: string
): Promise<Array<{ session: string; key: string; state: unknown }>> {
  const entries: Array<{ session: string; key: string; state: unknown }> = [];
  for (const record of await stores.session.list({ userId, orgId, parentage: "all" } as never)) {
    for (const [key, value] of Object.entries(await stores.resourceState.getByPrefix("session", record.id, prefix))) {
      entries.push({ session: record.id, key, state: value.state });
    }
  }
  return entries;
}
