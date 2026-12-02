import type Database from "better-sqlite3";
import {
  type ActiveRequestEntry,
  type ActiveRequestRegistry,
  deserializeActiveRequestRow,
  serializeActiveRequestRow
} from "@flow-state-dev/engine/host";

export function createSQLiteActiveRequestRegistry(
  db: Database.Database
): ActiveRequestRegistry {
  const registerStmt = db.prepare(`
    INSERT OR REPLACE INTO active_requests
      (request_id, flow_kind, flow_id, action_name, session_id, user_id, org_id,
       tenant_id, source, input, metadata, started_at, last_heartbeat_at,
       queued_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const heartbeatStmt = db.prepare(
    "UPDATE active_requests SET last_heartbeat_at = ? WHERE request_id = ?"
  );

  const deregisterStmt = db.prepare(
    "DELETE FROM active_requests WHERE request_id = ?"
  );

  const listStaleStmt = db.prepare(
    "SELECT * FROM active_requests WHERE last_heartbeat_at < ?"
  );

  const listAllStmt = db.prepare("SELECT * FROM active_requests");

  const getStmt = db.prepare(
    "SELECT * FROM active_requests WHERE request_id = ?"
  );

  return {
    // FIX-999.
    /**
     * The database file may be on a volume every worker opens, or on a local
     * disk only this process sees — and this adapter cannot tell which from the
     * handle it is given. Where it cannot know, it declares not
     * shared, so liveness is refused rather than answered wrongly.
     */
    sharedAcrossProcesses: false,

    async register(entry: ActiveRequestEntry): Promise<void> {
      registerStmt.run(...serializeActiveRequestRow(entry));
    },

    async heartbeat(requestId: string): Promise<void> {
      heartbeatStmt.run(Date.now(), requestId);
    },

    async deregister(requestId: string): Promise<void> {
      deregisterStmt.run(requestId);
    },

    async listStale(thresholdMs: number): Promise<ActiveRequestEntry[]> {
      const cutoff = Date.now() - thresholdMs;
      const rows = listStaleStmt.all(cutoff) as Record<string, unknown>[];
      return rows.map(deserializeActiveRequestRow);
    },

    async listAll(): Promise<ActiveRequestEntry[]> {
      const rows = listAllStmt.all() as Record<string, unknown>[];
      return rows.map(deserializeActiveRequestRow);
    },

    async get(requestId: string): Promise<ActiveRequestEntry | undefined> {
      const row = getStmt.get(requestId) as Record<string, unknown> | undefined;
      return row === undefined ? undefined : deserializeActiveRequestRow(row);
    }
  };
}
