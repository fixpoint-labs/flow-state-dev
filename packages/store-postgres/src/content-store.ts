/**
 * PostgreSQL-backed content store.
 *
 * Stores resource content addressed by (scope_type, scope_id, resource_key).
 * Content is stored as TEXT in a dedicated table, separate from scope record JSONB.
 */

import type { ContentStore, StorageScopeType } from "@flow-state-dev/engine/host";
import { keyPrefixRange } from "./key-prefix-range";
import type { QueryExecutor } from "./types";

export function createPostgresContentStore(executor: QueryExecutor): ContentStore {
  return {
    async get(scopeType: StorageScopeType, scopeId: string, resourceKey: string): Promise<string | undefined> {
      const result = await executor.query(
        "SELECT content FROM resource_content WHERE scope_type = $1 AND scope_id = $2 AND resource_key = $3",
        [scopeType, scopeId, resourceKey]
      );
      return result.rows[0]?.content as string | undefined;
    },

    async set(scopeType: StorageScopeType, scopeId: string, resourceKey: string, content: string): Promise<void> {
      await executor.query(
        `INSERT INTO resource_content (scope_type, scope_id, resource_key, content)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (scope_type, scope_id, resource_key) DO UPDATE SET content = EXCLUDED.content`,
        [scopeType, scopeId, resourceKey, content]
      );
    },

    async delete(scopeType: StorageScopeType, scopeId: string, resourceKey: string): Promise<void> {
      await executor.query(
        "DELETE FROM resource_content WHERE scope_type = $1 AND scope_id = $2 AND resource_key = $3",
        [scopeType, scopeId, resourceKey]
      );
    },

    async getAll(scopeType: StorageScopeType, scopeId: string): Promise<Record<string, string>> {
      const result = await executor.query(
        "SELECT resource_key, content FROM resource_content WHERE scope_type = $1 AND scope_id = $2",
        [scopeType, scopeId]
      );
      const entries: Record<string, string> = {};
      for (const row of result.rows) {
        entries[row.resource_key as string] = row.content as string;
      }
      return entries;
    },

    async getByPrefix(
      scopeType: StorageScopeType,
      scopeId: string,
      keyPrefix: string
    ): Promise<Record<string, string>> {
      const range = keyPrefixRange(keyPrefix, 3);
      const result = await executor.query(
        "SELECT resource_key, content FROM resource_content " +
          `WHERE scope_type = $1 AND scope_id = $2 AND ${range.sql}`,
        [scopeType, scopeId, ...range.values]
      );
      const entries: Record<string, string> = {};
      for (const row of result.rows) {
        entries[row.resource_key as string] = row.content as string;
      }
      return entries;
    },

    async sizes(scopeType: StorageScopeType, scopeId: string, keyPrefix: string): Promise<Record<string, number>> {
      const range = keyPrefixRange(keyPrefix, 3);
      const result = await executor.query(
        "SELECT resource_key, octet_length(content) AS bytes FROM resource_content " +
          `WHERE scope_type = $1 AND scope_id = $2 AND ${range.sql}`,
        [scopeType, scopeId, ...range.values]
      );
      return Object.fromEntries(result.rows.map((row) => [row.resource_key as string, Number(row.bytes)]));
    },

    async deleteAll(scopeType: StorageScopeType, scopeId: string): Promise<void> {
      await executor.query(
        "DELETE FROM resource_content WHERE scope_type = $1 AND scope_id = $2",
        [scopeType, scopeId]
      );
    }
  };
}
