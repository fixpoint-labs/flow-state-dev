/**
 * PostgreSQL schema initialization for the store adapter.
 * Creates tables and indexes idempotently using IF NOT EXISTS.
 */

import type { QueryExecutor } from "./types";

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
  created_at  BIGINT NOT NULL,
  updated_at  BIGINT NOT NULL,
  data        JSONB NOT NULL
);
`;

const SESSIONS_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_sessions_flow_kind   ON sessions(flow_kind)",
  // Exact-owner listing (`flowId` filter). Nullable: rows written before
  // instance ownership carry no owner and are attributed by the offline
  // migration, never by a blanket backfill from `flow_kind`.
  "CREATE INDEX IF NOT EXISTS idx_sessions_flow_id     ON sessions(flow_id)",
  "CREATE INDEX IF NOT EXISTS idx_sessions_user_id     ON sessions(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_sessions_flow_user   ON sessions(flow_kind, user_id)",
  "CREATE INDEX IF NOT EXISTS idx_sessions_user_tenant ON sessions(user_id, tenant_id)",
  "CREATE INDEX IF NOT EXISTS idx_sessions_updated_at  ON sessions(updated_at)",
  // FIX-1009: serves one access path — `{ parentOf: id }` equality lookups
  // (enumerating one session's children). The default `IS NULL` scan is
  // low-selectivity and is deliberately not the justification, so a plain btree
  // is enough and no composite is warranted yet.
  "CREATE INDEX IF NOT EXISTS idx_sessions_parent_session_id ON sessions(parent_session_id)"
];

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
  created_at  BIGINT NOT NULL,
  updated_at  BIGINT NOT NULL,
  data        JSONB NOT NULL
);
`;

const REQUESTS_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_requests_flow_kind       ON requests(flow_kind)",
  "CREATE INDEX IF NOT EXISTS idx_requests_flow_id         ON requests(flow_id)",
  "CREATE INDEX IF NOT EXISTS idx_requests_session_id      ON requests(session_id)",
  "CREATE INDEX IF NOT EXISTS idx_requests_user_id         ON requests(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_requests_org_id      ON requests(org_id)",
  "CREATE INDEX IF NOT EXISTS idx_requests_status          ON requests(status)",
  "CREATE INDEX IF NOT EXISTS idx_requests_session_status  ON requests(session_id, status)",
  "CREATE INDEX IF NOT EXISTS idx_requests_session_tenant  ON requests(session_id, tenant_id)",
  "CREATE INDEX IF NOT EXISTS idx_requests_flow_user       ON requests(flow_kind, user_id)",
  "CREATE INDEX IF NOT EXISTS idx_requests_updated_at      ON requests(updated_at)"
];

// FIX-1010.
/**
 * The two composite indexes the parent-to-child read adds, built
 * **concurrently**.
 *
 * They are the only indexes in this file that can land on an already-populated
 * table: everything else ships with its `CREATE TABLE`, so on an upgrade its
 * `IF NOT EXISTS` is a no-op. A plain `CREATE INDEX` takes a lock that blocks
 * writes for the duration of the build — on exactly the large `requests` and
 * `sessions` histories this read exists to page through — so an upgrade would
 * interrupt production writes. `CONCURRENTLY` trades that for two table
 * passes and cannot run inside a transaction, which is why these are issued
 * one statement at a time outside any `BEGIN` (the initializers below run
 * autocommit; the advisory lock is not a transaction).
 *
 * Ordering columns are declared ASC and scanned backwards, which Postgres does
 * for an `ORDER BY` that reverses every key uniformly.
 *
 * Paired with {@link dropInvalidConcurrentIndexes}: an interrupted concurrent
 * build leaves an *invalid* index that `IF NOT EXISTS` would then skip
 * forever, so the planner would never use it and nothing would say so.
 */
const CONCURRENT_INDEXES = [
  // The child listing: one parent's children, ordered on immutable keys.
  // Serves the caller whose tenant and org are unbound, which is every
  // single-tenant deployment.
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_parent_created ON sessions(parent_session_id, created_at, id)",
  // The same listing for a caller that **is** tenant- or org-bound, which the
  // index above cannot serve: `parent_session_id` holds the *bare* session id
  // (the route queries it with the id straight off the URL path), so two
  // tenants reusing a predictable parent id share that index's whole key
  // prefix. Their rows are then walked and discarded in `created_at` order and
  // one tenant's history grows another tenant's nominally bounded read.
  //
  // Both indexes, not one, because they are not substitutes — measured on
  // PGlite with the gate's own fixture, examined rows for the listing:
  //
  //   index set        unbound caller        tenant-bound caller
  //   this one only    50, no sort           450 + sort, and the planner
  //                                          does not pick it at all
  //   scope one only   450 + sort            flat under a foreign tenant
  //   both             50, no sort           flat under a foreign tenant
  //
  // The scope index alone is a 9x regression on the common single-tenant read,
  // because Postgres does not treat `IS NULL` as an equality for sort-order
  // purposes: with `tenant_id`/`org_id` ahead of `created_at`, an all-unbound
  // caller loses the ordering and sorts the parent's whole child set — the
  // exact failure the first index exists to prevent. With both present the
  // planner picks per query, which is what the axis-4 differential pins.
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_parent_scope_created ON sessions(parent_session_id, tenant_id, org_id, created_at, id)",
  // The most-recent-run read. The existence check that precedes it is already
  // served by `idx_requests_session_status` and needs nothing new.
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_requests_session_created ON requests(session_id, created_at, id)",
  // The session changes read's two reads, repeated on each notice or timer
  // tick per followed session: one session's requests and one parent's runs, newest-updated first,
  // paged until a row is older than the floor. Each names the session's
  // owner and org as well as its id, and the index names them too, ahead of
  // the ordering column. Without them the planner either sorts the session's
  // whole history, or walks the global `updated_at` index through every other
  // session's newer rows, or walks rows under the same id that another owner
  // keeps (a session id can be used again, and a request its owner never made
  // is refused but kept), and the read grows with something other than what
  // changed.
  //
  // A pair for each read, as for the child listing above and for the same
  // reason: the pair without `tenant_id` serves the unbound caller (every
  // single-tenant deployment), and the pair with it the caller bound to a
  // tenant. The tenant pair alone fails the unbound caller, which loses the
  // ordering to `IS NULL`: measured before owner and org joined the key, the
  // planner walked the global `updated_at` index and discarded 100,508 rows
  // after a burst elsewhere. `session-changes-indexes.test.ts` measures both
  // callers, on the options the changes read sends, against a long history, a burst
  // elsewhere, another tenant, and another owner's and another org's newer
  // rows under the same ids.
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_requests_session_owner_updated ON requests(session_id, user_id, org_id, updated_at)",
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_parent_owner_updated ON sessions(parent_session_id, user_id, org_id, updated_at)",
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_requests_session_tenant_owner_updated ON requests(session_id, tenant_id, user_id, org_id, updated_at)",
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_parent_tenant_owner_updated ON sessions(parent_session_id, tenant_id, user_id, org_id, updated_at)",
  // FIX-2944: every prefix read (`getByPrefix`) is a range on the key in byte
  // order, `resource_key COLLATE "C" >= prefix AND < successor`
  // (`key-prefix-range.ts`). The primary key can't answer it under a language
  // collation, where keys under one prefix need not sort together, so these
  // name byte order on the key. They replace the old `(scope_type, scope_id)`
  // indexes, which only repeated the primary key's leading columns and are
  // dropped below once these exist, so a write still updates two indexes.
  // The column keeps its collation: changing it would rebuild the primary key
  // under a lock that blocks writes.
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_resource_state_key ON resource_state(scope_type, scope_id, resource_key COLLATE \"C\")",
  // A read across one owner's sessions (`listAcrossSessions`) walks that
  // owner's sessions in id order, in byte order as the rows' keys are, and
  // reads each one's rows by `idx_resource_state_key`'s range. The owner leads
  // the key, so another owner's sessions are never walked. A pair, as for the
  // listings above: `IS NULL` is no equality for sort order, so the unbound
  // caller (every single-tenant deployment) needs the index without
  // `tenant_id`, and the tenant-bound caller the one with it.
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_owner ON sessions(user_id, org_id, id COLLATE \"C\")",
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_sessions_tenant_owner ON sessions(user_id, tenant_id, org_id, id COLLATE \"C\")",
  "CREATE INDEX CONCURRENTLY IF NOT EXISTS idx_resource_content_key ON resource_content(scope_type, scope_id, resource_key COLLATE \"C\")",
  "DROP INDEX CONCURRENTLY IF EXISTS idx_resource_state_scope",
  "DROP INDEX CONCURRENTLY IF EXISTS idx_resource_content_scope"
];

/** The names {@link CONCURRENT_INDEXES} builds: the indexes recovery may rebuild. */
const CONCURRENT_INDEX_NAMES = CONCURRENT_INDEXES.flatMap(
  (ddl) => /^CREATE INDEX CONCURRENTLY IF NOT EXISTS (\w+) /.exec(ddl)?.[1] ?? []
);

/**
 * Drop a concurrently built index left `indisvalid = false` by an interrupted
 * build, so the `CREATE INDEX CONCURRENTLY IF NOT EXISTS` after it rebuilds it
 * instead of skipping a dead one. A no-op on every healthy database.
 *
 * The drop is concurrent too, so it runs as its own statement outside any
 * transaction or `DO` block, like the builds. A plain `DROP INDEX` takes an
 * ACCESS EXCLUSIVE lock that blocks reads and writes on the table.
 */
async function dropInvalidConcurrentIndexes(
  query: (text: string, values?: unknown[]) => Promise<{ rows: Array<Record<string, unknown>> }>
): Promise<void> {
  const invalid = await query(
    `SELECT c.relname AS name FROM pg_class c
     JOIN pg_index i ON i.indexrelid = c.oid
     JOIN pg_namespace ns ON ns.oid = c.relnamespace
     WHERE ns.nspname = current_schema() AND NOT i.indisvalid AND c.relname = ANY($1::text[])`,
    [CONCURRENT_INDEX_NAMES]
  );
  for (const row of invalid.rows) {
    const quoted = `"${String(row.name).replace(/"/g, '""')}"`;
    await query(`DROP INDEX CONCURRENTLY IF EXISTS ${quoted}`);
  }
}

const USERS_TABLE = `
CREATE TABLE IF NOT EXISTS users (
  id          TEXT PRIMARY KEY,
  version     INTEGER NOT NULL,
  created_at  BIGINT NOT NULL,
  updated_at  BIGINT NOT NULL,
  data        JSONB NOT NULL
);
`;

const USERS_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_users_updated_at ON users(updated_at)"
];

const ORGS_TABLE = `
CREATE TABLE IF NOT EXISTS orgs (
  id          TEXT PRIMARY KEY,
  user_id     TEXT,
  version     INTEGER NOT NULL,
  created_at  BIGINT NOT NULL,
  updated_at  BIGINT NOT NULL,
  data        JSONB NOT NULL
);
`;

const ORGS_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_orgs_user_id    ON orgs(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_orgs_updated_at ON orgs(updated_at)"
];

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
  started_at        BIGINT NOT NULL,
  last_heartbeat_at BIGINT NOT NULL,
  queued_at         BIGINT
);
`;

// FIX-438.
/**
 * Add `source` column to older `active_requests` tables.
 * Idempotent — wrapped in a DO block so absence of the column on a fresh
 * database is a no-op.
 */
const ADD_ACTIVE_REQUESTS_SOURCE_MIGRATION = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'active_requests'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'active_requests' AND column_name = 'source'
  ) THEN
    EXECUTE 'ALTER TABLE active_requests ADD COLUMN source TEXT NOT NULL DEFAULT ''http''';
  END IF;
END $$;
`;

// FIX-999; BP-030.
/**
 * Add the `queued_at` column to older `active_requests` tables.
 *
 * Nullable with no default, and **no backfill is possible or wanted**: the
 * column marks a request registered at enqueue time and not yet claimed by a
 * worker, which cannot be reconstructed after the fact. NULL reads back as
 * "claimed", which is how every existing row already behaves — swept on
 * `last_heartbeat_at` exactly as before. Idempotent.
 */
const ADD_ACTIVE_REQUESTS_QUEUED_AT_MIGRATION = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'active_requests'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'active_requests' AND column_name = 'queued_at'
  ) THEN
    EXECUTE 'ALTER TABLE active_requests ADD COLUMN queued_at BIGINT';
  END IF;
END $$;
`;

// FIX-682.
/**
 * Add the `tenant_id` column to older `sessions`, `requests`, and
 * `active_requests` tables. Idempotent — wrapped in a DO block so absence of
 * the column adds it and presence is a no-op. Must run BEFORE the index DDL so
 * `idx_sessions_user_tenant` / `idx_requests_session_tenant` find the column.
 */
const ADD_TENANT_ID_MIGRATION = `
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sessions', 'requests', 'active_requests']
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = current_schema() AND table_name = t
    ) AND NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = t AND column_name = 'tenant_id'
    ) THEN
      EXECUTE format('ALTER TABLE %I ADD COLUMN tenant_id TEXT', t);
    END IF;
  END LOOP;
END $$;
`;

// BP-030.
/**
 * Add the nullable `flow_id` column — the owning flow instance — to
 * `sessions`, `requests` and `active_requests` tables created before instance
 * ownership existed. Idempotent. Must run BEFORE the index DDL so the
 * `idx_*_flow_id` indexes find the column.
 *
 * Nullable, **no backfill**: a row from before the field is attributed by the
 * documented offline migration, which maps each historical row to a known
 * registered instance. A blanket `flow_id = flow_kind` would silently assign a
 * collection's history to whichever member happens to share the kind's name.
 * Known singleton rows need no backfill to keep working — the runtime reads a
 * NULL owner on a singleton kind compatibly.
 */
// FIX-1442.
/**
 * Add the nullable `org_id` column to a `schedule_index` created
 * before schedules carried an organization.
 *
 * Nullable with **no backfill**: the organization a standing instruction fires
 * into is not recoverable from the row, and defaulting it would point somebody's
 * schedule at an organization they never chose. A row that reads back with no
 * organization is quarantined rather than dispatched.
 */
const ADD_SCHEDULE_INDEX_ORG_ID_MIGRATION = `
ALTER TABLE IF EXISTS schedule_index ADD COLUMN IF NOT EXISTS org_id TEXT;
`;

// BP-030.
/**
 * Re-key a `wakes` table created before wakes were kept per resolver
 * identity, from (tenant, session, entry) to (tenant, session, entry,
 * resolver identity). Every kept wake names none (`''`), so they keep
 * coalescing with each other as before. Only a table with no `resolved_by`
 * column is re-keyed. Idempotent: a table that has `resolved_by` is left
 * alone, and a fresh database, where the table is created with the key, skips
 * it.
 *
 * A nullable `resolved_by` outside the primary key never shipped (only
 * unreleased branch commits had it), so this handles main's no-column layout only.
 */
const WAKES_RESOLVER_KEY_MIGRATION = `
DO $$
DECLARE
  pk TEXT;
BEGIN
  IF to_regclass('wakes') IS NOT NULL THEN
    IF NOT EXISTS (
      SELECT 1 FROM pg_attribute
       WHERE attrelid = to_regclass('wakes') AND attname = 'resolved_by' AND NOT attisdropped
    ) THEN
      ALTER TABLE wakes ADD COLUMN resolved_by TEXT NOT NULL DEFAULT '';
      SELECT conname INTO pk FROM pg_constraint WHERE conrelid = to_regclass('wakes') AND contype = 'p';
      IF pk IS NOT NULL THEN
        EXECUTE format('ALTER TABLE wakes DROP CONSTRAINT %I', pk);
      END IF;
      ALTER TABLE wakes ADD PRIMARY KEY (tenant_key, session_id, entry, resolved_by);
    END IF;
  END IF;
END $$;
`;

// FIX-1546; BP-030.
/**
 * Re-key a `schedule_index` created before rows carried their
 * storage cell from `(user_id, key)` to `(cell, key)`.
 *
 * Every existing row is adopted as the person's own app-wide cell: every
 * released version wrote index rows only from that cell, so the value is known,
 * not guessed. The cell is the engine's storage key for it — the user
 * id with `\` and `:` escaped — so the next write from that cell updates the
 * same row rather than adding a second one.
 *
 * One DO block, so it runs as one statement: it either completes or leaves the
 * old table untouched. Idempotent — a table that already has `cell` is left
 * alone. The primary key is found by lookup rather than by name, so a table
 * whose constraint was named by hand is converted too. Runs after the `org_id`
 * migration.
 */
const ADD_SCHEDULE_INDEX_CELL_MIGRATION = String.raw`
DO $$
DECLARE
  pk TEXT;
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'schedule_index'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'schedule_index' AND column_name = 'cell'
  ) THEN
    ALTER TABLE schedule_index ADD COLUMN cell TEXT;
    UPDATE schedule_index
       SET cell = replace(replace(user_id, '\', '\\'), ':', '\:')
     WHERE cell IS NULL;
    ALTER TABLE schedule_index ALTER COLUMN cell SET NOT NULL;
    SELECT conname INTO pk
      FROM pg_constraint
     WHERE conrelid = 'schedule_index'::regclass AND contype = 'p';
    IF pk IS NOT NULL THEN
      EXECUTE format('ALTER TABLE schedule_index DROP CONSTRAINT %I', pk);
    END IF;
    ALTER TABLE schedule_index ADD PRIMARY KEY (cell, key);
  END IF;
END $$;
`;

const ADD_FLOW_ID_MIGRATION = `
DO $$
DECLARE
  t TEXT;
BEGIN
  FOREACH t IN ARRAY ARRAY['sessions', 'requests', 'active_requests']
  LOOP
    IF EXISTS (
      SELECT 1 FROM information_schema.tables
      WHERE table_schema = current_schema() AND table_name = t
    ) AND NOT EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = current_schema() AND table_name = t AND column_name = 'flow_id'
    ) THEN
      EXECUTE format('ALTER TABLE %I ADD COLUMN flow_id TEXT', t);
    END IF;
  END LOOP;
END $$;
`;

// FIX-1009.
/**
 * Add the `parent_session_id` column to an older `sessions` table.
 * Idempotent — wrapped in a DO block so absence of the column adds it and
 * presence is a no-op. Must run BEFORE the index DDL so
 * `idx_sessions_parent_session_id` finds the column.
 *
 * Nullable with no default, and **no backfill is needed or possible**: nothing
 * writes a parent id yet, so every pre-existing row is genuinely top-level and
 * NULL is the correct value for all of them.
 */
const ADD_PARENT_SESSION_ID_MIGRATION = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'sessions'
  ) AND NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = current_schema() AND table_name = 'sessions' AND column_name = 'parent_session_id'
  ) THEN
    EXECUTE 'ALTER TABLE sessions ADD COLUMN parent_session_id TEXT';
  END IF;
END $$;
`;

const ACTIVE_REQUESTS_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_active_requests_heartbeat  ON active_requests(last_heartbeat_at)",
  "CREATE INDEX IF NOT EXISTS idx_active_requests_user_id    ON active_requests(user_id)",
  "CREATE INDEX IF NOT EXISTS idx_active_requests_session_id ON active_requests(session_id)"
];

const RESOURCE_CONTENT_TABLE = `
CREATE TABLE IF NOT EXISTS resource_content (
  scope_type    TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  resource_key  TEXT NOT NULL,
  content       TEXT NOT NULL,
  PRIMARY KEY (scope_type, scope_id, resource_key)
);
`;

// No secondary index here: the primary key leads with the scope columns, and
// prefix reads use `idx_resource_content_key` in CONCURRENT_INDEXES.
const RESOURCE_CONTENT_INDEXES: string[] = [];

const RESOURCE_STATE_TABLE = `
CREATE TABLE IF NOT EXISTS resource_state (
  scope_type    TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  resource_key  TEXT NOT NULL,
  state         JSONB NOT NULL,
  version       BIGINT NOT NULL DEFAULT 1,
  lifecycle     TEXT NOT NULL DEFAULT 'live',
  PRIMARY KEY (scope_type, scope_id, resource_key)
);
`;

// As for resource_content: prefix reads use `idx_resource_state_key` in
// CONCURRENT_INDEXES.
const RESOURCE_STATE_INDEXES: string[] = [];

// Index entries for resource collections: one row per (row, index, value), so
// a collection can be looked up by a declared field without reading its rows.
// Generic on purpose: a new index needs no DDL. The built-marker table records
// which (scope, collection, index) has finished its first build, and `build_id`
// the token of the build that set it; `key_regex`
// is the collection pattern as a regular expression, so a write can clear the
// markers covering its key inside its own statement. Both are kept in step
// with resource_state by createPostgresResourceStateStore.
//
// The six columns are the entry's identity, as on SQLite, but the unique
// index keys `md5(value)`, not `value`: a B-tree entry is capped near 2.7 KB,
// so keying the raw value would refuse a long one. `findKeys` matches the
// digest and then the full value, so a digest collision cannot return a key
// whose value differs. Two values sharing a digest within one row's entries
// would keep one entry, for a row whose writer chose both values.
const RESOURCE_INDEX_TABLES = [
  `
CREATE TABLE IF NOT EXISTS resource_index (
  scope_type    TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  collection    TEXT NOT NULL,
  index_name    TEXT NOT NULL,
  value         TEXT NOT NULL,
  resource_key  TEXT NOT NULL
);
`,
  `
CREATE TABLE IF NOT EXISTS resource_index_built (
  scope_type    TEXT NOT NULL,
  scope_id      TEXT NOT NULL,
  collection    TEXT NOT NULL,
  index_name    TEXT NOT NULL,
  status        TEXT NOT NULL,
  build_id      TEXT NOT NULL,
  key_regex     TEXT,
  PRIMARY KEY (scope_type, scope_id, collection, index_name)
);
`
];

const RESOURCE_INDEX_INDEXES = [
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_resource_index_entry ON resource_index(scope_type, scope_id, collection, index_name, md5(value), resource_key)",
  "CREATE INDEX IF NOT EXISTS idx_resource_index_key ON resource_index(scope_type, scope_id, resource_key)"
];

const REQUEST_EVENTS_TABLE = `
CREATE TABLE IF NOT EXISTS request_events (
  request_id      TEXT NOT NULL,
  sequence_number INTEGER NOT NULL,
  event_data      TEXT NOT NULL,
  PRIMARY KEY (request_id, sequence_number)
);
`;

const REQUEST_EVENTS_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_request_events_request_id ON request_events(request_id)"
];

// Request items: one row per item produced by a request. PK
// `(request_id, item_id)` so keyed-component re-emissions UPSERT in place.
// Per-row storage keeps unchanged rows out of every flush's TOAST rewrite.
const REQUEST_ITEMS_TABLE = `
CREATE TABLE IF NOT EXISTS request_items (
  request_id  TEXT   NOT NULL,
  item_id     TEXT   NOT NULL,
  sequence    BIGINT NOT NULL,
  item_type   TEXT   NOT NULL,
  data        JSONB  NOT NULL,
  PRIMARY KEY (request_id, item_id)
);
`;

const REQUEST_ITEMS_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_request_items_request_sequence ON request_items(request_id, sequence)"
];

// FIX-401: durable sequencer checkpoints. Identity is
// (request_id, block_instance_id); upsert overwrites the latest record,
// delete removes it at terminal completion. `data` is JSONB so the schema
// can evolve without ALTER TABLE — scalar columns are indexed access paths
// only, never the source of truth for record content.
const SEQUENCER_CHECKPOINTS_TABLE = `
CREATE TABLE IF NOT EXISTS sequencer_checkpoints (
  request_id               TEXT NOT NULL,
  block_instance_id        TEXT NOT NULL,
  parent_block_instance_id TEXT,
  step_index               INTEGER NOT NULL,
  version                  INTEGER NOT NULL,
  created_at               BIGINT NOT NULL,
  data                     JSONB NOT NULL,
  PRIMARY KEY (request_id, block_instance_id)
);
`;

const SEQUENCER_CHECKPOINTS_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_sequencer_checkpoints_request_id ON sequencer_checkpoints(request_id)"
];

// Optional schedule index for `createPostgresScheduleIndex`. Keyed by
// (cell, key) — the storage cell a schedule lives in plus its key, so one
// schedule is one row (FIX-1546); `user_id` is who it runs as. A derived
// read-model of schedule resource collections. `next_fire_at` is ms since epoch and is scanned/advanced
// inside one transaction by claimDue (SELECT ... FOR UPDATE SKIP LOCKED).
const SCHEDULE_INDEX_TABLE = `
CREATE TABLE IF NOT EXISTS schedule_index (
  cell         TEXT NOT NULL,
  key          TEXT NOT NULL,
  user_id      TEXT NOT NULL,
  org_id       TEXT,
  cron         TEXT NOT NULL,
  timezone     TEXT,
  next_fire_at BIGINT NOT NULL,
  PRIMARY KEY (cell, key)
);
`;

const SCHEDULE_INDEX_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_schedule_index_next_fire_at ON schedule_index (next_fire_at)"
];

// Per-request runOnce result store. Identity is (request_id, key); inserts
// upsert on the primary key. `value` is JSONB so adapters can roundtrip
// arbitrary JSON-serializable results without ALTER TABLE.
const REQUEST_RUNONCE_TABLE = `
CREATE TABLE IF NOT EXISTS request_runonce (
  request_id TEXT NOT NULL,
  key        TEXT NOT NULL,
  value      JSONB NOT NULL,
  PRIMARY KEY (request_id, key)
);
`;

const REQUEST_RUNONCE_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_request_runonce_request_id ON request_runonce(request_id)"
];

// FIX-140 / FIX-141: suspension records for durable execution. Identity is
// (request_id, suspension_id); `data` is JSONB storing the full
// SuspensionRecord. Scalar columns enable indexed queries. `status` /
// `resolved_at` (FIX-141) are denormalized from the blob so the retention
// sweeper's `pruneTerminalBefore` can bound an indexed DELETE by
// (status, resolved_at) instead of scanning every row.
const SUSPENSION_RECORDS_TABLE = `
CREATE TABLE IF NOT EXISTS suspension_records (
  request_id    TEXT NOT NULL,
  suspension_id TEXT NOT NULL,
  data          JSONB NOT NULL,
  created_at    BIGINT NOT NULL,
  status        TEXT,
  resolved_at   BIGINT,
  PRIMARY KEY (request_id, suspension_id)
);
`;

// FIX-141: add the denormalized status / resolved_at columns to a pre-FIX-141
// `suspension_records` table. Guarded on table existence because migrations run
// BEFORE the CREATE TABLE DDL — on a fresh database the table doesn't exist yet
// (the CREATE TABLE above already includes the columns), so this no-ops there.
const ADD_SUSPENSION_STATUS_COLUMNS_MIGRATION = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'suspension_records'
  ) THEN
    EXECUTE 'ALTER TABLE suspension_records ADD COLUMN IF NOT EXISTS status TEXT';
    EXECUTE 'ALTER TABLE suspension_records ADD COLUMN IF NOT EXISTS resolved_at BIGINT';
    -- Backfill from the JSONB blob: terminal records resolved before the
    -- upgrade are never re-set(), so without this their scalar columns stay
    -- NULL and pruneTerminalBefore never reaps them. Guarded by status IS NULL
    -- so it only touches un-backfilled rows and is safe to re-run.
    EXECUTE 'UPDATE suspension_records SET status = data->>''status'', resolved_at = (data->>''resolvedAt'')::bigint WHERE status IS NULL';
  END IF;
END $$;
`;

/**
 * Add `version` and `lifecycle` to a pre-CAS `resource_state` table.
 *
 * Purely additive: `ADD COLUMN IF NOT EXISTS ... DEFAULT`, no `DROP NOT NULL`,
 * no table rewrite, indexes untouched. `state` stays `JSONB NOT NULL` — a
 * tombstone stores `{}` rather than a null state precisely so this stays a
 * pure `ADD COLUMN`.
 *
 * The defaults are the legacy contract: an existing row becomes **live at
 * version 1**, never absent, so a reader that predates versioning keeps seeing
 * its data and an `expectedVersion: 0` create against it correctly conflicts.
 */
const ADD_RESOURCE_STATE_VERSIONING_MIGRATION = `
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM information_schema.tables
    WHERE table_schema = current_schema() AND table_name = 'resource_state'
  ) THEN
    EXECUTE 'ALTER TABLE resource_state ADD COLUMN IF NOT EXISTS version BIGINT NOT NULL DEFAULT 1';
    EXECUTE 'ALTER TABLE resource_state ADD COLUMN IF NOT EXISTS lifecycle TEXT NOT NULL DEFAULT ''live''';
  END IF;
END $$;
`;

const SUSPENSION_RECORDS_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_suspension_records_request_id ON suspension_records(request_id)",
  "CREATE INDEX IF NOT EXISTS idx_suspension_records_created_at ON suspension_records(created_at)",
  "CREATE INDEX IF NOT EXISTS idx_suspension_records_status_resolved ON suspension_records(status, resolved_at)"
];

// FIX-140: lease records for preventing concurrent resume. One active
// lease per request at a time.
const LEASES_TABLE = `
CREATE TABLE IF NOT EXISTS leases (
  request_id  TEXT PRIMARY KEY,
  lease_id    TEXT NOT NULL,
  holder      TEXT NOT NULL,
  acquired_at BIGINT NOT NULL,
  expires_at  BIGINT NOT NULL
);
`;

const LEASES_INDEXES = [
  "CREATE INDEX IF NOT EXISTS idx_leases_expires_at ON leases(expires_at)"
];

// FIX-2078 D1: wakes, a debt's due time kept until a pass in its session
// clears it. One row per (tenant, session, entry, resolver identity);
// `tenant_key` and `resolved_by` are '' for none so the key has no NULL.
// `due_at` is indexed for the sweeper's read.
const WAKES_TABLE = `
CREATE TABLE IF NOT EXISTS wakes (
  tenant_key TEXT NOT NULL,
  session_id TEXT NOT NULL,
  entry      TEXT NOT NULL,
  flow_kind  TEXT NOT NULL,
  user_id    TEXT NOT NULL,
  org_id     TEXT NOT NULL,
  due_at     BIGINT NOT NULL,
  land_by    BIGINT NOT NULL,
  resolved_by TEXT NOT NULL DEFAULT '',
  version    BIGINT NOT NULL,
  created_at BIGINT NOT NULL,
  updated_at BIGINT NOT NULL,
  PRIMARY KEY (tenant_key, session_id, entry, resolved_by)
);
`;

const WAKES_INDEXES = ["CREATE INDEX IF NOT EXISTS idx_wakes_due_at ON wakes(due_at)"];

// FIX-428.
/**
 * One-shot rename migrations for deployments that ran the older schema
 * (project scope). Idempotent: each statement no-ops once the new name is in
 * place, so subsequent boots are cheap. Must run BEFORE the CREATE TABLE / INDEX
 * DDL so the create steps see the renamed columns and don't try to add an
 * `org_id` index to a table that still has `project_id`.
 */
const PROJECT_TO_ORG_MIGRATIONS = [
  // Rename the `projects` table to `orgs` only when `projects` exists and
  // `orgs` does not — a fresh database skips both branches.
  `DO $$
  BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'projects')
       AND NOT EXISTS (SELECT 1 FROM information_schema.tables WHERE table_schema = current_schema() AND table_name = 'orgs') THEN
      EXECUTE 'ALTER TABLE projects RENAME TO orgs';
    END IF;
  END $$;`,

  // Rename `project_id` columns on each table that carries one. Wrapped in a
  // DO block so the absence of the old column on a fresh database is a no-op
  // rather than a hard error.
  `DO $$
  DECLARE
    t TEXT;
  BEGIN
    FOREACH t IN ARRAY ARRAY['sessions', 'requests', 'active_requests']
    LOOP
      IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = t AND column_name = 'project_id'
      ) AND NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = t AND column_name = 'org_id'
      ) THEN
        EXECUTE format('ALTER TABLE %I RENAME COLUMN project_id TO org_id', t);
      END IF;
    END LOOP;
  END $$;`,

  // Rename indexes whose names referenced the old column. `ALTER INDEX IF
  // EXISTS` is a no-op on a fresh database (where the new name is created
  // directly by the CREATE INDEX block below).
  "ALTER INDEX IF EXISTS idx_requests_project_id RENAME TO idx_requests_org_id",
  "ALTER INDEX IF EXISTS idx_projects_user_id RENAME TO idx_orgs_user_id",
  "ALTER INDEX IF EXISTS idx_projects_updated_at RENAME TO idx_orgs_updated_at",

  // FIX-438: ensure `active_requests.source` exists on pre-FIX-438 schemas.
  // Idempotent on fresh databases.
  ADD_ACTIVE_REQUESTS_SOURCE_MIGRATION,

  // FIX-999: add the nullable `queued_at` column to pre-FIX-999
  // `active_requests`. Existing rows read back as claimed and are swept exactly
  // as before. Idempotent — no-op once the column exists.
  ADD_ACTIVE_REQUESTS_QUEUED_AT_MIGRATION,

  // FIX-682: add the nullable `tenant_id` column to pre-isolation `sessions`,
  // `requests`, and `active_requests` tables. Existing rows read back as
  // no-tenant. Idempotent — no-op once the column exists.
  ADD_TENANT_ID_MIGRATION,

  // FIX-1009: add the nullable `parent_session_id` column to pre-parentage
  // `sessions`. Existing rows read back as top-level; no backfill is needed
  // because nothing writes a parent id yet. Idempotent — no-op once present.
  ADD_PARENT_SESSION_ID_MIGRATION,
  // Instance ownership: add the nullable `flow_id` owner column to the three
  // tables that carry it. No backfill — see the migration's note.
  ADD_FLOW_ID_MIGRATION,
  // FIX-141: ensure `suspension_records.status` / `resolved_at` exist on
  // pre-FIX-141 schemas. Idempotent on fresh databases.
  ADD_SUSPENSION_STATUS_COLUMNS_MIGRATION,

  // FIX-992: add `version` / `lifecycle` to a pre-CAS `resource_state`.
  // Purely additive; existing rows become live at version 1.
  ADD_RESOURCE_STATE_VERSIONING_MIGRATION,

  // FIX-1442: add the nullable `org_id` column to a pre-attribution
  // `schedule_index`. No backfill — see the migration's note.
  ADD_SCHEDULE_INDEX_ORG_ID_MIGRATION,

  // FIX-1546: re-key a pre-cell `schedule_index` on (cell, key), adopting
  // every existing row as its person's own cell. See the migration's note.
  ADD_SCHEDULE_INDEX_CELL_MIGRATION,

  // Keep a wake per resolver identity: re-key `wakes` on `resolved_by`.
  WAKES_RESOLVER_KEY_MIGRATION
];

/**
 * Stable advisory lock key for schema initialization.
 * Prevents concurrent `CREATE TABLE IF NOT EXISTS` races in serverless
 * environments where multiple cold starts hit initializeSchema simultaneously.
 * (Postgres `IF NOT EXISTS` checks and type catalog inserts are not atomic —
 * two concurrent CREATE TABLE statements can both pass the existence check
 * and then collide on the pg_type unique constraint.)
 */
const SCHEMA_LOCK_KEY = 819297; // arbitrary stable integer

function getSchemaDDL(): {
  migrations: string[];
  tables: string[];
  indexes: string[];
  concurrentIndexes: string[];
} {
  return {
    migrations: PROJECT_TO_ORG_MIGRATIONS,
    tables: [
      SESSIONS_TABLE,
      REQUESTS_TABLE,
      USERS_TABLE,
      ORGS_TABLE,
      ACTIVE_REQUESTS_TABLE,
      RESOURCE_CONTENT_TABLE,
      RESOURCE_STATE_TABLE,
      ...RESOURCE_INDEX_TABLES,
      REQUEST_EVENTS_TABLE,
      REQUEST_ITEMS_TABLE,
      REQUEST_RUNONCE_TABLE,
      SEQUENCER_CHECKPOINTS_TABLE,
      SCHEDULE_INDEX_TABLE,
      SUSPENSION_RECORDS_TABLE,
      LEASES_TABLE,
      WAKES_TABLE
    ],
    indexes: [
      ...SESSIONS_INDEXES,
      ...REQUESTS_INDEXES,
      ...USERS_INDEXES,
      ...ORGS_INDEXES,
      ...ACTIVE_REQUESTS_INDEXES,
      ...RESOURCE_CONTENT_INDEXES,
      ...RESOURCE_STATE_INDEXES,
      ...RESOURCE_INDEX_INDEXES,
      ...REQUEST_EVENTS_INDEXES,
      ...REQUEST_ITEMS_INDEXES,
      ...REQUEST_RUNONCE_INDEXES,
      ...SEQUENCER_CHECKPOINTS_INDEXES,
      ...SCHEDULE_INDEX_INDEXES,
      ...SUSPENSION_RECORDS_INDEXES,
      ...LEASES_INDEXES,
      ...WAKES_INDEXES
    ],
    concurrentIndexes: CONCURRENT_INDEXES
  };
}

/**
 * The names of the tables this store creates, read off its own DDL so a table
 * added there is counted without a second list to keep. What
 * `storageSize` sums.
 */
export function storeTableNames(): string[] {
  return getSchemaDDL().tables.map((ddl) => {
    const name = /CREATE TABLE IF NOT EXISTS (\w+)/.exec(ddl)?.[1];
    if (name === undefined) throw new Error(`store-postgres: table DDL names no table: ${ddl.trim().slice(0, 60)}`);
    return name;
  });
}

/**
 * Initialize the schema using a QueryExecutor. Each query may run on a
 * different pool connection, so the advisory lock may leak onto an
 * unknown connection. Prefer `initializeSchemaWithDedicatedClient` when
 * you have direct pg.Pool access.
 */
export async function initializeSchema(executor: QueryExecutor): Promise<void> {
  const { migrations, tables, indexes, concurrentIndexes } = getSchemaDDL();

  await executor.query("SELECT pg_advisory_lock($1)", [SCHEMA_LOCK_KEY]);
  try {
    for (const ddl of migrations) {
      await executor.query(ddl);
    }
    for (const ddl of tables) {
      await executor.query(ddl);
    }
    for (const ddl of indexes) {
      await executor.query(ddl);
    }
    // Concurrent builds last, and one statement at a time: they cannot run
    // inside a transaction, and they are the only DDL here that can land on a
    // populated table (FIX-1010).
    await dropInvalidConcurrentIndexes((text, values) => executor.query(text, values));
    for (const ddl of concurrentIndexes) {
      await executor.query(ddl);
    }
  } finally {
    await executor.query("SELECT pg_advisory_unlock($1)", [SCHEMA_LOCK_KEY]);
  }
}

/**
 * Initialize the schema using a dedicated pool client so the advisory lock
 * and all DDL run on the same connection. This is critical for serverless —
 * a leaked lock (from lock/unlock on different connections) blocks other
 * function instances from initializing schema and causes indefinite hangs.
 *
 * Uses `pg_try_advisory_lock` with a retry loop rather than blocking
 * `pg_advisory_lock`, so a stuck lock from a prior instance doesn't hang
 * the current function.
 */
export async function initializeSchemaWithDedicatedClient(
  pool: import("pg").Pool
): Promise<void> {
  const { migrations, tables, indexes, concurrentIndexes } = getSchemaDDL();
  const client = await pool.connect();

  try {
    // Try the lock up to 20 times with 500ms between attempts (10s total).
    // If we never get it, skip schema init — another instance is presumably
    // running it, or the schema is already initialized.
    let locked = false;
    for (let attempt = 0; attempt < 20; attempt++) {
      const result = await client.query(
        "SELECT pg_try_advisory_lock($1) AS locked",
        [SCHEMA_LOCK_KEY]
      );
      if (result.rows[0]?.locked === true) {
        locked = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }

    if (!locked) {
      // Could not acquire lock — assume schema is being initialized elsewhere
      // or already exists. Our DDL uses IF NOT EXISTS so this is safe.
      console.warn(
        "[flow-state/store-postgres] could not acquire schema advisory lock; skipping init"
      );
      return;
    }

    try {
      for (const ddl of migrations) {
        await client.query(ddl);
      }
      for (const ddl of tables) {
        await client.query(ddl);
      }
      for (const ddl of indexes) {
        await client.query(ddl);
      }
      // See `initializeSchema` — concurrent builds run outside a transaction,
      // one statement at a time (FIX-1010).
      await dropInvalidConcurrentIndexes((text, values) => client.query(text, values));
      for (const ddl of concurrentIndexes) {
        await client.query(ddl);
      }
    } finally {
      await client.query("SELECT pg_advisory_unlock($1)", [SCHEMA_LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}
