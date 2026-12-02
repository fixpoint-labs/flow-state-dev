/**
 * PostgreSQL ActiveRequestRegistry implementation.
 * Tracks in-flight requests with heartbeat timestamps for stale detection.
 */

import {
  type ActiveRequestEntry,
  type ActiveRequestRegistry,
  deserializeActiveRequestRow,
  serializeActiveRequestRow
} from "@flow-state-dev/engine/host";
import type { QueryExecutor } from "./types";

export type PostgresActiveRequestRegistryOptions = {
  // FIX-999.
  /**
   * Whether this registry's rows are visible to every process in the deployment.
   *
   * Answered by the CONSTRUCTION, not by the package name. A pooled or
   * connection-string store talks to a real server every worker connects to, so
   * it is shared. An injected `{ executor }` — documented as PGlite-capable —
   * is process-local, and declaring it shared would enable liveness on a
   * registry no other worker can see, which is exactly the false answer the gate
   * exists to prevent. Defaults to `false`: a caller that does not say gets the
   * fail-closed answer.
   */
  sharedAcrossProcesses?: boolean;
};

export function createPostgresActiveRequestRegistry(
  executor: QueryExecutor,
  options: PostgresActiveRequestRegistryOptions = {}
): ActiveRequestRegistry {
  return {
    sharedAcrossProcesses: options.sharedAcrossProcesses === true,

    async register(entry: ActiveRequestEntry): Promise<void> {
      const values = serializeActiveRequestRow(entry);
      await executor.query(
        // `queued_at = EXCLUDED.queued_at` is load-bearing on the conflict
        // path, not boilerplate (FIX-999). The worker's claim IS this upsert
        // colliding with the host's enqueue-time row, and the claiming entry
        // carries no `queuedAt`. Omitting the assignment would leave the old
        // marker in place, so the row would read as forever-queued: never
        // reaped, and reported live long after the worker died.
        `INSERT INTO active_requests
          (request_id, flow_kind, flow_id, action_name, session_id, user_id, org_id,
           tenant_id, source, input, metadata, started_at, last_heartbeat_at,
           queued_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
        ON CONFLICT(request_id) DO UPDATE SET
          flow_kind = EXCLUDED.flow_kind,
          flow_id = EXCLUDED.flow_id,
          action_name = EXCLUDED.action_name,
          session_id = EXCLUDED.session_id,
          user_id = EXCLUDED.user_id,
          org_id = EXCLUDED.org_id,
          tenant_id = EXCLUDED.tenant_id,
          source = EXCLUDED.source,
          input = EXCLUDED.input,
          metadata = EXCLUDED.metadata,
          started_at = EXCLUDED.started_at,
          last_heartbeat_at = EXCLUDED.last_heartbeat_at,
          queued_at = EXCLUDED.queued_at`,
        values
      );
    },

    async heartbeat(requestId: string): Promise<void> {
      await executor.query(
        "UPDATE active_requests SET last_heartbeat_at = $1 WHERE request_id = $2",
        [Date.now(), requestId]
      );
    },

    async deregister(requestId: string): Promise<void> {
      await executor.query(
        "DELETE FROM active_requests WHERE request_id = $1",
        [requestId]
      );
    },

    async listStale(thresholdMs: number): Promise<ActiveRequestEntry[]> {
      const cutoff = Date.now() - thresholdMs;
      const result = await executor.query(
        "SELECT * FROM active_requests WHERE last_heartbeat_at < $1",
        [cutoff]
      );
      return result.rows.map((row) => deserializeActiveRequestRow(row as Record<string, unknown>));
    },

    async listAll(): Promise<ActiveRequestEntry[]> {
      const result = await executor.query("SELECT * FROM active_requests");
      return result.rows.map((row) => deserializeActiveRequestRow(row as Record<string, unknown>));
    },

    async get(requestId: string): Promise<ActiveRequestEntry | undefined> {
      const result = await executor.query(
        "SELECT * FROM active_requests WHERE request_id = $1",
        [requestId]
      );
      if (result.rows.length === 0) return undefined;
      return deserializeActiveRequestRow(result.rows[0] as Record<string, unknown>);
    }
  };
}
