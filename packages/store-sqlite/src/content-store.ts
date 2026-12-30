/**
 * SQLite-backed content store for the SQLite adapter package.
 *
 * Resource content is addressed by (scope_type, scope_id, resource_key) and
 * stored durably in the `resource_content` table, parallel to the Postgres
 * adapter. Reads stay inside one scope: `getAll` reads the
 * `(scope_type, scope_id)` index and `getByPrefix` walks a key range on the
 * composite primary key — never a process-wide scan. Defined locally so store-sqlite keeps a type-only
 * dependency on the engine package.
 */
import type Database from "better-sqlite3";
import type { ContentStore, StorageScopeType } from "@flow-state-dev/engine/host";
import { prepareKeyPrefixRead } from "./key-prefix-range";

/**
 * Create a SQLite-backed `ContentStore` over the provided database handle.
 * Last-write-wins per key (no CAS/versioning), matching the interface
 * contract and the Postgres reference.
 */
export function createSQLiteContentStore(db: Database.Database): ContentStore {
  const getStmt = db.prepare(
    "SELECT content FROM resource_content WHERE scope_type = ? AND scope_id = ? AND resource_key = ?"
  );
  const setStmt = db.prepare(
    "INSERT INTO resource_content (scope_type, scope_id, resource_key, content) VALUES (?, ?, ?, ?) " +
      "ON CONFLICT (scope_type, scope_id, resource_key) DO UPDATE SET content = excluded.content"
  );
  const deleteStmt = db.prepare(
    "DELETE FROM resource_content WHERE scope_type = ? AND scope_id = ? AND resource_key = ?"
  );
  const getAllStmt = db.prepare(
    "SELECT resource_key, content FROM resource_content WHERE scope_type = ? AND scope_id = ?"
  );
  // `octet_length` of a bare column reads the row's header, not its value.
  const readSizes = prepareKeyPrefixRead(
    db,
    "SELECT resource_key, octet_length(content) AS bytes FROM resource_content WHERE scope_type = ? AND scope_id = ?"
  );
  const readByPrefix = prepareKeyPrefixRead(
    db,
    "SELECT resource_key, content FROM resource_content WHERE scope_type = ? AND scope_id = ?"
  );
  const deleteAllStmt = db.prepare(
    "DELETE FROM resource_content WHERE scope_type = ? AND scope_id = ?"
  );

  return {
    async get(
      scopeType: StorageScopeType,
      scopeId: string,
      resourceKey: string
    ): Promise<string | undefined> {
      const row = getStmt.get(scopeType, scopeId, resourceKey) as
        | { content: string }
        | undefined;
      return row?.content;
    },

    async set(
      scopeType: StorageScopeType,
      scopeId: string,
      resourceKey: string,
      content: string
    ): Promise<void> {
      setStmt.run(scopeType, scopeId, resourceKey, content);
    },

    async delete(
      scopeType: StorageScopeType,
      scopeId: string,
      resourceKey: string
    ): Promise<void> {
      deleteStmt.run(scopeType, scopeId, resourceKey);
    },

    async getAll(
      scopeType: StorageScopeType,
      scopeId: string
    ): Promise<Record<string, string>> {
      const rows = getAllStmt.all(scopeType, scopeId) as Array<{
        resource_key: string;
        content: string;
      }>;
      const result: Record<string, string> = {};
      for (const row of rows) result[row.resource_key] = row.content;
      return result;
    },

    async getByPrefix(
      scopeType: StorageScopeType,
      scopeId: string,
      keyPrefix: string
    ): Promise<Record<string, string>> {
      const rows = readByPrefix(scopeType, scopeId, keyPrefix) as Array<{
        resource_key: string;
        content: string;
      }>;
      const result: Record<string, string> = {};
      for (const row of rows) result[row.resource_key] = row.content;
      return result;
    },

    async sizes(scopeType: StorageScopeType, scopeId: string, keyPrefix: string): Promise<Record<string, number>> {
      const rows = readSizes(scopeType, scopeId, keyPrefix) as Array<{ resource_key: string; bytes: number }>;
      return Object.fromEntries(rows.map((row) => [row.resource_key, row.bytes]));
    },

    async deleteAll(scopeType: StorageScopeType, scopeId: string): Promise<void> {
      deleteAllStmt.run(scopeType, scopeId);
    }
  };
}
