import type Database from "better-sqlite3";

const PRAGMAS = `
PRAGMA journal_mode = WAL;
PRAGMA busy_timeout = 5000;
PRAGMA synchronous = NORMAL;
PRAGMA cache_size = -20000;
PRAGMA foreign_keys = ON;
PRAGMA temp_store = MEMORY;
`;

// FIX-1009, FIX-1010: the parent indexes below.
const SESSIONS_TABLE = `
CREATE TABLE IF NOT EXISTS sessions (
  id          TEXT PRIMARY KEY,
  flow_kind   TEXT NOT NULL,
  flow_id     TEXT,
  user_id     TEXT NOT NULL,
  org_id  TEXT,
  tenant_id   TEXT,
  parent_session_id TEXT,
  version     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  data        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_flow_kind   ON sessions(flow_kind);
-- Exact-owner listing (\`flowId\` filter). Nullable: rows written before
-- instance ownership carry no owner and are attributed by the offline
-- migration, never by a blanket backfill from \`flow_kind\`.
CREATE INDEX IF NOT EXISTS idx_sessions_flow_id     ON sessions(flow_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user_id     ON sessions(user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_flow_user   ON sessions(flow_kind, user_id);
CREATE INDEX IF NOT EXISTS idx_sessions_user_tenant ON sessions(user_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_sessions_updated_at  ON sessions(updated_at);
-- Serves one access path — \`{ parentOf: id }\` equality lookups
-- (enumerating one session's children). The default \`IS NULL\` scan is
-- low-selectivity and is deliberately not the justification, so a plain btree
-- is enough and no composite is warranted yet.
CREATE INDEX IF NOT EXISTS idx_sessions_parent_session_id ON sessions(parent_session_id);
-- The child listing reads one parent's children ordered by
-- \`created_at DESC, id DESC\` (immutable keys, so a run starting mid-walk
-- cannot reorder a caller's pages). The single-column parent index above
-- serves the equality but not the order, so a page limit would apply after
-- sorting the parent's whole child set. Both ordering columns are ASC here
-- deliberately: the scan runs backwards, which SQLite does for an ORDER BY
-- that reverses every key uniformly.
CREATE INDEX IF NOT EXISTS idx_sessions_parent_created
  ON sessions(parent_session_id, created_at, id);
-- The same listing for a caller whose tenant or org **is** bound, which the
-- index above cannot serve: \`parent_session_id\` holds the bare session id, so
-- two tenants reusing a predictable parent id share that index's whole key
-- prefix and one tenant's children are walked and discarded ahead of the
-- other's. Both indexes are kept because they are not substitutes — on
-- Postgres, where the cost is measurable, the scope index alone regresses the
-- unbound (single-tenant) read 9x, since \`IS NULL\` is not an equality for
-- sort-order purposes and the ordering suffix stops being usable.
--
-- **Here the structure is mirrored, not verified.** SQLite's plan output
-- reports which index was selected, never how many rows a scan examined and
-- discarded, so this adapter cannot observe the cost property the Postgres
-- axis-4 differential measures. Asserted only as index selection.
CREATE INDEX IF NOT EXISTS idx_sessions_parent_scope_created
  ON sessions(parent_session_id, tenant_id, org_id, created_at, id);
-- The session changes read re-reads one parent's runs newest-updated first,
-- on each notice per followed session, and stops at the first run older than its
-- floor. Without an index in that order the page limit applies after sorting
-- the parent's whole child set. The read names the parent's tenant, owner and
-- org, and so does the index, ahead of the order: runs under the same parent
-- id that another owner or org keeps are then never walked. SQLite takes
-- \`IS ?\` as an equality, so this one index serves the bound and unbound
-- caller alike.
CREATE INDEX IF NOT EXISTS idx_sessions_parent_tenant_owner_updated
  ON sessions(parent_session_id, tenant_id, user_id, org_id, updated_at);
-- A read across one owner's sessions (\`listAcrossSessions\`) walks that
-- owner's sessions in id order, every parentage, and reads each one's rows
-- by the resource_state primary key's range. The owner leads, then the order:
-- another owner's sessions are never walked. SQLite takes \`IS ?\` as an
-- equality, so one index serves the bound and unbound caller alike.
CREATE INDEX IF NOT EXISTS idx_sessions_owner
  ON sessions(user_id, tenant_id, org_id, id);
`;

// FIX-1010: the most-recent-run index below.
const REQUESTS_TABLE = `
CREATE TABLE IF NOT EXISTS requests (
  id          TEXT PRIMARY KEY,
  flow_kind   TEXT NOT NULL,
  flow_id     TEXT,
  user_id     TEXT NOT NULL,
  session_id  TEXT,
  org_id  TEXT,
  tenant_id   TEXT,
  status      TEXT NOT NULL,
  version     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  data        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_requests_flow_kind       ON requests(flow_kind);
CREATE INDEX IF NOT EXISTS idx_requests_flow_id         ON requests(flow_id);
CREATE INDEX IF NOT EXISTS idx_requests_session_id      ON requests(session_id);
CREATE INDEX IF NOT EXISTS idx_requests_user_id         ON requests(user_id);
CREATE INDEX IF NOT EXISTS idx_requests_org_id      ON requests(org_id);
CREATE INDEX IF NOT EXISTS idx_requests_status          ON requests(status);
CREATE INDEX IF NOT EXISTS idx_requests_session_status  ON requests(session_id, status);
CREATE INDEX IF NOT EXISTS idx_requests_session_tenant  ON requests(session_id, tenant_id);
CREATE INDEX IF NOT EXISTS idx_requests_flow_user       ON requests(flow_kind, user_id);
CREATE INDEX IF NOT EXISTS idx_requests_updated_at      ON requests(updated_at);
-- The most-recent-run read orders one session's requests by
-- \`created_at DESC, id DESC\` and takes one row. \`idx_requests_session_status\`
-- stops at \`status\` and \`idx_requests_session_tenant\` at \`tenant_id\`, so
-- neither carries the ordering and the database would sort the session's whole
-- history before the limit applied. The existence check that runs *before* it
-- needs no index of its own — \`idx_requests_session_status\` is exactly its two
-- selective predicates — so this is the only \`requests\` index this read adds.
CREATE INDEX IF NOT EXISTS idx_requests_session_created
  ON requests(session_id, created_at, id);
-- The session changes read's recent read: one session's requests
-- newest-updated first, paged until one is older than the floor, on each
-- notice per followed session. Ordered here so it walks what changed, not the session's history,
-- and keyed on the session's tenant, owner and org as the read is, so it
-- never walks requests under the id that another owner or org keeps.
CREATE INDEX IF NOT EXISTS idx_requests_session_tenant_owner_updated
  ON requests(session_id, tenant_id, user_id, org_id, updated_at);
`;

const USERS_TABLE = `
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  version     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  data        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_updated_at ON users(updated_at);
`;

const ORGS_TABLE = `
CREATE TABLE IF NOT EXISTS orgs (
  id          TEXT PRIMARY KEY,
  user_id     TEXT,
  version     INTEGER NOT NULL,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL,
  data        TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_orgs_user_id    ON orgs(user_id);
CREATE INDEX IF NOT EXISTS idx_orgs_updated_at ON orgs(updated_at);
`;

const ACTIVE_REQUESTS_TABLE = `
CREATE TABLE IF NOT EXISTS active_requests (
  request_id        TEXT PRIMARY KEY,
  flow_kind         TEXT NOT NULL,
  flow_id           TEXT,
  action_name       TEXT NOT NULL,
  session_id        TEXT,
  user_id           TEXT NOT NULL,
  org_id        TEXT,
  tenant_id         TEXT,
  source            TEXT NOT NULL DEFAULT 'http',
  input             TEXT,
  metadata          TEXT,
  started_at        INTEGER NOT NULL,
  last_heartbeat_at INTEGER NOT NULL,
  queued_at         INTEGER
);
CREATE INDEX IF NOT EXISTS idx_active_requests_heartbeat  ON active_requests(last_heartbeat_at);
CREATE INDEX IF NOT EXISTS idx_active_requests_user_id    ON active_requests(user_id);
CREATE INDEX IF NOT EXISTS idx_active_requests_session_id ON active_requests(session_id);
`;

// FIX-686: per-row item store for incremental persistence. Identity is
// (request_id, item_id); the write path upserts only the items whose
// reference changed since the last flush instead of rewriting the whole
// `requests.data` blob on every item boundary. `data` carries the full
// OutputItem JSON so the schema can evolve without ALTER TABLE; `sequence`
// mirrors `itemIndex` for ordered reads. Legacy items written to
// `requests.data` before this table existed are read via fallback.
const REQUEST_ITEMS_TABLE = `
CREATE TABLE IF NOT EXISTS request_items (
  request_id  TEXT    NOT NULL,
  item_id     TEXT    NOT NULL,
  sequence    INTEGER NOT NULL,
  item_type   TEXT    NOT NULL,
  data        TEXT    NOT NULL,
  PRIMARY KEY (request_id, item_id)
);
CREATE INDEX IF NOT EXISTS idx_request_items_request_sequence
  ON request_items(request_id, sequence);
`;

const REQUEST_EVENTS_TABLE = `
CREATE TABLE IF NOT EXISTS request_events (
  request_id      TEXT NOT NULL,
  sequence_number INTEGER NOT NULL,
  event_data      TEXT NOT NULL,
  PRIMARY KEY (request_id, sequence_number)
);
CREATE INDEX IF NOT EXISTS idx_request_events_request_id ON request_events(request_id);
`;

// FIX-687: durable resource content, addressed by (scope_type, scope_id,
// resource_key). Mirrors the Postgres `resource_content` table — the same
// identity and scope index — so the SQLite adapter persists artifacts,
// collections, and client data across process restart instead of dropping
// them with an in-memory map. `content` is opaque TEXT; the scope index
// serves `getAll`/`getByPrefix`/`deleteAll` as a scoped lookup rather than a
// process-wide scan.
const RESOURCE_CONTENT_TABLE = `
CREATE TABLE IF NOT EXISTS resource_content (
  scope_type    TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  resource_key  TEXT NOT NULL,
  content       TEXT NOT NULL,
  PRIMARY KEY (scope_type, scope_id, resource_key)
);
CREATE INDEX IF NOT EXISTS idx_resource_content_scope ON resource_content(scope_type, scope_id);
`;

// FIX-687: durable resource state, the state-layer twin of resource_content
// (FIX-689 created the ResourceStateStore abstraction and punted the durable
// SQLite table here). Same identity and scope index. SQLite has no JSONB
// type, so `state` is JSON stored as TEXT — `JSON.stringify` on write,
// `JSON.parse` on read — matching how request_runonce stores its values.
const RESOURCE_STATE_TABLE = `
CREATE TABLE IF NOT EXISTS resource_state (
  scope_type    TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  resource_key  TEXT NOT NULL,
  state         TEXT NOT NULL,
  version       INTEGER NOT NULL DEFAULT 1,
  lifecycle     TEXT NOT NULL DEFAULT 'live',
  PRIMARY KEY (scope_type, scope_id, resource_key)
);
CREATE INDEX IF NOT EXISTS idx_resource_state_scope ON resource_state(scope_type, scope_id);
`;

// Index entries for resource collections: one row per (row, index, value), so
// a collection can be looked up by a declared field without reading its rows.
// Generic on purpose: a new index needs no DDL. The built-marker table records
// which (scope, collection, index) has finished its first build, and `build_id`
// the token of the build that set it. Both are kept
// in step with resource_state by createSQLiteResourceStateStore, inside the
// row's own transaction.
const RESOURCE_INDEX_TABLES = `
CREATE TABLE IF NOT EXISTS resource_index (
  scope_type    TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  collection    TEXT NOT NULL,
  index_name    TEXT NOT NULL,
  value         TEXT NOT NULL,
  resource_key  TEXT NOT NULL,
  PRIMARY KEY (scope_type, scope_id, collection, index_name, value, resource_key)
);
CREATE INDEX IF NOT EXISTS idx_resource_index_key ON resource_index(scope_type, scope_id, resource_key);
CREATE TABLE IF NOT EXISTS resource_index_built (
  scope_type    TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  collection    TEXT NOT NULL,
  index_name    TEXT NOT NULL,
  status        TEXT NOT NULL,
  build_id      TEXT NOT NULL,
  PRIMARY KEY (scope_type, scope_id, collection, index_name)
);
`;

// FIX-401: durable sequencer checkpoints. Identity is
// (request_id, block_instance_id); upsert overwrites latest, delete removes
// at terminal completion. `data` carries the full SequencerCheckpoint JSON
// so the schema can evolve without ALTER TABLE — scalar columns are indexed
// access paths only, never the source of truth for record content.
const SEQUENCER_CHECKPOINTS_TABLE = `
CREATE TABLE IF NOT EXISTS sequencer_checkpoints (
  request_id               TEXT NOT NULL,
  block_instance_id        TEXT NOT NULL,
  parent_block_instance_id TEXT,
  step_index               INTEGER NOT NULL,
  version                  INTEGER NOT NULL,
  created_at               INTEGER NOT NULL,
  data                     TEXT NOT NULL,
  PRIMARY KEY (request_id, block_instance_id)
);
CREATE INDEX IF NOT EXISTS idx_sequencer_checkpoints_request_id ON sequencer_checkpoints(request_id);
`;

// FIX-506: per-request trace event log with FIFO retention by request.
// `trace_request_roster` records the insertion timestamp of each retained
// request — retention deletes the oldest roster rows and the foreign-key
// cascade reaps the matching events. `item` carries the BlockOutput /
// RouterDecision / StateSnapshot / BlockDebug item JSON so the schema can
// evolve without ALTER TABLE.
const TRACE_REQUEST_ROSTER_TABLE = `
CREATE TABLE IF NOT EXISTS trace_request_roster (
  request_id  TEXT PRIMARY KEY,
  inserted_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trace_request_roster_inserted_at ON trace_request_roster(inserted_at);
`;

// FIX-402: per-request runOnce result store. Identity is (request_id, key);
// inserts replace any prior row for the same pair. Same retention model as
// `request_events` / `sequencer_checkpoints` — no FK to `requests`; rows
// are pruned by the same request-lifecycle cleanup path the rest of the
// per-request tables use.
const REQUEST_RUNONCE_TABLE = `
CREATE TABLE IF NOT EXISTS request_runonce (
  request_id TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      TEXT NOT NULL,
  PRIMARY KEY (request_id, key)
);
CREATE INDEX IF NOT EXISTS idx_request_runonce_request_id ON request_runonce(request_id);
`;

const TRACE_EVENTS_TABLE = `
CREATE TABLE IF NOT EXISTS trace_events (
  request_id      TEXT NOT NULL,
  sequence_number INTEGER NOT NULL,
  ts              INTEGER NOT NULL,
  type            TEXT NOT NULL,
  item            TEXT NOT NULL,
  PRIMARY KEY (request_id, sequence_number),
  FOREIGN KEY (request_id) REFERENCES trace_request_roster(request_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_trace_events_request_id ON trace_events(request_id);
`;

// FIX-581: optional schedule index for `createSQLiteScheduleIndex`.
// Keyed by (cell, key) — the storage cell the schedule lives in plus its
// key, so one schedule is one row (FIX-1546). `user_id` is who it runs as.
// Scanned by `next_fire_at` each cron tick.
// Schedule rows are tiny + `WITHOUT ROWID` keeps the PK-clustered layout
// compact.
const SCHEDULE_INDEX_TABLE = `
CREATE TABLE IF NOT EXISTS schedule_index (
  cell         TEXT NOT NULL,
  key          TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  org_id       TEXT,
  cron         TEXT NOT NULL,
  timezone     TEXT,
  next_fire_at INTEGER NOT NULL,
  PRIMARY KEY (cell, key)
) WITHOUT ROWID;
CREATE INDEX IF NOT EXISTS idx_schedule_index_next_fire_at ON schedule_index (next_fire_at);
`;

// FIX-140 / FIX-141: suspension records for durable execution. Identity is
// (request_id, suspension_id); the `data` column stores the full
// SuspensionRecord as JSON. Scalar columns enable indexed queries. `status`
// and `resolved_at` (FIX-141) are denormalized from the blob so the retention
// sweeper's `pruneTerminalBefore` can bound an indexed DELETE by
// (status, resolved_at) instead of scanning every row.
const SUSPENSION_RECORDS_TABLE = `
CREATE TABLE IF NOT EXISTS suspension_records (
  request_id    TEXT NOT NULL,
  suspension_id TEXT NOT NULL,
  data          TEXT NOT NULL,
  created_at    INTEGER NOT NULL,
  status        TEXT,
  resolved_at   INTEGER,
  PRIMARY KEY (request_id, suspension_id)
);
CREATE INDEX IF NOT EXISTS idx_suspension_records_request_id ON suspension_records(request_id);
CREATE INDEX IF NOT EXISTS idx_suspension_records_created_at ON suspension_records(created_at);
CREATE INDEX IF NOT EXISTS idx_suspension_records_status_resolved
  ON suspension_records(status, resolved_at);
`;

// FIX-140: lease records for preventing concurrent resume. One active
// lease per request at a time.
const LEASES_TABLE = `
CREATE TABLE IF NOT EXISTS leases (
  request_id  TEXT PRIMARY KEY,
  lease_id    TEXT NOT NULL,
  holder      TEXT NOT NULL,
  acquired_at INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_leases_expires_at ON leases(expires_at);
`;

// FIX-2078 D1: wakes, a debt's due time kept until a pass in its session
// clears it. One row per (tenant, session, entry, resolver identity);
// `tenant_key` and `resolved_by` are '' for none so the key has no NULL;
// `origin` is '' for a wake no outside delivery's run owed.
// `due_at` is indexed for the sweeper's read.
const WAKES_TABLE = `
CREATE TABLE IF NOT EXISTS wakes (
  tenant_key TEXT NOT NULL,
  session_id TEXT NOT NULL,
  entry      TEXT NOT NULL,
  flow_kind  TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  org_id     TEXT NOT NULL,
  due_at     INTEGER NOT NULL,
  land_by    INTEGER NOT NULL,
  resolved_by TEXT NOT NULL DEFAULT '',
  origin     TEXT NOT NULL DEFAULT '',
  version    INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (tenant_key, session_id, entry, resolved_by)
);
CREATE INDEX IF NOT EXISTS idx_wakes_due_at ON wakes(due_at);
`;

/**
 * Apply per-connection PRAGMAs (busy_timeout, synchronous, cache_size,
 * temp_store, foreign_keys) plus journal_mode (persisted on the database
 * file but cheap to re-issue). Every new better-sqlite3 connection starts
 * with SQLite defaults — notably `busy_timeout = 0`, which fails concurrent
 * writes immediately with SQLITE_BUSY instead of waiting. This MUST run
 * on every fresh connection, including ones constructed with
 * `skipSchemaInit: true`.
 */
export function applyConnectionPragmas(db: Database.Database): void {
  for (const line of PRAGMAS.trim().split("\n")) {
    const trimmed = line.trim();
    if (trimmed.length > 0) {
      db.pragma(trimmed.replace("PRAGMA ", "").replace(";", ""));
    }
  }
}

/**
 * Columns an older schema lacked, per table. Older databases are not migrated:
 * a table that exists without one of these was created by an older version and
 * is refused by {@link refuseOlderSchema}.
 */
const COLUMNS_OLDER_SCHEMAS_LACK: Record<string, readonly string[]> = {
  sessions: ["org_id", "tenant_id", "flow_id", "parent_session_id"],
  requests: ["org_id", "tenant_id", "flow_id"],
  active_requests: ["org_id", "tenant_id", "flow_id", "source", "queued_at"],
  suspension_records: ["status", "resolved_at"],
  resource_state: ["version", "lifecycle"],
  schedule_index: ["org_id", "cell"],
  wakes: ["resolved_by", "origin"]
};

/**
 * Throw when an existing table lacks a column the current schema declares,
 * naming the table and column. A table that does not exist yet is fine: the
 * DDL below creates it in the current shape.
 */
function refuseOlderSchema(db: Database.Database): void {
  for (const [table, required] of Object.entries(COLUMNS_OLDER_SCHEMAS_LACK)) {
    const cols = new Set(
      (db.prepare("SELECT name FROM pragma_table_info(?)").all(table) as Array<{ name: string }>).map((c) => c.name)
    );
    if (cols.size === 0) continue;
    const missing = required.find((c) => !cols.has(c));
    if (missing !== undefined) {
      throw new Error(
        `this database was created by an older @flow-state-dev/store-sqlite schema (${table} has no ${missing} column); create a fresh database, older databases are not migrated`
      );
    }
  }
}

/**
 * Run schema DDL: refuse a database created by an older schema, then
 * create-table-if-not-exists + create-index-if-not-exists. Idempotent. Does
 * NOT apply per-connection pragmas — call `applyConnectionPragmas` for that.
 */
export function initializeSchemaDDL(db: Database.Database): void {
  refuseOlderSchema(db);

  // Create tables and indexes
  db.exec(SESSIONS_TABLE);
  db.exec(REQUESTS_TABLE);
  db.exec(USERS_TABLE);
  db.exec(ORGS_TABLE);
  db.exec(ACTIVE_REQUESTS_TABLE);
  db.exec(REQUEST_ITEMS_TABLE);
  db.exec(REQUEST_EVENTS_TABLE);
  db.exec(RESOURCE_CONTENT_TABLE);
  db.exec(RESOURCE_STATE_TABLE);
  db.exec(RESOURCE_INDEX_TABLES);
  db.exec(REQUEST_RUNONCE_TABLE);
  db.exec(SEQUENCER_CHECKPOINTS_TABLE);
  db.exec(TRACE_REQUEST_ROSTER_TABLE);
  db.exec(TRACE_EVENTS_TABLE);
  db.exec(SCHEDULE_INDEX_TABLE);
  db.exec(SUSPENSION_RECORDS_TABLE);
  db.exec(LEASES_TABLE);
  db.exec(WAKES_TABLE);
}

/**
 * Apply per-connection pragmas and run schema DDL. Convenience wrapper for
 * standalone callers that own their own `Database` instance and want both
 * in one call.
 *
 * `createSQLiteStores` does not use this — it calls `applyConnectionPragmas`
 * unconditionally and `initializeSchemaDDL` only when `skipSchemaInit` is
 * not set, so a runtime registry constructed with `skipSchemaInit: true`
 * still gets the pragmas required for safe concurrent access.
 */
export function initializeSchema(db: Database.Database): void {
  applyConnectionPragmas(db);
  initializeSchemaDDL(db);
}
