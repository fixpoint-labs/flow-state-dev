---
"@flow-state-dev/store-sqlite": minor
"@flow-state-dev/store-postgres": minor
---

A database created by an older store schema is refused at startup instead of migrated in place (FIX-3099).

- **Breaking: recreate databases created by older versions.** `createSQLiteStores`, `createPostgresStores` and both packages' `initializeSchema` no longer upgrade an existing database. They used to add or rename columns on open (`project_id` to `org_id`, `tenant_id`, `flow_id`, `parent_session_id`, `active_requests.source` and `queued_at`, `suspension_records.status` and `resolved_at`, `resource_state.version` and `lifecycle`, `schedule_index.org_id`) and re-key `schedule_index` on `cell` and `wakes` on `resolved_by`. Now a database whose tables lack any of these columns is refused at startup with an error that names the table and the column, for example `this database was created by an older @flow-state-dev/store-sqlite schema (active_requests has no queued_at column); create a fresh database, older databases are not migrated`. Point the store at a fresh database (a new SQLite file, or an empty Postgres schema). A fresh database initializes as before.
- With `skipSchemaInit: true` no check runs, as no schema DDL runs.

Docs: packages/store-sqlite/README.md and packages/store-postgres/README.md (an older database is refused at startup and must be recreated; no in-place upgrade)
