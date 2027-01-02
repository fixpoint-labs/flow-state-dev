# @flow-state-dev/store-postgres

## 0.7.0

### Minor Changes

- 7c58d74: A comment, review or issue from someone the user hasn't listed as trusted can have the team read the project, file tasks, tell a teammate, ask the user and report progress, and nothing else (FIX-2686). Every other tool is off on the turn it wakes, web lookups and a plugin's tools included, by webhook or poll. The limit follows the work: a task it files, a teammate it tells, the turn that hears the task end, and a restart. The user's own reply is an ordinary turn, with every tool.

  - **Coding tasks.** A task filed from such a turn for a worker whose tools nothing limits, such as a coding agent, waits for the user's yes, on an approval that shows the whole task. Such a turn can't message a coding agent.
  - **Trusted reviewers.** On GitHub, a comment isn't limited when everyone who wrote or last edited it is on the trusted reviewers list. It arrives without the pull request's title, which someone else may have written. Hiring, firing and changing the list still wait for the user. A check result, or anything GitHub can't confirm, is limited.
  - **Memory.** Nothing is remembered from a limited turn, then or on the user's next one.
  - **Your own worker flows.** The limit comes with the shared worker tools (`workerTurnTools`). A flow whose model step doesn't use them runs no turn on such a message: it lands as a line in the conversation.

  A provider passed to `defineSubscriptionServiceFlow` says whom the user trusts with the new `trusts(event, entry, ctx)`. Without it, everything it delivers is limited. `SubscriptionEvent` gains `words`, which names who wrote a text. The internal events provider trusts its own.

  A generator's `disabledTools` also takes `{ except: [names] }`, which turns off every tool but those, and a mixin's preset can carry `disabledTools`.

  A task filed on a turn a webhook started now runs. Before, it never did.

  The `wakes` table of the SQLite and Postgres stores gains an `origin` column. A database made before this is refused at start, naming the column: start with a new one.

  Docs: the _Outside text_ page (what a turn woken by outside text can do), the generator page (`disabledTools`' `except`), `packages/workforce/README.md` (`trusts`, the short list of tools), `packages/memory/README.md` (turns it leaves out).

### Patch Changes

- 6d7af91: The debug reads can list every user and org resource stored for the caller, across all flows, with no session (FIX-3447).

  - `client.debug.listStored()` answers each resource and collection with the flows that declare it, how many records it holds and their size, and the records no running flow declares any more, by key and size. `client.debug.listStoredRecords(flow, ref, { limit, cursor, topic })` pages one's records by name and size, `client.debug.fetchStoredRecord(flow, ref, storageKey)` reads one record, and `client.debug.fetchStoredContent(flow, ref, storageKey)` reads its text.
  - They answer only where the debug endpoints are on (`debugEndpointsEnabled`). `secret` fields and other users' rows are left out.
  - The listings read no record's value on SQLite and Postgres: `ContentStore` and `ResourceStateStore` gain an optional `sizes(scopeType, scopeId, keyPrefix)`, the stored keys with their sizes. A store without it is measured by reading the values.

- Updated dependencies [3786ce5]
- Updated dependencies [da6920a]
- Updated dependencies [de92161]
- Updated dependencies [383b010]
- Updated dependencies [7c4df4c]
- Updated dependencies [f6c8a58]
- Updated dependencies [71c47a9]
- Updated dependencies [aa6d125]
- Updated dependencies [eec6b94]
- Updated dependencies [6f10f68]
- Updated dependencies [af4fbf4]
- Updated dependencies [acb70ec]
- Updated dependencies [98336be]
- Updated dependencies [664355e]
- Updated dependencies [ee0f09a]
- Updated dependencies [42dfbfa]
- Updated dependencies [da7293a]
- Updated dependencies [d68c099]
- Updated dependencies [aa20a8e]
- Updated dependencies [9a1b278]
- Updated dependencies [3ac22ee]
- Updated dependencies [41c8dc7]
- Updated dependencies [853c6bc]
- Updated dependencies [141389c]
- Updated dependencies [9624bf3]
- Updated dependencies [74af4a9]
- Updated dependencies [b63f512]
- Updated dependencies [36f1eb1]
- Updated dependencies [4cda6f5]
- Updated dependencies [56bd242]
- Updated dependencies [6d7af91]
- Updated dependencies [d724a93]
- Updated dependencies [c57fced]
- Updated dependencies [af9dcfb]
- Updated dependencies [54f0930]
- Updated dependencies [cf8632d]
- Updated dependencies [97d5158]
- Updated dependencies [354c6ec]
- Updated dependencies [e2af370]
- Updated dependencies [c2f69fb]
- Updated dependencies [7c58d74]
- Updated dependencies [4cda6f5]
- Updated dependencies [c339072]
- Updated dependencies [31b8225]
- Updated dependencies [ddaf170]
- Updated dependencies [2e1b3ec]
- Updated dependencies [f18e0de]
- Updated dependencies [ed7e95c]
- Updated dependencies [3efc5a5]
- Updated dependencies [1f57d63]
- Updated dependencies [a006454]
- Updated dependencies [244d8f9]
  - @flow-state-dev/engine@0.9.0
  - @flow-state-dev/core@0.9.0
  - @flow-state-dev/scheduled@0.5.2

## 0.6.1

### Patch Changes

- f2a5353: A durable task board reads what its open work costs, however many finished tasks it holds (FIX-3306).

  - **A request reads the tasks in play.** On a resource-backed board, `list()` and `listTasks(filter)` answer the open tasks (queued, running, waiting), the finished ones still owed to their filer, and every task the request read since. A finished task is read by id: `getCommitted(id)` and `getTask` read it, and `load(ids)` reads several. `getTask` reads a task's follow-ups too, so it shows the latest result. `get(id)` stays synchronous and answers only what the request has read. A board in memory still holds every task.
  - **History a page at a time.** `listTasks({ status: "done", limit, cursor })` returns `{ tasks, next }`: newest first, 50 by default, at most 200 (more is refused). The filter applies within a page, so a page can be short while `next` is set. `listPage(filter, { limit, cursor })` on the board's handle. The task tools' `listTasks` returns the tasks in play and the newest page, with `next`; pass it as `cursor` for the page after. With `under`, it returns the whole tree, finished tasks included, and no `next`.
  - **Task ledgers keep five indexes** (`parent`, `phase`, `causedBy`, `runSession`, `followUpOf`), and are lazy at every scope. A resource-backed board over a collection that doesn't declare them is refused by name: declare it with `defineTaskCollection`.
  - **`ResourceCollectionRef.findPage(index, value, { limit, after, order })`** reads a declared index a page at a time, returning `{ entries, next }` (core). The in-memory store keeps index entries as the SQL stores do, and every store's index lookup takes a page (engine, store-sqlite, store-postgres).

- Updated dependencies [822a0c6]
- Updated dependencies [d9c3ded]
- Updated dependencies [ffe148d]
- Updated dependencies [858493a]
- Updated dependencies [43e34a2]
- Updated dependencies [9576300]
- Updated dependencies [f2a5353]
- Updated dependencies [0352b81]
- Updated dependencies [0b8c802]
- Updated dependencies [ebbfe5f]
- Updated dependencies [cf0bc25]
- Updated dependencies [cbd536e]
- Updated dependencies [57c5dfa]
- Updated dependencies [ec17d9d]
- Updated dependencies [95895e4]
- Updated dependencies [ae65366]
- Updated dependencies [ae65366]
- Updated dependencies [fde45a5]
- Updated dependencies [bc0c1a9]
- Updated dependencies
- Updated dependencies [37bebff]
- Updated dependencies [b184af8]
- Updated dependencies [0a38494]
- Updated dependencies [cd6ac04]
- Updated dependencies [e3bdb68]
- Updated dependencies [0f58984]
- Updated dependencies [2b83ae3]
- Updated dependencies [09f5364]
- Updated dependencies [08e5a3f]
- Updated dependencies [a382ce4]
- Updated dependencies [f2f4217]
- Updated dependencies [b63162a]
- Updated dependencies [45e409f]
- Updated dependencies [dda56eb]
- Updated dependencies [0fbd956]
- Updated dependencies [1768743]
- Updated dependencies [6488ec2]
  - @flow-state-dev/core@0.8.0
  - @flow-state-dev/engine@0.8.0
  - @flow-state-dev/scheduled@0.5.1

## 0.6.0

### Minor Changes

- df943f1: The DevTool header shows how much space the store takes ("DB 42.3 MB"), with the store kind and what was measured in its tooltip (FIX-2975).

  - **`StoreRegistry.storageSize()`**, optional: a store answers its own size as `{ kind, bytes, location? }` (`StorageSize`, from `@flow-state-dev/engine/host`). An adapter that leaves it out keeps compiling, and the readout stays hidden for it.
  - **SQLite** counts the database file plus its `-wal` and `-shm` files; `location` is the file's path. A `:memory:` database offers no reading.
  - **Filesystem** (`filesystemStores` / `createFilesystemStores`) counts every file under `rootDir`, attachments under `<rootDir>/blobs` included; `location` is the folder.
  - **Postgres** sums `pg_total_relation_size` (table, indexes and TOAST) over the store's own tables only, never other tables in the same database; `location` is the database name, never the connection string.
  - **In memory**: no reading, and the DevTool shows nothing rather than a number.
  - **`GET /api/flows/debug/storage`** answers `200 { storage }` (`null` when the store can't measure itself). It sits behind the same debug gate as the other debug routes (`debugEndpointsEnabled` / `FSDEV_DEBUG_ENDPOINTS=1`, loopback or allow-listed origin) and the host's authentication. `client.debug.storage()` reads it (`DebugStorageResponse`).
  - The DevTool reads it on open, when its tab regains focus, and once a minute.

  Docs: apps/docs/docs/reference/stores.md (the optional `storageSize()` on a registry, what each built-in store counts), apps/docs/docs/reference/http-api.md (the `/api/flows/debug/storage` row under the debug routes), apps/docs/docs/reference/client.md (`client.debug.storage()`), apps/docs/docs/build/embed-the-devtool.md (the header's store-size readout and when it is hidden).

- 2450cfb: A database created by an older store schema is refused at startup instead of migrated in place (FIX-3099).

  - **Breaking: recreate databases created by older versions.** `createSQLiteStores`, `createPostgresStores` and both packages' `initializeSchema` no longer upgrade an existing database. They used to add or rename columns on open (`project_id` to `org_id`, `tenant_id`, `flow_id`, `parent_session_id`, `active_requests.source` and `queued_at`, `suspension_records.status` and `resolved_at`, `resource_state.version` and `lifecycle`, `schedule_index.org_id`) and re-key `schedule_index` on `cell` and `wakes` on `resolved_by`. Now a database whose tables lack any of these columns is refused at startup with an error that names the table and the column, for example `this database was created by an older @flow-state-dev/store-sqlite schema (active_requests has no queued_at column); create a fresh database, older databases are not migrated`. Point the store at a fresh database (a new SQLite file, or an empty Postgres schema). A fresh database initializes as before.
  - With `skipSchemaInit: true` no check runs, as no schema DDL runs.

  Docs: packages/store-sqlite/README.md and packages/store-postgres/README.md (an older database is refused at startup and must be recreated; no in-place upgrade)

### Patch Changes

- b6cbda2: A read across sessions can name one session (FIX-2946): `ctx.resources.acrossSessions().<name>.list({ where: { session } })`, alone or beside a `key` or `index` filter.

  - The store answers it in the same query, narrowed to that session, still joined on the owner and admitted per session. A session the caller can't reach answers an empty page, exactly as one that holds nothing does.
  - A cursor is bound to the session it was read for, and opens under no other filter.
  - This is how a user-scope view reads one conversation's session-scoped rows: a view still can't use `ctx.resources.at`.
  - `ResourceStateStore.listAcrossSessions` takes an optional `session` (the session's storage key). A custom store implements it as a narrowing of its owner query.

  - `resolveUserStorageKey` stays on the root: a host reading a user's stored records by hand (an upgrade step of its own) names the user's cell with it.

  Docs: apps/docs/docs/reference/resources.md (the `acrossSessions().list` filters gain `session`, and how it combines with `key` and `index`), packages/engine/README.md (`resolveUserStorageKey`, for a host reading a user's stored records).

- 896bb14: A scope decides who shares a resource; the owner decides who may look; name a session to reach its resources (FIX-2942).

  - **`ctx.resources.at({ session }).<name>`.** A block reads, lists and writes another session's session-scoped collections, with its own flow's definition at that session's address: `ctx.resources.at({ session: launchChatId }).notes.list()`. Every verb acts on that one session's entries. Writes are versioned like a local write; two sessions writing one entry conflict the way two local writers do, with no cross-session lock.
  - **Only the owner's sessions.** The session is reached only when the HTTP routes would admit the run's principal to it. A session of another user, org or tenant, one with no org, one an own-resolver flow refuses, and an id no one holds all answer every verb the same way: rejected with `SessionNotFoundError`. The owner is the only boundary: a run in a session a host opened, or a schedule's fire, reaches what its owner reaches, and schedules that run as the gateway share one owner. A turn a webhook delivery started, and the runs it fires, reach no session but their own (`UntrustedReachError`).
  - **The session written hears it.** A write publishes on that session's change-bus topics, as its own write would, never on the caller's. It starts a turn there only when the collection declares `wakeEntry: "<internal entry>"`: the write owes a wake on that session and entry before it is written, and writes under one resolver that land before it runs fold into one turn. That entry reads what changed and settles its wake like any wake entry. If the wake can't be owed, nothing is written and the write rejects; a write that fails after its wake was owed leaves one turn that finds nothing new. A turn that runs before the writing request's lease is up and finds nothing new holds its wake to the lease, so expect one more, empty turn then. A write into a session whose flow doesn't declare the entry is refused, naming the entry. The session's `reactTo` blocks don't run inside the writer's turn.
  - **Webhook turns are fenced.** A turn a webhook delivery started, or a run it fired, can name no session but its own: every verb is refused with `UntrustedReachError`. Both errors are exported from `@flow-state-dev/engine`, so a block can catch them by type.
  - **Single resources and projected collections** can't be reached this way yet; naming one throws, and with declared resources it doesn't compile: `at()` is typed to the session-scoped collections (a collection ref now carries its declared scope, `ResourceCollectionRef<State, "session">`).
  - **Flow construction checks.** `at` is a reserved resource accessor, and two session collections whose patterns overlap can't name different `wakeEntry`s.
  - **Use `ctx.sessions`** for what isn't a resource: another session's flow, readable state, history and turns.
  - **Wakes are kept per resolver.** A wake's key is now (tenant, session, entry, `resolvedBy`), with no resolver a key value of its own: `WakeKey` carries an optional `resolvedBy`, and `get`, `move` and `clear` act on that one wake. A woken run carries its wake's `resolvedBy` for the whole turn and reaches the own-resolver sessions that resolver admits; it reads and settles only its own resolver's wake. The cost: a burst of writes from principals of different resolvers starts one turn per resolver, not one in total. A burst under one resolver is still one turn. A `WakeStore` adapter outside this repo must key its wakes the same way.
  - **Schema migration for `wakes`.** SQLite and Postgres re-key `wakes` on start, adding `resolved_by` (`''` for none) to the primary key; SQLite rebuilds the table in one transaction. A wake stored before names no resolver, keeps coalescing with the other such wakes, and reaches no own-resolver session.
  - **Sessions record a per-birth `incarnationToken`.** It tells a session id deleted and taken again apart from the session it replaced, even within one millisecond. Every session store's `set` writes it once and keeps it (the memory and filesystem stores through `withWriteOnceSessionFields`, the SQL stores inside the write statement, through `writeOnceJsonKeys`). A store adapter outside this repo must do the same. A session from before the field has none and is compared by its birth time and lineage.

  - **The two errors, for `packages/engine/README.md`.** `SessionNotFoundError`: a named session this run may not reach, or that no one holds, with one message for both. `UntrustedReachError`: a turn a webhook delivery started named a session other than its own.

  Docs: packages/engine/README.md (`SessionNotFoundError`, `UntrustedReachError`), apps/docs resource guides (a "Reaching another session's resources" section beside `ctx.sessions`, with `wakeEntry` and the webhook fence), and the store adapters' schema notes for the `wakes` key, which now includes `resolved_by`.

- a29aa99: A lost schedule index heals itself, and GitHub polling says why it stops (FIX-2920).

  - **Kits get a start-up hook.** A kit's `install` may return `onStarted(host)`. It runs once per process, once the app serves (its router is built, or a job-queue worker starts processing), and never on `getRuntime()` alone. `host.userCells()` lists every user cell in the store and `host.readUserResources(cell, prefix)` reads one.
  - **`ScheduleIndex.ensure(entry)` is required.** It inserts an entry only when the index holds none for its cell and key, so a row still there keeps its due fire. The SQLite, Postgres and Vercel indexes implement it, and the conformance suite checks it. A custom `ScheduleIndex` must add it. `reassertSchedules` puts every enabled schedule of one cell back into an index through it.
  - **The workforce kit heals its indexes.** Once the app serves, every user's enabled clock routines and poll schedules go back into `routines.index` and `routines.poll.index`. A deleted or reset index file no longer leaves routines that never fire.
  - **GitHub polling says why it stops.** `readOperatorGitHubToken` is `operatorGitHubToken` plus where the token came from (`GITHUB_TOKEN`, which wins, or `gh auth token`) and why `gh` gave none. `checkGitHubToken` makes one `GET /user` call and returns the login, or why GitHub refused. A failing poll logs its reason once, and logs again when it works.
  - **The local cron logs a lease renewal that throws**, instead of idling without a word.

  Docs: apps/docs/docs/reference/schedules.md (`ensure` on the `ScheduleIndex` contract, and `reassertSchedules`), packages/scheduled/README.md (the new export), apps/docs/docs/build/webhooks/github-reviews.md (`readOperatorGitHubToken` and `checkGitHubToken` beside `operatorGitHubToken`), apps/docs/docs/concepts/kits-and-slots.md (the `onStarted` hook)

- 136e348: Collection reads by key prefix now walk an index range on the key instead of scanning the scope; on Postgres, the first start after upgrading builds `idx_resource_state_key` and `idx_resource_content_key` concurrently and drops `idx_resource_state_scope` and `idx_resource_content_scope`, and `@flow-state-dev/core/helpers` exports `keyPrefixSuccessor` for store adapters (FIX-2944).
- 16e6852: One read of a collection across every session its owner has, in one query a page, heard on one change topic (FIX-2945).

  - **`ctx.resources.acrossSessions().<name>.list({ after, where })`.** A block, a user-scope view's included, reads one session-scoped collection across all of the run's owner's sessions: `const page = await ctx.resources.acrossSessions().notes.list()`. Each entry in `page.entries` is `{ session, key, value }`: the session it belongs to (as `ctx.resources.at({ session })` takes it), its storage path there, and its state. Read-only.
  - **Paging.** A page holds up to 50 entries. Pass `page.next` as `after` for the next one, and stop only when `next` is absent: a page can be short, even empty, while `next` is set. Treat `next` as a token to hand back; it marks the last row read, which can be in a session the read left out. An `after` that isn't a cursor is refused with `AcrossSessionsCursorError`, which a view call answers as `400 invalid_cursor`: start the listing again.
  - **Filters.** `where: { key }` reads the entry at that path in each session; `where: { index, value }` reads a collection's declared index. A field with no declared index is refused, naming it: declare the index in the collection's `indexes` to filter on it. A session's declared indexes are now built at its first write that carries them; in a session written before this release, a filtered read checks every entry, so it stays correct, and keeps paying for that scan until the session is written to or looked up by index in it.
  - **Only the owner's sessions.** A session is answered only when `ctx.resources.at` would reach it: the same user, organization and tenant, and the same admission (an own-resolver flow's sessions, a machine's run). Any other session is left out as though it held nothing. A turn a webhook delivery started is refused with `UntrustedReachError`. A collection whose entries are lineage-shared can't be read this way.
  - **Notices.** In a view, the read is heard on one change topic per collection pattern and owner. Every write to any session's resources at a key the pattern covers wakes it, whatever the writing flow declares, so the view wakes for an entry filed in a session made after it ran. A deleted session's entries leave the view too. A client sees it as the user topic narrowed to `/sessions/<view flow>/<collection pattern>`; the same user in another organization never hears it, a write in a session the read would leave out (a flow whose own sign-in didn't sign the caller in for this view, or a pin they fail) wakes nothing, and a notice on it names no session id, no entry key and no request.
  - **Reserved accessor.** `acrossSessions`, like `at`, is a reserved resource accessor: a flow that declares a resource under that key is refused at definition. The registry `ctx.resources.at({ session })` returns has no `acrossSessions`.
  - **For store and bus adapters.** `ResourceStateStore` gains an optional `listAcrossSessions(query)`, one page joined to the session store on the full owner; without it the read is refused. `createInMemoryResourceStateStore` and `createFilesystemResourceStateStore` take `{ sessions }` for it (the registry factories pass it). A change-bus topic's `scope` can now be `"owner"`, the bus's own scope for these change topics; an adapter that treats the scope as an opaque string needs nothing.
  - **Schema.** SQLite adds `idx_sessions_owner`; Postgres adds `idx_sessions_owner` and `idx_sessions_tenant_owner`, built concurrently on start.

  - **The error, for `packages/engine/README.md`.** `AcrossSessionsCursorError`: an `after` that isn't a cursor this read hands back.

  Docs: packages/engine/README.md (`AcrossSessionsCursorError`), apps/docs resource guides (a "Looking across sessions" section beside the one on reaching another session's resources: the call, paging with `next` and restarting on `invalid_cursor`, the two filters, the reserved accessor, and that a view using it hears sessions made later).

- Updated dependencies [ffaee03]
- Updated dependencies [837c908]
- Updated dependencies [bc19c3d]
- Updated dependencies [a773670]
- Updated dependencies [c5e6759]
- Updated dependencies [60c2c3f]
- Updated dependencies [d9bf42c]
- Updated dependencies [b6cbda2]
- Updated dependencies [1bf85a9]
- Updated dependencies [2a694b8]
- Updated dependencies [bad8114]
- Updated dependencies [0514f84]
- Updated dependencies [e8c6a5c]
- Updated dependencies [57512a6]
- Updated dependencies [1c21194]
- Updated dependencies [73aa85a]
- Updated dependencies [f442cb5]
- Updated dependencies [a79076d]
- Updated dependencies [b668ed2]
- Updated dependencies [b0b9aa1]
- Updated dependencies [3a21218]
- Updated dependencies [df943f1]
- Updated dependencies [c9e90c3]
- Updated dependencies [a79076d]
- Updated dependencies [73b98c3]
- Updated dependencies [b0b9aa1]
- Updated dependencies [a526595]
- Updated dependencies [c67075e]
- Updated dependencies [8950097]
- Updated dependencies [019b156]
- Updated dependencies [b8bc878]
- Updated dependencies [81387f7]
- Updated dependencies [3925920]
- Updated dependencies [572d549]
- Updated dependencies [fad96df]
- Updated dependencies [9b18dd4]
- Updated dependencies [896bb14]
- Updated dependencies [61dc2da]
- Updated dependencies [3cc2bc2]
- Updated dependencies [409cd9f]
- Updated dependencies [4d46510]
- Updated dependencies [2f1597b]
- Updated dependencies [ad800d9]
- Updated dependencies [a29aa99]
- Updated dependencies [9365f1e]
- Updated dependencies [136e348]
- Updated dependencies [16e6852]
- Updated dependencies [d12e899]
- Updated dependencies [d714b9f]
- Updated dependencies [736a2d2]
- Updated dependencies [6968618]
- Updated dependencies [6a33d3f]
- Updated dependencies [7a6b090]
- Updated dependencies [aec3d83]
- Updated dependencies [c51d3e6]
- Updated dependencies [60ea736]
- Updated dependencies [e6236d8]
- Updated dependencies [096f58d]
  - @flow-state-dev/core@0.7.0
  - @flow-state-dev/engine@0.7.0
  - @flow-state-dev/scheduled@0.5.0

## 0.5.0

### Minor Changes

- 04812f3: A server block can read the running user's pending asks across every session in one call, `sessions.userSuspensions({ flowKinds })`, and a view that reads it wakes only when a suspension changes (FIX-2770).

  - **engine (breaking for custom stores):** `SuspensionStore` has a new required method, `listPendingForUser(query)`: one query that joins each suspension to its request and applies the user, tenant, organization, flow, pending status, expiry and waits-on-a-person checks inside it, returning rows built with `projectUserSuspension`. A custom suspension store gets a type error until it implements it; run `createPendingUserSuspensionsConformanceTests` from `@flow-state-dev/engine/testing` against it. `createInMemorySuspensionStore({ requests })` and `createFilesystemSuspensionStore(rootDir, { requests })` take the request store they join to; built without it, the method throws a `FlowStateConfigError`. `createInMemoryStores` and `createFilesystemStores` pass it for you.
  - **core:** the request host's `sessions` gains `userSuspensions({ flowKinds, after? })`: the principal's pending suspensions on 0 to 50 named flow kinds (more throws `FlowStateConfigError`), oldest first, 200 a page, with `more` and a `next` cursor `{ createdAt, requestId, suspensionId }` to pass back as `after`. Each row carries the ids, flow, session, kind, card shape, title, message, allowed actions, schema, render and times, never the run's `stepInput`, `resumeData` or `data`. A user or session view may call it; an org view may not.
  - **contracts / client:** a new change kind, `"suspension"`, published on a user's topic when a suspension waiting on them is written or deleted (never for a wait gate or an outside event's stop). A client that switches over every `ChangeKind` gets a new case.
  - **core:** `suspensionShape`, `SuspensionShape` and `USER_SUSPENSION_REASONS` (every stored reason that waits on a person) are exported from `@flow-state-dev/core/types`, beside `isUserSuspension`, along with `projectUserSuspension` and the row and query types a store builds. `@flow-state-dev/react` still exports `suspensionShape`, `SuspensionShape`, `SchemaField` and `SuspensionValueKind`, the same functions and types it had.
  - **contracts:** the card shape and schema analysis (`suspensionShape`, `analyzeResumeSchema`) and `USER_SUSPENSION_REASONS` live on the `@flow-state-dev/contracts/types/suspension` subpath, which core and react re-export from.

  Docs: packages/core/README.md (request host section: `sessions.userSuspensions`), packages/engine/README.md (the store method an adapter implements), apps/docs/docs/api/client.md (the `suspension` notice kind)

- b43424c: A change notice names what changed, so a screen can re-read only those rows (FIX-2625).

  - **contracts / client:** `WireNotice` gains `ids?: string[]`: the ids of what changed, never its data. Absent means read everything. A `board` notice names the tasks whose rows changed, a collection entry's `resource` notice names the entry's storage key (only when its path may be named: never an owner-private row or a user-scope entry), a `run` notice on a parent session's topic names the child session (on a user's own topic it names nothing, since that topic spans the user's orgs), and a `request` notice names the request. `items`, `state` and `resync` name nothing. `client.live` and `client.subscribe` pass them through; notices of one topic and kind waiting on a read union their ids, up to 100, past which a notice names none.
  - **engine:** `createFlowState({ noticeIds: { org: false } })` (also on `createFlowApiRouter`) turns ids off for a topic scope, for an app where even the timing of an org's changes is sensitive. No notice of that scope reaches a browser with ids, and a resource notice reaches a scope-wide subscription with no path, so every resource watcher in that scope reads everything on any resource change. On by default. A key other than `session`, `user` or `org`, or a non-boolean value, is refused at startup.
  - **store-postgres:** the Postgres bus carries ids across processes; a notice too large for `NOTIFY` drops its ids before it is widened to its scope.
  - **orchestration:** a task board's change notice names the task.

  A client from before this change ignores `ids` and reads everything, as before.

  Docs: apps/docs/guides/realtime.md (ids on a notice; turning them off per scope with `noticeIds`), apps/docs/docs/api/client.md (`WireNotice.ids`), apps/docs/docs/persistence/overview.md (what the Postgres bus carries), packages/client/README.md (`WireNotice.ids`), packages/engine/README.md (`noticeIds`), packages/core/README.md (notice ids)

- de09b77: **Breaking:** 1,107 exports are removed from the roots of the published `@flow-state-dev/*` packages, with no deprecated aliases, so importing one from a package root no longer compiles; some of them are still exported from another entry of the same package (FIX-2562).
- 95f3cce: **Breaking:** each store package's root carries what an app author imports, and a new `./host` entry carries what a host or adapter author builds with (FIX-2452). Nothing is deleted, and there are no aliases: an import from the root of a name that moved fails to compile with "has no exported member". Change the import path to `/host`.

  - **`@flow-state-dev/store-sqlite`** keeps `sqliteStores`, `SQLiteStoreOptions` and `createSQLiteScheduleIndex`. Moved to **`@flow-state-dev/store-sqlite/host`**: `createSQLiteStores`, `SQLiteStoreRegistry`, the per-store constructors (`createSQLiteSessionStore`, `createSQLiteRequestStore`, `createSQLiteUserStore`, `createSQLiteOrgStore`, `createSQLiteActiveRequestRegistry`, `createSQLiteCheckpointStore`, `createSQLiteTraceStore`, `createSQLiteSuspensionStore`, `createSQLiteLeaseStore`, `createSQLiteWakeStore`), `SQLiteTraceStoreOptions`, `CreateSQLiteRequestStoreOptions`, `initializeSchema`, `initializeSchemaDDL` and `applyConnectionPragmas`.
  - **`@flow-state-dev/store-postgres`** keeps `postgresStores`, `PostgresStoreOptions`, `PoolConfig` and `createPostgresScheduleIndex`. Moved to **`@flow-state-dev/store-postgres/host`**: `createPostgresStores`, `PostgresStoreRegistry`, the per-store constructors (`createPostgresSessionStore`, `createPostgresRequestStore`, `createPostgresUserStore`, `createPostgresOrgStore`, `createPostgresActiveRequestRegistry`, `createPostgresContentStore`, `createPostgresResourceStateStore`, `createPostgresCheckpointStore`, `createPostgresSuspensionStore`, `createPostgresLeaseStore`, `createPostgresWakeStore`), `initializeSchema`, `createPgPoolTx`, `QueryExecutor`, `TxClient` and `PostgresBus`.
  - **`@flow-state-dev/engine`** keeps the adapters `inMemoryStores` and `filesystemStores`, and `StoreAdapter`, `StoresConfig`, `CapabilitySlot` and `CapabilitySlotMap`. Moved to **`@flow-state-dev/engine/host`**: the registry factories `createInMemoryStores` and `createFilesystemStores`, and the per-store constructors (`createInMemorySessionStore`, `createInMemoryRequestStore`, `createInMemoryUserStore`, `createInMemoryOrgStore`, `createInMemoryContentStore`, `createInMemoryResourceStateStore`, `createInMemoryTraceStore`, `createInMemorySuspensionStore`, `createInMemoryLeaseStore`, `createInMemoryWakeStore`, and the `createFilesystem…Store` constructors for session, request, user, org, content, resource state, trace and wake).

  The two `initializeSchema` functions, one per store package, are no longer both on a package root.

  Docs: FIX-2452. packages/store-sqlite/README.md and packages/store-postgres/README.md: the root's names, then a _For host and adapter authors_ section listing `./host` and its names. packages/engine/README.md: the store factories and per-store constructors listed under `@flow-state-dev/engine/host`, `inMemoryStores` and `filesystemStores` on the root. packages/vercel/README.md and packages/fsdev/README.md: any `createPostgresStores` or `createSQLiteStores` import comes from `/host`. `server/schedule-index.md` and `streaming/trace-channel.md`: the `./host` import paths. The package-roots page: the store-sqlite and store-postgres rows (the root for app authors, `./host` for host and adapter authors, the rule `engine/host` follows), and engine's row names its store factories on `engine/host`.

### Patch Changes

- a27cf26: A task board open for one conversation no longer re-reads when a task is filed in another conversation of the same user (FIX-2750).

  - **contracts:** `WireNotice` gains an optional `partition`: on a `board` notice for a row added to a partitioned ledger, an opaque key for the partition the row went into. `ViewHearing` gains an optional `partitions`, the keys of the partitions a view's run read. `hearsNotice` skips a `board` notice whose `partition` the answer didn't read. A notice with no `partition`, or an answer that lists none, hears every board notice, as before.
  - **engine:** the push socket and the view route send a partition only as an HMAC-SHA256 key under the router's push secret, over the tenant and the partition. A key names no session and can't be matched by hashing guessed ids. Every process behind one address must share the push secret (`FSD_PUSH_SECRET`, or `serve({ pushSecret })`), which tickets already require. A host with no push names no partition in its answers. When the push secret changes while a socket is open (`secret: () => string`), the socket sends a `resync` on its topics before the first key made under the new secret, so every open view reads again.
  - **orchestration:** a partitioned task ledger (`partitionBy`) names its partition on each row-added notice and on each board read, so a conversation board hears only its own conversation's new rows.
  - **client:** a `partition` on a socket frame that isn't a string is dropped; the notice is kept.
  - **store-postgres:** the Postgres bus carries a notice's partition across processes, and drops it with the ids when the payload is too large.

  Docs: apps/docs/docs/api/client.md (the `onChange` notice can carry `partition` on a `board` notice: an opaque key to compare, never a session id)

- f89e8a5: The SQLite and Postgres request stores no longer keep a finished request's items in memory for the life of the server (FIX-2676).

  - **store-sqlite, store-postgres:** while a request runs, the store remembers what it last wrote for each item so the next write carries only what changed. That memory is now dropped once the request's run has ended, however it ended. Before, writes after the terminal status (`request.onFinished`, side-chain work, request-end hooks, the observer's own trace with trace observability on) or a failed terminal write left a serialized copy of the request's whole item log behind.
  - **engine:** `RequestStore` gains an optional `releaseItemTracking(requestId)`. The runtime calls it once the last live run of a request in the process has ended. A custom store that keeps per-request item state in memory implements it to drop that state; a store that keeps none omits it.

  Docs: packages/engine/README.md and apps/docs custom-store pages, if they list the `RequestStore` methods: add the optional `releaseItemTracking`.

- Updated dependencies [091a1dd]
- Updated dependencies [04812f3]
- Updated dependencies [61efa05]
- Updated dependencies [ec99b11]
- Updated dependencies [4b4a7d4]
- Updated dependencies [8e111c9]
- Updated dependencies [d30f516]
- Updated dependencies [f888e69]
- Updated dependencies [2cb6326]
- Updated dependencies [2876f11]
- Updated dependencies [a27cf26]
- Updated dependencies [77a6c9b]
- Updated dependencies [5e55476]
- Updated dependencies [81b1693]
- Updated dependencies [aa28006]
- Updated dependencies [e3ca793]
- Updated dependencies [7a2bb7e]
- Updated dependencies [ad80d4e]
- Updated dependencies [9d8f2be]
- Updated dependencies [0b56b1c]
- Updated dependencies [e505adf]
- Updated dependencies [98b888d]
- Updated dependencies [5b2bd16]
- Updated dependencies [819c2a5]
- Updated dependencies [fe85f56]
- Updated dependencies [8dfcb2e]
- Updated dependencies [091078d]
- Updated dependencies [f89e8a5]
- Updated dependencies [a06ad2d]
- Updated dependencies [ec679dd]
- Updated dependencies [4394069]
- Updated dependencies [21d31bc]
- Updated dependencies [44b199d]
- Updated dependencies [5549fd1]
- Updated dependencies [cf185b3]
- Updated dependencies [c7ce9ff]
- Updated dependencies [c487501]
- Updated dependencies [95d9686]
- Updated dependencies [1600ca1]
- Updated dependencies [6b360fa]
- Updated dependencies [3973e1f]
- Updated dependencies [41dcd7e]
- Updated dependencies [ae56d59]
- Updated dependencies [e238e18]
- Updated dependencies [a63b662]
- Updated dependencies [e9722ee]
- Updated dependencies [c049036]
- Updated dependencies [c049036]
- Updated dependencies [74a7b9d]
- Updated dependencies [b43424c]
- Updated dependencies [182fb96]
- Updated dependencies [3ef3979]
- Updated dependencies [3ef3979]
- Updated dependencies [42980e4]
- Updated dependencies [030eb14]
- Updated dependencies [f9daf5a]
- Updated dependencies [de09b77]
- Updated dependencies [2e7c92f]
- Updated dependencies [c82adfa]
- Updated dependencies [aa45e92]
- Updated dependencies [8ccec52]
- Updated dependencies [546603f]
- Updated dependencies [4a6643c]
- Updated dependencies [18adad9]
- Updated dependencies [246f0ba]
- Updated dependencies [4698256]
- Updated dependencies [0454257]
- Updated dependencies [85ca2a3]
- Updated dependencies [714e98f]
- Updated dependencies [91184e2]
- Updated dependencies [95f3cce]
- Updated dependencies [0454257]
- Updated dependencies [1e58902]
- Updated dependencies [81c145c]
- Updated dependencies [13e3970]
- Updated dependencies [ec1fdf9]
- Updated dependencies [1970b12]
- Updated dependencies [c36ffa0]
- Updated dependencies [23bac7e]
- Updated dependencies [1f46aaf]
- Updated dependencies [b5b52b9]
- Updated dependencies [ee91375]
  - @flow-state-dev/core@0.6.0
  - @flow-state-dev/scheduled@0.4.0
  - @flow-state-dev/engine@0.6.0

## 0.4.0

### Minor Changes

- d3eaa00: `postgresStores` now backs the `bus` slot, so on a host with more than one process over one Postgres a session view open on one process sees a change saved on another as soon as it is saved, and an idle view costs the database nothing. Each process with an open view holds one listening connection from `liveTailPool` and pings itself through it every 2 s; it reports `crossesProcesses: true` only while the ping comes back, so behind a transaction pooler (or after a silent drop) views keep the once-a-second read, and the process logs one warning naming the fix (a `liveTailPool` on a direct connection string). `createPostgresStores` returns the bus as `registry.bus`, and `close()` hands its connection back before ending the pools. Without a tail pool (`liveTailPool: null`, `{ pool }` without one, `{ executor }`) the bus stays in process. In `@flow-state-dev/engine`, `withChangeBus` now refuses stores that already publish to a different bus instead of publishing to both, a write's notice reaches subscribers one microtask sooner, and a notice that can't be assembled is debug-logged (FIX-2427).
- 45c158b: Resource state stores can keep index entries, so a collection can later be looked up by a declared field without reading its rows (FIX-2532, first of three changes).

  - **engine:** `ResourceStateStore.set` takes an optional sixth argument, `{ indexEntries }`, and the store may have an optional `indexes` member (`state`, `beginBuild`, `completeBuild`, `findKeys`). New types: `ResourceIndexEntry`, `ResourceStateSetOptions`, `ResourceIndexBuildState`, `ResourceIndexBuildEntry`, `ResourceStateIndexes`. Both are optional, so an existing adapter or test double still type-checks and behaves as before. `createResourceStateStoreConformanceTests` takes `indexes: true` to run the index cases against a store that implements them. The memory and filesystem stores implement no index verbs.
  - **store-sqlite / store-postgres:** implement the index verbs, with two new tables, `resource_index` and `resource_index_built`, created on open like every other table. Every resource write now also maintains them in the same commit, so **a database opened with `skipSchemaInit: true` must have had `initializeSchema` run against this version first**, or resource writes fail. On Postgres a successful `set` then runs one more statement that clears build markers its write could not see, so it costs one extra round trip.

### Patch Changes

- Updated dependencies [531bf32]
- Updated dependencies [05a7022]
- Updated dependencies [c67aa49]
- Updated dependencies [4d3f49e]
- Updated dependencies [a1386ea]
- Updated dependencies [46e4297]
- Updated dependencies [d3eaa00]
- Updated dependencies [f1e6315]
- Updated dependencies [45c158b]
- Updated dependencies [bc65135]
- Updated dependencies [65ee4c5]
- Updated dependencies [da4a4bb]
- Updated dependencies [5f569fd]
- Updated dependencies [844a4f9]
  - @flow-state-dev/engine@0.5.0
  - @flow-state-dev/core@0.5.0
  - @flow-state-dev/scheduled@0.3.2

## 0.3.1

### Patch Changes

- Updated dependencies [e0daf6e]
- Updated dependencies [b9e6dd0]
- Updated dependencies [151309c]
- Updated dependencies [9a355b2]
- Updated dependencies [824ce87]
- Updated dependencies [7d92efe]
- Updated dependencies [387bee2]
- Updated dependencies [6c4a3b3]
  - @flow-state-dev/engine@0.4.0
  - @flow-state-dev/core@0.4.0
  - @flow-state-dev/scheduled@0.3.1

## 0.3.0

### Minor Changes

- 2ce15c7: Wakes: a debt's due time the engine keeps, one per session and internal entry (FIX-2078). The durability sweeper fires each due wake's entry in its session, as the session's owner, and re-arms on the earliest one; a pass in that session moves or clears it. `StoreRegistry.wakes` (`WakeStore`) is optional: the in-memory, filesystem, SQLite and Postgres stores keep wakes, and a custom store without them still loads, with debts paid on their fast paths only (the host says so once at start). `createFlowState({ maxDebtAgeMs })` sets how long a debt may stay outstanding past its due time, 24 hours by default. A host's shutdown waits for the requests its wakes started, up to `createFlowApiRouter({ shutdownDrainMs })` (10 s by default; `disposeFlowApiRouter(router, { drainMs })` per call), then aborts the rest and logs how many: each wake stays, and the next host fires it again. `@flow-state-dev/node`'s `serve()` passes what is left of its shutdown grace, through the server app's `dispose({ drainMs })`. At start the host reads its wake store once: one it can't read (a database upgraded without the migration that adds the wakes table) is treated as keeping none, with a one-time warning. **A Postgres or SQLite host that runs its migrations itself (`skipSchemaInit`) reruns them after upgrading**, or its wakes stay off. Custom store adapters can check theirs with `createWakeStoreConformanceTests` from `@flow-state-dev/engine/testing`.
- 02ee032: Remove backward-compatibility paths (FIX-1804, FIX-850): stores read only the current on-disk and table layouts with no migration of older data, `@flow-state-dev/claude-code` drops its package-root entry and deprecated handle aliases, `@flow-state-dev/patterns` drops `legacyWorkerAdapter` and `executableTaskSchema`, and removed options such as `clientData`, `requireOrg`, `presets`, `preset/*` model strings, `prefer` and `fileFilter`/`syncMode` are no longer refused by name.
- 8195995: Schedule index rows are now identified by the storage cell the schedule lives in plus its key, so a person's same-named schedules in two hired seats (or a seat and their app-wide flow) are two rows and turning one off no longer stops the other (FIX-1546). `ScheduleIndexRow` gains a required `cell`, `ScheduleIndex.remove` takes `{ cell, key }` instead of `(userId, key)`, and `CollectionHookContext` gains `cell`, the storage key the instance is persisted under. A custom `ScheduleIndex` must key its storage on `(cell, key)` and store `cell`; the conformance suite covers it. The SQLite and Postgres `schedule_index` tables are re-keyed on `(cell, key)` automatically at schema init, adopting every existing row as its person's own cell; with `skipSchemaInit: true`, apply the upgrade SQL in the schedule index reference. BullMQ scheduler ids are built from the cell and key; an app-wide schedule for an ordinary user id keeps its existing scheduler id.
- 97894aa: A flow can check every new session's initial state with `session.createCheck`, refuse caller-seeded fields with `session.serverOwned`, and fix a field for a session's life by declaring it `.readonly()` in its session `stateSchema`; `listSessions({ state })` and the list route's `state.<field>` filter select sessions by a readonly field. On a flow that binds its sessions this way (a readonly field or a create check), an initial state that fails the `stateSchema` is refused on every path that creates a session; other flows keep it as sent. A dispatcher's `session: { key, state }` and a task dispatcher's `state` create the child session with that state. `ensureSessionRecord` now takes the create request beside the record it builds (FIX-1788).

### Patch Changes

- 283fb2a: Cancelling a request now only ever cancels the request whose owner was checked, and `RequestStore.setFieldsIfStatus`'s fifth argument is now that request's expected incarnation, which custom stores must honor (FIX-1654).
- 5a55080: `incState` now refuses a field that holds something other than a number (a string, boolean, object or array): the call throws and the stored value is left as it was, instead of being silently replaced by the delta. An absent or `null` field still starts from `0`. Custom stores implementing `incField` should throw the same way (FIX-1273).
- 2d2518b: Postgres lease acquire is now exclusive on every executor, so two instances can no longer both take the lease for the same request; lease ids are now UUIDs on every store, and custom `LeaseStore`s can run the shared `createLeaseStoreConformanceTests` from `@flow-state-dev/engine/testing` (FIX-1712).
- 47a02d0: Retry, continue, resume and abort now answer a request that belongs to another user or tenant with the same `404 Request "<id>" not found` as an id nobody has used, and abort only stops the request it checked (FIX-1021).
- e0f10e2: Deleting a request (including through session retention) now also removes its events and runOnce results once its run has finished, and custom `RequestStore`s must persist `finalizedAtMs`/`heartbeatsUntilFinalized`, honor `setFieldsIfStatus`'s new `expectedIncarnation` argument, and call `isStillAuthorized` in live tails (FIX-1647).
- 0935a47: The SQLite and Postgres request stores now write a settling record's `items` in the same transaction as its status, and read a record's row and items in one snapshot, so a reader never sees a final status without its items or one request's row paired with another's items after a request id is reused (FIX-1750, FIX-1619). A custom `RequestStore` must land the `items` a terminal `set` carries in that same write; the runtime no longer persists them separately before settling.
- a4e626b: Session retention no longer deletes a request that started running again after retention judged it evictable. An `interrupted` turn the durability sweep re-drives between retention's read and its delete now keeps its record, items, events and runOnce results. `RequestStore` gains `deleteIfStatus(id, allowedStatuses)`, which deletes a request only while its status is one of `allowedStatuses`, checked in the same atomic step; the memory, filesystem, SQLite and Postgres stores implement it. A custom `RequestStore` must add it (FIX-2109).
- 9f32967: A session stream now opens on a session with many child runs in a fixed number of request reads instead of two per run, so on the filesystem store a hundred runs open in well under a second rather than several. `RequestListOptions.sessionId` now also accepts an array, matched by set membership (an empty array matches nothing), which custom request stores must honor (FIX-1702).
- b7c523b: Add four indexes that serve the session stream's repeated reads, a pair for each, keyed on the session's owner and organization ahead of the update time: `idx_requests_session_owner_updated` on `requests(session_id, user_id, org_id, updated_at)` and `idx_sessions_parent_owner_updated` on `sessions(parent_session_id, user_id, org_id, updated_at)` for a caller with no tenant, and `idx_requests_session_tenant_owner_updated` on `requests(session_id, tenant_id, user_id, org_id, updated_at)` and `idx_sessions_parent_tenant_owner_updated` on `sessions(parent_session_id, tenant_id, user_id, org_id, updated_at)` for a caller bound to a tenant. A read then walks only what changed in the session it follows, never rows another owner or organization keeps under the same id. They are built `CONCURRENTLY` at schema init, so writes are not blocked, and an invalid one left by an interrupted build is dropped and rebuilt on the next init. No data changes (FIX-1609).
- 2c43888: The stale-request sweep no longer marks a request `interrupted` when it finished while the sweep was running, and `RequestStore.setFieldsIfStatus` can now move a record's status together with its result, which custom request stores must support (FIX-1128).
- Updated dependencies [92b2b70]
- Updated dependencies [20aa58f]
- Updated dependencies [5d31955]
- Updated dependencies [bea14a0]
- Updated dependencies [15f7c6b]
- Updated dependencies [24afa6e]
- Updated dependencies [f8df86f]
- Updated dependencies [82eea02]
- Updated dependencies [e2c190e]
- Updated dependencies [0d55d46]
- Updated dependencies [1abab86]
- Updated dependencies [8e67ce5]
- Updated dependencies [920adc3]
- Updated dependencies [283fb2a]
- Updated dependencies [dd353e2]
- Updated dependencies [3221d05]
- Updated dependencies [58ffc93]
- Updated dependencies [f97b0ed]
- Updated dependencies [397cfa7]
- Updated dependencies [9f06d39]
- Updated dependencies [452b702]
- Updated dependencies [53b50f0]
- Updated dependencies [e4fb1f1]
- Updated dependencies [538cd1a]
- Updated dependencies [585b75b]
- Updated dependencies [3b5266a]
- Updated dependencies [2ffc03c]
- Updated dependencies [646f8d2]
- Updated dependencies [16a8dab]
- Updated dependencies [b75c1ed]
- Updated dependencies [25ac53a]
- Updated dependencies [456fe85]
- Updated dependencies [6453d2c]
- Updated dependencies [62133c4]
- Updated dependencies [f282bcb]
- Updated dependencies [651c87e]
- Updated dependencies [9d02ac6]
- Updated dependencies [d5ce1e0]
- Updated dependencies [55c62a6]
- Updated dependencies [8dc242e]
- Updated dependencies [89af7db]
- Updated dependencies [85b2965]
- Updated dependencies [1355483]
- Updated dependencies [7d4158f]
- Updated dependencies [5492a77]
- Updated dependencies [6819520]
- Updated dependencies [099906a]
- Updated dependencies [ad5df6f]
- Updated dependencies [5902deb]
- Updated dependencies [2ce15c7]
- Updated dependencies [4f2e13e]
- Updated dependencies [211679a]
- Updated dependencies [dd80e01]
- Updated dependencies [2ce15c7]
- Updated dependencies [5181ddb]
- Updated dependencies [2969b30]
- Updated dependencies [a74429a]
- Updated dependencies [e71ea1a]
- Updated dependencies [60d1bf4]
- Updated dependencies [49d6397]
- Updated dependencies [a55d07f]
- Updated dependencies [7db4d13]
- Updated dependencies [9e3b823]
- Updated dependencies [df3de3b]
- Updated dependencies [42bfbe6]
- Updated dependencies [fe5df7d]
- Updated dependencies [423a405]
- Updated dependencies [08a9b05]
- Updated dependencies [57323b9]
- Updated dependencies [7da156e]
- Updated dependencies [8a55e23]
- Updated dependencies [01b29f0]
- Updated dependencies [712dc22]
- Updated dependencies [afb512f]
- Updated dependencies [430db1b]
- Updated dependencies [21ffcbb]
- Updated dependencies [f9995b1]
- Updated dependencies [5a55080]
- Updated dependencies [a7f1c41]
- Updated dependencies [3a6c910]
- Updated dependencies [80f6e25]
- Updated dependencies [2d2518b]
- Updated dependencies [c57890d]
- Updated dependencies [3cbab3a]
- Updated dependencies [3cbab3a]
- Updated dependencies [849f6ec]
- Updated dependencies [028af6f]
- Updated dependencies [a965a50]
- Updated dependencies [eb831f8]
- Updated dependencies [41638f3]
- Updated dependencies [311a6d5]
- Updated dependencies [7d4c413]
- Updated dependencies [27b198a]
- Updated dependencies [a64132b]
- Updated dependencies [db7df1c]
- Updated dependencies [0d6278e]
- Updated dependencies [968faa6]
- Updated dependencies [653549d]
- Updated dependencies [0abbcd9]
- Updated dependencies [d9d00a4]
- Updated dependencies [c6b2db9]
- Updated dependencies [839e915]
- Updated dependencies [711ed0e]
- Updated dependencies [72c5b17]
- Updated dependencies [02ee032]
- Updated dependencies [16bb676]
- Updated dependencies [65ddb90]
- Updated dependencies [47a02d0]
- Updated dependencies [e0f10e2]
- Updated dependencies [9083569]
- Updated dependencies [9510a03]
- Updated dependencies [0935a47]
- Updated dependencies [d2f77fc]
- Updated dependencies [0995afe]
- Updated dependencies [adbcf0b]
- Updated dependencies [d9d00a4]
- Updated dependencies [1027b98]
- Updated dependencies [1cfd80c]
- Updated dependencies [229de7a]
- Updated dependencies [4ca0e99]
- Updated dependencies [3b0161c]
- Updated dependencies [d86c7db]
- Updated dependencies [385d01e]
- Updated dependencies [fa7b22e]
- Updated dependencies [a4e626b]
- Updated dependencies [d1a4cab]
- Updated dependencies [83cd9c2]
- Updated dependencies [3311cc2]
- Updated dependencies [7c9e932]
- Updated dependencies [637b6d5]
- Updated dependencies [60c8192]
- Updated dependencies [0503c38]
- Updated dependencies [8195995]
- Updated dependencies [71b0174]
- Updated dependencies [295e96a]
- Updated dependencies [8b8ba8d]
- Updated dependencies [97894aa]
- Updated dependencies [3c2ab06]
- Updated dependencies [334c1e3]
- Updated dependencies [64b3ed7]
- Updated dependencies [92a8b49]
- Updated dependencies [9ed6b29]
- Updated dependencies [9f32967]
- Updated dependencies [b7c523b]
- Updated dependencies [6bf61dc]
- Updated dependencies [b552b50]
- Updated dependencies [a021cd1]
- Updated dependencies [c8c8b38]
- Updated dependencies [1f2dadd]
- Updated dependencies [cd180d7]
- Updated dependencies [6306a75]
- Updated dependencies [68b8957]
- Updated dependencies [e11764a]
- Updated dependencies [2c43888]
- Updated dependencies [872a088]
- Updated dependencies [9cd314d]
- Updated dependencies [9af8ce5]
- Updated dependencies [30aa133]
- Updated dependencies [6e1a819]
- Updated dependencies [0d6278e]
- Updated dependencies [407964a]
- Updated dependencies [5708f16]
- Updated dependencies [50edfd4]
- Updated dependencies [a26e426]
- Updated dependencies [69ba29c]
- Updated dependencies [d97031f]
- Updated dependencies [f741004]
- Updated dependencies [49d2aca]
- Updated dependencies [3c10d9d]
- Updated dependencies [ce8f765]
- Updated dependencies [96ff077]
- Updated dependencies [84cc226]
  - @flow-state-dev/core@0.3.0
  - @flow-state-dev/engine@0.3.0
  - @flow-state-dev/scheduled@0.3.0

## 0.2.0

### Minor Changes

- b48158a: Organization identity is now required on every request (FIX-1442).

  A session, request, dispatched child and scheduled job each carry an
  organization, and the server checks it on reads and execution alongside the
  user. It comes from a configured `resolvePrincipal`, or — when an app
  configures no resolver — from the new reserved `DEFAULT_ORG_ID` exported by
  `@flow-state-dev/core`. A caller-supplied `orgId` is never authoritative.

  **What you need to change**

  - A resolver must return a verified `orgId`. Returning none, a blank one, or
    `DEFAULT_ORG_ID` is refused with 401. A machine transport may return
    `{ orgId }` alone and let `defaultUserId` name its system user.
  - Direct `runAction` calls must pass `orgId` — your verified organization, or
    `DEFAULT_ORG_ID` for single-organization development.
  - `authentication.requireOrg` and a block's `requireOrg` are removed.
    Organization is unconditional, so the declaration had nothing left to say;
    a config that still carries either is rejected at definition time rather
    than ignored.
  - Client and React session APIs no longer take an `orgId` — the server owns
    it. `SessionDetail.orgId` is now required on the way back.
  - `openChannels` no longer takes an `orgId`; the server binds the channel.
  - A queued BullMQ job that carries no organization now fails terminally
    instead of being retried: a worker runs below principal resolution, so no
    later attempt could supply one. Subscribers receive an error terminal rather
    than waiting for a job that never completes.

  **The schedule index stores the organization.** `schedule_index` gains a
  nullable `org_id` column in both the SQLite and PostgreSQL adapters, so the
  organization a schedule fires into survives a round trip through the database.
  The column is added for you on the next schema init — there is no manual DDL
  step. Existing rows read back with no organization and are quarantined rather
  than dispatched, so a schedule written before this upgrade does not fire until
  it is attributed; rewriting it stamps the organization of the execution that
  writes it.

  **Upgrading a store with existing data.** Records written before this carry no
  organization. They are preserved and refused (`409 migration-required`) rather
  than guessed at, and listings and scheduler scans skip them. Attribute them
  offline first — the procedure, including dynamic schedules, index rebuild and
  the reserved-id collision check, is in the persistence guide under "Which
  organization a record belongs to".

### Patch Changes

- Updated dependencies [b597600]
- Updated dependencies [795b550]
- Updated dependencies [6b8bfe4]
- Updated dependencies [3e43c96]
- Updated dependencies [b48158a]
- Updated dependencies [f25f03c]
- Updated dependencies [e4c443e]
- Updated dependencies [bff5e06]
- Updated dependencies [e4b6576]
  - @flow-state-dev/core@0.2.0
  - @flow-state-dev/engine@0.2.0
  - @flow-state-dev/scheduled@0.2.0

## 0.1.2

### Patch Changes

- b56e7d1: Every package can be imported again: 0.1.1 shipped JavaScript whose relative imports were missing the file extensions Node's ESM resolver requires, so importing any 0.1.1 package failed with `ERR_MODULE_NOT_FOUND` (FIX-1431).
- Updated dependencies [b56e7d1]
  - @flow-state-dev/core@0.1.2
  - @flow-state-dev/engine@0.1.2
  - @flow-state-dev/scheduled@0.1.2

## 0.1.1

### Patch Changes

- Updated dependencies [7c52923]
- Updated dependencies [a8e22c4]
  - @flow-state-dev/core@0.1.1
  - @flow-state-dev/engine@0.1.1
  - @flow-state-dev/scheduled@0.1.1

## 0.1.0

### Minor Changes

- b3e6e22: Initial release (FIX-1187).

### Patch Changes

- afcac3d: A flow declares its `cardinality` — `"singleton"` (the default: `myFlow()` is the one instance, addressed by its kind, and `myFlow({ id: "default" })` now throws) or `"collection"` (several configured copies, each registered under its own required `id`) — every address (the action, stream, resume, retry and continue routes, `fsdev run`, dispatchers, BullMQ jobs, MCP, webhook and schedule dispatch) is the exact instance id with no first-registered fallback, every session and request records its owning `flowId` and is refused when reached through another instance (`FlowInstanceBindingMismatchError`; `409 wrong-instance-session` / `wrong-instance-request` / `migration-required` on the routes), and SQLite and Postgres add a nullable indexed `flow_id` column with no backfill (FIX-1321, FIX-1322).
- Updated dependencies [67b4157]
- Updated dependencies [527c5ca]
- Updated dependencies [e2fda9d]
- Updated dependencies [4e562d0]
- Updated dependencies [afcac3d]
- Updated dependencies [3cbc411]
- Updated dependencies [b3e6e22]
- Updated dependencies [ce85e80]
- Updated dependencies [af40427]
- Updated dependencies [d7208f7]
- Updated dependencies [1b94521]
- Updated dependencies [5fa52aa]
- Updated dependencies [2c4b0f5]
- Updated dependencies [4054c64]
- Updated dependencies [fda9b15]
  - @flow-state-dev/core@0.1.0
  - @flow-state-dev/engine@0.1.0
  - @flow-state-dev/scheduled@0.1.0

## Pre-1.0 history

Captured from the project's pre-Changesets development log (root `changelog.md`,
deleted on FIX-653). Entries are listed newest-first.

### 2026-05-16 — Idempotency primitives on handler context (FIX-402)

New `request_runonce(request_id, key, value)` table backs `getRunOnceResult` / `setRunOnceResult` on the Postgres `RequestStore`.

### 2026-05-14 — Delta store verbs (FIX-405)

Postgres ships the optional `patchField`, `incField`, and `pushToArray` verbs natively via `jsonb_set` and `||` wrapped in `UPDATE ... WHERE version = ?` so the row-level CAS contract from FIX-400 still holds for delta paths. A 100-op `patchField` benchmark against PGlite passes within 2× the cost of 100 `set` calls.

### 2026-05-11 — Scheduled actions: schedule index (FIX-581)

New `createPostgresScheduleIndex` factory ships a `ScheduleIndex` implementation supporting `upsert`, `remove`, and atomic `claimDue`.

### 2026-05-07 — Live tail on Vercel + Neon

`liveTailPool` now spreads the caller's `poolOptions` so driver-level overrides (Neon's WebSocket `Client`, custom `connectionTimeoutMillis`, etc.) carry over. `max` and `allowExitOnIdle` remain tail-specific. A new conformance run against `createPostgresRequestStore` configured with `liveTailPool: null` locks in the polling path so future regressions get caught by package tests.

### 2026-05-07 — Store-driven live tail (FIX-569)

Postgres `RequestStore` implements `subscribeToEvents` two ways. With `liveTailPool` it uses `LISTEN flow_events` on a dedicated client with a signal-only payload, single global channel, and dirty-bit burst coalescing. Without it falls back to polling (correct for serverless deployments where listener sessions don't survive function recycles). PGlite always polls. `createPostgresStores` accepts `liveTailPool` separately; when omitted it auto-creates a fresh `Pool({ max: LIVE_TAIL_POOL_MAX ?? 10 })`. New liveness timeout (`LIVE_TAIL_LIVENESS_MS`, default 30s).

### 2026-05-02 — Resource content moved out of scope records (FIX-347)

Dedicated `resource_content` table; content no longer rides inline on the scope record.

### 2026-04-28 — Durable sequencer checkpoint schema (FIX-401)

Postgres `CheckpointStore` implementation ships alongside memory, filesystem, and SQLite.

### 2026-04-26 — Org scope rename (FIX-428) [BREAKING]

Postgres scope tables renamed `project` → `org`.
