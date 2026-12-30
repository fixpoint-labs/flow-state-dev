/**
 * A database created by an older schema is refused at startup, by name.
 * Before 1.0 an old stored shape is not migrated: opening one must fail loudly
 * rather than run against tables that lack columns the stores read and write.
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import Database from "better-sqlite3";
import { afterEach, describe, expect, it } from "vitest";
import { createSQLiteStores } from "../src/registry";

const dirs: string[] = [];

function dbFile(): string {
  const dir = mkdtempSync(path.join(tmpdir(), "fsd-sqlite-older-schema-"));
  dirs.push(dir);
  return path.join(dir, "store.db");
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("older schema is refused at startup (sqlite)", () => {
  it("refuses an active_requests table with no queued_at column, naming it", () => {
    const filename = dbFile();
    // The current active_requests shape minus `queued_at`: what a database
    // written before that column existed looks like.
    const old = new Database(filename);
    old.exec(`
      CREATE TABLE active_requests (
        request_id TEXT PRIMARY KEY, flow_kind TEXT NOT NULL, flow_id TEXT,
        action_name TEXT NOT NULL, session_id TEXT, user_id TEXT NOT NULL,
        org_id TEXT, tenant_id TEXT, source TEXT NOT NULL DEFAULT 'http',
        input TEXT, metadata TEXT, started_at INTEGER NOT NULL,
        last_heartbeat_at INTEGER NOT NULL
      );
    `);
    old.close();

    expect(() => createSQLiteStores({ filename })).toThrow(
      "this database was created by an older @flow-state-dev/store-sqlite schema (active_requests has no queued_at column)"
    );
  });

  it("refuses a wakes table keyed before resolver identity (no resolved_by column)", () => {
    const filename = dbFile();
    const old = new Database(filename);
    old.exec(`
      CREATE TABLE wakes (
        tenant_key TEXT NOT NULL, session_id TEXT NOT NULL, entry TEXT NOT NULL,
        flow_kind TEXT NOT NULL, user_id TEXT NOT NULL, org_id TEXT NOT NULL,
        due_at INTEGER NOT NULL, land_by INTEGER NOT NULL, version INTEGER NOT NULL,
        created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
        PRIMARY KEY (tenant_key, session_id, entry)
      );
    `);
    old.close();

    expect(() => createSQLiteStores({ filename })).toThrow("wakes has no resolved_by column");
  });

  it("initializes a fresh database, and opens it again", () => {
    const filename = dbFile();
    createSQLiteStores({ filename }).close();
    expect(() => createSQLiteStores({ filename }).close()).not.toThrow();
  });
});
