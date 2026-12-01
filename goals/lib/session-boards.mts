/**
 * Read the task boards a user's sessions keep, straight off a host's stores.
 *
 * Each session keeps its own board (a session-scoped ledger), so a check that
 * wants every task a user's conversations hold reads every session of theirs.
 * Each row comes back with `board`, the id of the session whose board holds
 * it: a task's own `session` field is its filing setting, never its board.
 */

/** The two stores this reads, as a host's runtime holds them. */
export type BoardStores = {
  session: { list(query: never): Promise<unknown> };
  resourceState: {
    getByPrefix(scopeType: "session", scopeId: string, prefix: string): Promise<Record<string, { state: unknown }>>;
  };
};

/**
 * Every row under `prefix` (the conversation board's `tasks/` by default) on
 * the board of each of `userId`'s sessions in `orgId`, with the session that
 * holds it.
 */
export async function sessionBoardRows<T extends object>(
  stores: BoardStores,
  userId: string,
  orgId: string,
  prefix = "tasks/",
): Promise<Array<T & { board: string }>> {
  const rows: Array<T & { board: string }> = [];
  const sessions = (await stores.session.list({ userId, orgId, parentage: "all" } as never)) as Array<{ id: string }>;
  for (const session of sessions) {
    for (const value of Object.values(await stores.resourceState.getByPrefix("session", session.id, prefix))) {
      rows.push({ ...(value.state as T), board: session.id });
    }
  }
  return rows;
}
