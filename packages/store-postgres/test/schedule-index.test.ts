/**
 * Tests for `createPostgresScheduleIndex` against a PGlite-backed
 * executor. Verifies the contract through the shared conformance suite.
 */
import type { PGlite } from "@electric-sql/pglite";
import { freshPglite } from "./shared-pglite";
import { createScheduleIndexConformanceTests } from "@flow-state-dev/scheduled/testing";
import { createPostgresScheduleIndex } from "../src/schedule-index";
import { initializeSchema } from "../src/schema";
import type { QueryExecutor, TxClient } from "../src/types";

function pgliteExecutor(pg: PGlite): QueryExecutor {
  async function query(text: string, values?: unknown[]) {
    const result = await pg.query(text, values);
    return {
      rows: result.rows as Record<string, unknown>[],
      rowCount: result.affectedRows ?? 0
    };
  }
  return {
    query,
    async beginTx(): Promise<TxClient> {
      await query("BEGIN");
      let settled = false;
      return {
        query,
        async commit() {
          if (settled) return;
          settled = true;
          await query("COMMIT");
        },
        async rollback() {
          if (settled) return;
          settled = true;
          await query("ROLLBACK");
        }
      };
    }
  };
}

// Each conformance test gets this file's PGlite with an empty schema.
createScheduleIndexConformanceTests("postgres (pglite)", {
  async createIndex() {
    const pg = await freshPglite();
    const executor = pgliteExecutor(pg);
    await initializeSchema(executor);
    return createPostgresScheduleIndex(executor);
  }
});
