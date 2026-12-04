---
"@flow-state-dev/contracts": minor
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/client": minor
"@flow-state-dev/react": minor
"@flow-state-dev/shift-manager": patch
---

Following a session no longer holds a connection per session (FIX-3078). A notice on the client's one push socket wakes a short read of what changed, so a page that follows any number of sessions holds the socket and nothing else. Before, each followed session held its own stream, and a browser's six connections per host ran out at six sessions: later feeds and every other read on the page waited.

- **Breaking: the session stream is gone.** `GET /api/flows/sessions/:sessionId/stream` and `client.sessions.stream` are removed, with the `SessionStreamEvent` types (`SessionItemEvent`, `SessionRunsChangedEvent`, `SessionPingEvent`, `SessionEventBase`) from `contracts` and `core`, and `SessionStreamOptions`, `SessionSSECallbacks` and `SessionStreamHandle` from `client`. The engine's `createSessionStreamConformanceTests` and `sessionStreamReads` (`@flow-state-dev/engine/testing`) are now `createSessionChangesConformanceTests` and `sessionChangesReads`.
- **New: the changes read.** `GET /api/flows/sessions/:sessionId/changes`, called as `client.sessions.changes(sessionId, { since, sessionCreatedAt, itemTypes, openRuns, cursor, signal })`, answers `SessionChanges`: the finished items kept since `since`, the session's unfinished runs, the server time to hand back as the next `since`, and a `cursor` when the open runs are more than a page (`SESSION_RUNS_PAGE`, 50). It resumes by time, with a few seconds of overlap, so a caller dedupes by request id and item id. `sessionFeed`, `useSessionFeed` and `useSession(id, { live: true })` make these reads for you.
- **New: push coverage.** `client.subscribe` and `client.live` take `onCoverage`, called with a `PushCoverage`: `covered`, `lost` (push covered the topics and stopped), or `unavailable` (this host has no push, as on Next and Vercel).
- **Feeds of one session share one follow.** On one client object, every `sessionFeed` and `useSessionFeed` of a session shares one follow, whatever its `itemTypes`; each still reads its own history. Both now have `retry()`, for a feed that gave up (`stopped`, or `lapsed` for long): it starts the follow over, and the history of every feed that shares it.
- **`reconnecting` means more.** A feed says `reconnecting` while push has stopped covering its session and its timer reads still land, so what it shows is at most a few seconds behind. Before, it said `reconnecting` only while its stream reconnected. On a host without push, a feed is `live` once its first read lands.
- Shift Manager follows its sessions the same way: one connection per tab, however many sessions are open.

Docs: packages/contracts/README.md (`SessionChanges`, `SESSION_RUNS_PAGE`, as `core` re-exports them). apps/docs/docs pages that describe the session stream or `client.sessions.stream` (what the browser sees on the wire, the client reference's sessions section, live updates) become the changes read and the push socket. packages/client/README.md (`sessions.stream` → `sessions.changes`, `onCoverage`, `retry()`) and packages/react/README.md (`useSessionFeed` sharing and `retry`).
