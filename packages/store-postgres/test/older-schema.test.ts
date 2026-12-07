/**
 * A database created by an older schema is refused at startup, by name.
 * Before 1.0 an old stored shape is not migrated: opening one must fail loudly
 * rather than run against tables that lack columns the stores read and write.
 */
import { describe, expect, it } from "vitest";
import type { PGlite } from "@electric-sql/pglite";
import { freshPglite } from "./shared-pglite";
import { createPostgresStores, type QueryExecutor } from "../src/host";

function pgliteExecutor(pglite: PGlite): QueryExecutor {
  return {
    async query(text: string, values?: unknown[]) {
      const result = await pglite.query(text, values);
      return { rows: result.rows as Record<string, unknown>[], rowCount: result.affectedRows ?? 0 };
    }
  };
}

describe("older schema is refused at startup (postgres)", () => {
  it("refuses an active_requests table with no queued_at column, naming it", async () => {
    const pglite = await freshPglite();
    // The current active_requests shape minus `queued_at`: what a database
    // written before that column existed looks like.
    await pglite.exec(`
      CREATE TABLE active_requests (
        request_id TEXT PRIMARY KEY, flow_kind TEXT NOT NULL, flow_id TEXT,
        action_name TEXT NOT NULL, session_id TEXT, user_id TEXT NOT NULL,
        org_id TEXT, tenant_id TEXT, source TEXT NOT NULL DEFAULT 'http',
        input TEXT, metadata TEXT, started_at BIGINT NOT NULL,
        last_heartbeat_at BIGINT NOT NULL
      );
    `);

    await expect(createPostgresStores({ executor: pgliteExecutor(pglite) })).rejects.toThrow(
      "this database was created by an older @flow-state-dev/store-postgres schema (active_requests has no queued_at column)"
    );
  });

  it("refuses a wakes table keyed before resolver identity (no resolved_by column)", async () => {
    const pglite = await freshPglite();
    await pglite.exec(`
      CREATE TABLE wakes (
        tenant_key TEXT NOT NULL, session_id TEXT NOT NULL, entry TEXT NOT NULL,
        flow_kind TEXT NOT NULL, user_id TEXT NOT NULL, org_id TEXT NOT NULL,
        due_at BIGINT NOT NULL, land_by BIGINT NOT NULL, version BIGINT NOT NULL,
        created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL,
        PRIMARY KEY (tenant_key, session_id, entry)
      );
    `);

    await expect(createPostgresStores({ executor: pgliteExecutor(pglite) })).rejects.toThrow(
      "wakes has no resolved_by column"
    );
  });

  it("initializes a fresh database, and opens it again", async () => {
    const pglite = await freshPglite();
    const executor = pgliteExecutor(pglite);
    await createPostgresStores({ executor });
    await expect(createPostgresStores({ executor })).resolves.toBeDefined();
  });
});
