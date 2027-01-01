# Streaming

Flow State Dev uses SSE (Server-Sent Events) for real-time streaming. The streaming model is built on **items** (persisted artifacts) and **content** (chunks within items).

For the complete item type registry, classification rules, and rendering contracts, see [Items](./items.md).

## Stream Architecture

```
Server (execution)                    Client (SSE)
  │                                     │
  ├─ block executes                     │
  ├─ emits items via ResponseEmitter    │
  │   ├─ item.added ───────────────────►│ (add item to local state)
  │   ├─ content.added ───────────────►│ (add content part)
  │   ├─ content.delta ───────────────►│ (append text chunk)
  │   ├─ content.delta ───────────────►│ (append text chunk)
  │   ├─ content.done ────────────────►│ (finalize content)
  │   └─ item.done ───────────────────►│ (finalize item)
  ├─ request.completed ───────────────►│ (terminal status)
  │                                     ├─ refetch state snapshot
```

**Key concepts:**
- POST returns `202 Accepted` immediately — execution is async
- Client establishes SSE connection for the `requestId` to receive live events
- Each request-stream event has a `sequence_number` for ordering and replay
- SSE `id` format: `${requestId}:${sequence_number}`
- [Following a session](#following-a-session) has neither: a notice on the client's push socket, then a short read that resumes by time, with overlap and dedupe

## Item Types

Items are the canonical persisted artifacts. Their type determines audience routing:

| Item Type | Client | LLM | Purpose |
|-----------|--------|-----|---------|
| `message` | Yes | Yes | Conversational content (user/assistant/system) |
| `reasoning` | Yes | Yes | Model reasoning/thinking traces |
| `component` | Yes | No | Structured data rendered by registered component |
| `container` | Yes | No | Visual grouping (sequencer/router frame) |
| `status` | Yes | No | Transient progress updates |
| `state_change` | Yes | No | Scope state mutation record |
| `resource_change` | Yes | No | Resource mutation record |
| `block_trace` | No | Conditional | Execution record (every block) |
| `tool_output` | No | Yes | Tool result from generator tool invocation |
| `router_decision` | No | No | Route selection record (trace only) |
| `state_snapshot` | No | No | Full sequencer state at step boundary (trace only) |
| `error` | Yes | No | Terminal errors |

For `block_trace`: When the item has `toolCall` metadata (legacy tool invocation by a generator), the output enters LLM context as the tool result. Otherwise, it's internal/devtools only. New tool invocations emit `tool_output` items instead.

### Visibility Resolution

`resolveItemVisibility(item)` returns `{ client, history }` as a pure function of `(item.type, item.itemVisibility)`. There are no per-item override flags. Conversational types (`message`, `reasoning`, `tool_output`) inherit visibility from the producing generator's `itemVisibility` (`{ client: true, history: true }`, `{ client: true, history: false }`, `{ client: false, history: false }`). Structural items have fixed per-type visibility — `block_trace`, `router_decision`, and `state_snapshot` are devtool-only.

### Container Ownership (`ownedBy`)

When a sequencer or router declares a `container` config, items emitted during its execution carry `ownedBy: string` — the `blockInstanceId` of the declaring sequencer/router. This creates a flat ownership tag on the wire format (no nested structures), preserving SSE resume semantics.

**Propagation rules:**
- New container boundary: `ownedBy = container sequencer's instanceId`
- Inherited: non-container blocks inside a container scope inherit the parent's `ownedBy`
- Nested containers: inner container's items have `ownedBy = inner.instanceId`; the inner ContainerItem itself has `ownedBy = outer.instanceId`
- Outside any container: `ownedBy` is `undefined`

**Client-side:** `useSession` maintains an ownership index (`Map<ownedBy, Set<itemId>>`) for O(1) lookups. The `useContainerItems` hook resolves owned items and extracts component state for a given ContainerItem. `ItemRenderer` suppresses owned items when the owning container has a registered renderer.

## Content Model

Content streams within items. Four content types:

```ts
type Content =
  | { type: "output_text"; text: string; annotations?: Array<Record<string, unknown>> }
  | { type: "reasoning_text"; text: string }
  | { type: "refusal"; text: string }
  | { type: "file"; mediaType: string; data: string; filename?: string };
```

Text generators stream content via `content.delta` events — the client accumulates deltas to build the full text.

## Item Lifecycle

Every item has a status:

```
in_progress → completed     (success)
in_progress → incomplete    (bounded termination: caps hit)
in_progress → failed        (error)
```

Terminal states are immutable.

### Transience

- `status` items are always transient (stream-only, not persisted)
- `state_change` and `resource_change` are transient in production, persisted in dev mode
- All other items are persisted by default
- Flow-level `persistStateChanges: true` forces persistence for devtools state timeline

### Tool Call Lifecycle

Each generator tool invocation is one `tool_output` item:

1. `item.added` — `status: "in_progress"`, `toolCall` populated, `output: undefined`
2. Tool block executes (may emit child items)
3. `item.updated`, then `item.done` — `status: "completed"` with `output` populated, or `status: "failed"` with `error`

## Stream Events

### Request Stream Events

The request stream carries these event types:

| Event | Purpose |
|-------|---------|
| `request.created` | Request started |
| `request.in_progress` | Execution underway |
| `item.added` | New item in the stream |
| `item.done` | Item finalized |
| `content.added` | Content part added to an item; a second one at the same index replaces that part (readers reset it) |
| `content.delta` | Text chunk appended |
| `content.audio.delta` | Audio chunk appended (streaming TTS, live-only) |
| `content.done` | Content part finalized |
| `resource.changed` | Resource mutation (request scope) |
| `session.metadata.changed` | Session title/description/tags/metadata updated |
| `request.completed` / `.incomplete` / `.failed` | Terminal status |

A request that owes request-end hooks (FIX-2077: the claim gate registers one for a dispatched task's run) holds back its terminal status until the drain after its `requestFinished` fills and those hooks have run. It then emits the status they leave it with: `request.failed` when a hook hands back a failure (`RequestEndVerdict`), never `request.completed` first. Readers that end on the first terminal event need no change. A request that owes none emits its terminal status where it always has, after its record settles and before `onFinished`.

What a `GET .../stream` reader sees of such a request:

- **While the hooks run**, the record already reads `completed`, `incomplete` or `failed`, but its log has no terminal event. Until the run stamps `finalizedAtMs`, which it does after the held event, the route live-tails the request as a running one. It reads nothing else: no active-request entry and no heartbeat, so heartbeats on or off, and a stale sweep reaping the entry, don't change it. The reader ends on the held event, once.
- **A terminal log with no terminal event, which no event that says otherwise can follow**, replays with a terminal event synthesized from the record's status, `request.<status>`, not persisted. That is a `completed`, `incomplete` or `failed` record once finalized, by its run or by the stale sweep, and any `interrupted` or `aborted` record. A run's own path for those two also writes the record before its event, so a reader in that gap gets the synthetic and then the real event at the same sequence number with the same type, which says the same thing. Without a run (the sweep or the stop of a parked request wrote it), nothing else comes, except a same-id continuation of an `interrupted` record (DevTool's Continue, the durability re-drive), which starts its events past that number. This also ends the log of a run that died before writing its terminal event.
- **Known limits.** A run that dies while its hooks run, with heartbeats off, is never stamped by the sweep (its staleness proves nothing), so a reader tails it until the live tail's liveness timeout (30 s by default) ends it with `request.interrupted`. The same happens to a hook that hangs, while the record reads `completed` or `failed`. A hung hook is unbounded on the record already; the stream only makes it visible.

**Sequence numbers of a synthetic terminal event.** The rule: a synthetic terminal event is served only when no event that says otherwise can follow, and takes the log's last sequence number plus one. A client, which dedupes by `stream:requestId:sequence_number`, never drops it as a repeat of an event it saw. A same-id continuation of a log with no terminal event starts its events one further on (`continueRequest`), so none of them takes that number either: sequence numbers then have a gap, which resume tolerates (it reads past a cursor with `>`). One documented exception: the live tail's liveness-timeout `request.interrupted` (`synthesizeRequestInterrupted`) can still be followed by a live writer's real events, so it reuses the last sequence number the reader saw, and a reconnect from it skips none of them. A client that saw that last event currently drops it as a repeat (FIX-2098).

### Event Envelope

Every event includes:

```ts
{
  stream: "request",
  requestId: string,
  sequence_number: number,  // monotonic ordering
  ts: number,
  type: string,
  // ... event-specific fields
}
```

## Items vs Events: Storage Model

The streaming system produces two distinct data sets, stored independently:

### Items (the record)

The **items array** on `RequestRecord` is the canonical output of a request — what it *produced*. The runtime reads items back for session context, action history, and API responses. Transient items (`transient: true`) are stripped before persistence; only durable items are stored. While a request runs, its response emitter's in-memory item view (`getItems()`) keeps every durable item and every in-progress transient one, but only the newest `maxBufferSize` (default 10,000) done transient items, so a long-polling request's transient churn stays bounded. The events log is unaffected.

Items are load-bearing. Without them, sessions cannot reconstruct history.

The physical layout of the items record varies per adapter (Postgres stores them in a dedicated `request_items` table, others inline them in the request JSON). See [`@flow-state-dev/store-postgres` README](../../packages/store-postgres/README.md#items-storage) and [Items — Storage by adapter](./items.md#storage-by-adapter) for the per-adapter map.

### Events (the execution log)

The **events log** is the ordered sequence of every SSE event emitted during execution — `item.added`, `content.delta`, `item.done`, etc. It includes events for transient items (sequencer snapshots, status updates, debug data) that never appear in the items record.

Events are observability data. The app never reads them back for business logic. Two consumers use them:

1. **SSE resume** — replaying missed events after a client disconnect
2. **DevTool replay** — reconstructing the full execution timeline post-hoc

### Storage independence

All `RequestStore` providers persist items and events through separate methods (`persistItems` / `persistEvents`). The filesystem store writes them as separate files (`req_xxx.json` vs `req_xxx.events.json`); SQLite uses separate tables (`requests` vs `request_events`).

Because events are operationally independent from items, they can be:

- Stored on a different backend (append-only log, time-series DB, observability pipeline)
- Pruned earlier than the items they describe (e.g., capped collection, age-based pruning)
- Disabled entirely in production without affecting app behavior

Their lifetime is bounded by the request's, though. `RequestStore.delete(id)` must remove every child stored under that id, events and runOnce results included, before it removes the record. Request ids can be caller-supplied, so session retention frees an id that a later request, possibly another user's, may take. Any events left under it would replay into that request's stream. For the same reason, retention does not evict a request until its run has recorded that it finished (`finalizedAtMs`, written after the `requestFinished` fills) and twice the live-tail liveness timeout has passed since. The run's terminal event and its `requestFinished` fills come after its record turns `completed`, and a live-tail stream following the request would otherwise keep polling a freed id for up to the liveness timeout. It also skips a request still in the active registry. A terminal replay reads the record, checks the caller owns it, then reads the events; if the record under the id is no longer the same incarnation after that read, the route answers as for an unknown request rather than replay events that may be the next owner's. A live tail reads for as long as the request runs, so the route passes `subscribeToEvents` an `isStillAuthorized` fence that compares the record's incarnation with the one it authorized. Every store calls it after each read that returned events and before yielding any of them; when it fails, the stream yields none of that batch and ends as for an unknown request. A custom `RequestStore` must honor it (`pollEvents` and `isBatchStillAuthorized` already do). The fence costs one record read per non-empty batch. The in-memory store also ends a request's live streams when the request is deleted.

This separation means observability-only item types (like `state_snapshot`) should use `transient: true` — they flow through the event stream for live and replay consumption without bloating the persisted item record.

### Durability ordering

Replayable events are persisted **before** they are flushed to the SSE wire. The emitter awaits the store's `flushEvents` after enqueueing each event and only then enqueues the SSE frame to the stream controller. This closes the window where a client could observe `sequence_number = N` while the persisted log still capped at `seq < N` — a silent gap on reconnect. Persistence failures surface via `onPersistError` and re-throw from the emitter, so a producing block fails loud rather than silently losing events.

`ping` and `debug` events are not replayable and skip the durability barrier — they go straight to the wire.

`content.audio.delta` events are non-replayable for the same reasons (FIX-523). The durable representation of synthesized audio is the eventual `OutputAudioContent` snapshot delivered via `content.added` / `content.done`; chunks are the live transport only. Per-chunk persistence would 10–100x the events-log size for sub-second TTS without enabling any client behavior the snapshot doesn't already cover.

`content.delta` events are also non-replayable. The events-log path is bypassed for streaming text, but the running text is checkpointed durably via the items snapshot: each delta mutates the in-flight `MessageItem.content[i].text` (and `ReasoningItem.summary[i].text`) in-place, and the emitter's `onItemUpdate` hook drives a coalesced `persistItems` write at the store's natural cadence. The motivation is throughput: under concurrent worker streams (e.g. a supervisor with `concurrency: 3` and three streaming workers), a per-token disk round-trip on the events log serializes every delta behind every other delta and the request appears to lock up. Live SSE consumers and devtool observers still receive every delta via the wire callback and the in-memory event buffer.

### Streaming-text contract

| Boundary | Replayable on the events log | Mutates `request.items` snapshot |
| -- | -- | -- |
| `item.added` (message/reasoning) | yes | yes |
| `content.added` | yes | yes, when the part already holds text: the new part replaces it (a model step that starts again takes its half answer back this way, FIX-3375) |
| `content.delta` | **no** (FIX-479) | yes — accumulates text in-place |
| `content.audio.delta` | **no** (FIX-523) | no — durable snapshot is the eventual `OutputAudioContent` |
| `content.done` | yes | no |
| `item.done` | yes | yes (final authoritative payload) |

## Resume Semantics

A request stream resumes after a disconnect from a sequence-number cursor. ([Following a session](#following-a-session) resumes by time.)

```
Last-Event-ID: req_123:42
// OR
GET /stream?starting_after=42
```

- If both provided, `starting_after` takes precedence
- Server replays persisted events with `sequence_number > cursor` then continues live
- A resumed stream keeps to the client view. An `item.updated` or content event carries only an item id, so the filter forwards it only for an item it knows is client-visible: one whose `item.added`/`item.done` it sent, or one the request record holds, which the route passes in (with no record, the route reads the whole event log and passes the items it announces, since content can follow an item's `item.done`, as a batch TTS snapshot does). It drops the rest (fail closed); the item's `item.done` carries the whole row, so a client that misses them still converges
- A terminal request whose run is still writing its held terminal event is followed live, and one whose log has no terminal event and can get none ends with a synthesized one (see the terminal-status note under the event table)
- `ping` events and diagnostics are NOT replayed
- `content.delta` events are NOT replayed (FIX-479). The current item snapshot in `request.items` carries the running text up to the most recent coalesced flush; reconnecting clients pick up live deltas from the new connection forward, and the eventual `item.done` payload supersedes with the authoritative final text. Page-load bootstrap (`/items` synthesis path) shows the latest accumulated text rather than empty content for in-flight messages
- `content.audio.delta` events are NOT replayed (FIX-523). The durable `OutputAudioContent` snapshot is delivered via `content.added` / `content.done` and survives reconnects; in-flight audio chunks are lost. Clients hear a gap from disconnect to the next live delta. This matches every comparable system (OpenAI Realtime, ElevenLabs WS, Cartesia, LiveKit) — nobody does mid-stream audio resume

**A reader that falls behind is cut off, then resumes** (FIX-2675). A request stream holds at most `DEFAULT_MAX_BUFFERED_SSE_BYTES` (4 MiB, `createSSEStream`) that its reader has not taken. A write past that ends the stream instead: what was already written is delivered whole, then the stream closes with no terminal event, and the reader resumes from its last `id` as after any disconnect. Applies to the inline POST stream and the GET live tail. A live stream nobody will read is not filled at all: a route answering `202` closes it, and so do continuations nobody streams (the durability sweeper, a wait's resume, a parked stop; `continueWithoutReader`).

## Following a Session

A screen that follows a whole session (every finished item any request in it keeps, including requests this client did not send, and the session's unfinished runs) holds no connection of its own. It rides the client's one push socket: a notice on the session's topic says *that* the session changed, and one short read, `GET /sessions/:sessionId/changes`, says *what*. The socket carries notices only, never rows (FIX-2367 D2); the guarantees below live in the read. `client.sessions.changes` makes the read, and `followSession` (`@flow-state-dev/client/internal`) is the one follow every live view of a session goes through: `sessionFeed` (and `useSessionFeed`), and `useSession(id, { live: true })`. Feeds of one session on one client object share one follow, whatever their filters; each feed reads its own history (FIX-3078). Everything above about sequence numbers is the request stream's contract; this read's differs.

| Answer field | Carries |
|-------|---------|
| `items` | The finished items kept since the floor, filtered as the session snapshot filters its items (`item_types` too: item types, or `data:<dataType>` for the `data` items of one `dataType`) |
| `runs` | Every unfinished run under the session, newest first: the whole set, unless `cursor` is present |
| `cursor` | Present when the open runs are more than a page (`SESSION_RUNS_PAGE`, 50): read on with it at once, a page per request, until an answer comes without one |
| `restarted` | The cursor could not be followed (expired, unreadable, from another session under the id, or its run gone): this is page 1 again |
| `at` | The server time the read began: the next read's `since` |
| `sessionCreatedAt` | The session read: the next read's `session_created_at` |

There is no `sequence_number`: a session has many writers, often on other servers, and no single log to number. Resume is by time, with overlap and dedupe:

- **The floor is `at`**, a server time. Each read hands back the last answer's `at` as `?since=`. Without `since`, the read reaches back about a minute.
- **From a snapshot.** The session snapshot (`GET /sessions/:sessionId/state`) carries `at` too: the server time its read began, so everything kept before it is in the snapshot. A follow that starts after a snapshot hands that `at` back as `since`, and nothing kept after the snapshot's read is missed however long the snapshot took to arrive. That holds only if the snapshot is whole: it is read in pages by offset, and a request removed, or a keyed item emitted again, between two pages shifts the later ones. So `useSession` starts each later page on the last item it already read, and starts the read over when that item is not there; after five tries it fails rather than show part of the history as all of it.
- **No gap between history and live.** The follow's first read is the socket's connect read: it runs once the socket has acknowledged the session's topic, so a change kept between the history read and the subscription is read, and one kept after it is a notice. Where push is unavailable or lost, the first read runs at once.
- **Overlap.** Each read reaches back a margin (5 s) before the floor, to cover other servers' clocks and write latency. A copy can come again across reads. A keyed item emitted again is a later copy, with a later `ts` and `itemIndex`.
- **Dedupe by `(requestId, item.id)`**, never `item.id` alone: a keyed item's id comes from its key, so two requests can keep the same id.
- **One order.** Items are shown by `ts`, then `itemIndex`, then `requestId`, then `id` (`compareItemOrder` in contracts). The snapshot sorts with it and so does a client merging read items, so a live view and a reload agree even when two requests' items share a time and an index. The read answers in no particular order across requests.
- **A finished copy stands.** A view that joins its own request stream, the changes read, and snapshots can get one item from each, in any order. Once it holds a finished copy, it never replaces it with an unfinished one, from any source, nor with a finished copy stamped earlier (`ts`, then `itemIndex`). It takes no text delta for it, and no content part at an index the finished copy already has. A part appended after the item finished, such as synthesized audio, still lands.
- **A snapshot settles by order, not by time.** The view keeps each live copy it takes, from either source, until a snapshot it requested after that copy arrived. A snapshot requested earlier neither drops nor rewinds the copy, however long it takes to land. Of two snapshots, the one requested later wins. A session switch retires every read in flight.
- **The message being sent.** While a request is sent, the view shows the user's message itself. The server's user message for that request replaces it, from whichever source brings it first. An answer being written comes from the send's own request stream (`followResponse`); the read takes only finished items.
- **The open runs ride the read.** A run can end with no change to its child's record, so no floor finds it. The follow hands back the ids of the runs the last whole answer named (`?open_runs=`, a JSON array, since an id may hold any character), and the read checks those by key, plus the runs whose update time moved since the floor. An id that is not a run of this session under its owner is dropped before its status is read; more than a page of ids, or no `since`, and the read walks instead. No request reads more than a page of runs: a walk pages by creation time, and a cursor is a position, never a grant. The follow reports `runs` only as a whole set: until a walk completes it keeps the last whole set, or `null`.
- **Pace.** A follow reads no faster than once a second, after 100 ms of quiet, through `client.live`'s one coalescer. Where push can miss a change (no push on this host, a socket that is down, a bus that does not cross processes) it reads on the live read's timer, every 3 s.
- **States.** `connecting` until the first read lands. `live` while reads land and push covers the session, or is unavailable on this host (Next, Vercel). `reconnecting` while push has stopped covering a session it covered and timer reads still land: what it shows is at most a few seconds behind. `lapsed` once a read fails, with the read's backoff. `stopped` on 401, 403, 404 or 409, or when closed. The input is the coverage callback on `client.subscribe` and `client.live` (`onCoverage`: `covered`, `lost`, `unavailable`).
- **One session, the one checked.** The read answers for the session its caller was checked against, and no other. It shows only requests made in it under its owner, organization and flow, as the snapshot does, and only its owner's runs. After the reads, before answering, the server reads the session again: deleted, or its id now holding another session (`isSameSession`), it answers 404. A follow names the session it read (`?session_created_at=`), and every read is refused with a 404 once the id holds another. A request's items read by its id count only while the id holds the request the list found (`isSameRequest`). Refuses as the snapshot does: 404 for an unknown session, 409 for an unattributed one.

Each read costs what is running now and what moved since the floor, not the session's history; the store-side indexes live with each adapter (`sessionChangesReads`). Nothing is held open, so a page that follows any number of sessions holds the socket and nothing else per session; request streams stay one per running request.

## Store-driven event subscriptions

Live tail is owned by `RequestStore.subscribeToEvents(requestId, options)`. The route handler does catch-up + live in a single iterator; the legacy in-process active-streams registry is gone (FIX-569).

What the store interface owns:

- **Catch-up**: events with `sequence_number > options.fromSequence`.
- **Live**: events as they are persisted, in order.
- **Termination**: `signal.abort()`, terminal request status, or a liveness timeout that yields a synthetic `request.interrupted` event (default 30s, override via `LIVE_TAIL_LIVENESS_MS`).

Per-backend strategies:

- **Memory**: in-process bus; `persistEvents` fans out to subscriber callbacks. Same emitter source as `addEventObserver`.
- **SQLite / filesystem / Postgres-without-`liveTailPool`**: poll `getEvents(requestId, lastSeen)` on a fixed interval (default 100ms; Postgres polling fallback is 250ms).
- **Postgres with `liveTailPool`**: `LISTEN flow_events` on a dedicated `pg.Client` checked out from the dedicated pool. Notifications carry a signal-only payload `${requestId}:${seq}`; the subscriber drains via `getEvents(id, lastSeen)` once per dirty cycle (Notifier Pattern). `pg_notify` runs inside the same transaction as the row insert so subscribers never see signals for events that didn't commit.

Hidden invariants preserved:

- **First-event persistence** replaces synchronous active-streams registration. The route handler attaches `subscribeToEvents` once a request record or first event exists in the store.
- **`content.delta` cross-process gap**: deltas are not persisted. Memory subscribers receive them when the bus carries them; cross-process subscribers (SQLite/Postgres/filesystem) snap to the next persisted `item.added` / `item.done` / item-update snapshot. Documented limitation, not a bug.
- **`addEventObserver` carve-out**: TTS subscribes via `response.addEventObserver`; untouched by FIX-569. Two independent consumers of the emitter push chain.
- **Single-SSE-writer**: TTS observers read; only the SSE wire writes. The conformance test asserts each event reaches both consumers exactly once.

## Attach Contract

The attach handshake has one shape regardless of where execution runs:

- **In-process** — the POST returns an inline SSE response (`200`) and streams directly.
- **External dispatch** — the POST returns `202 Accepted` with `{ requestId }`; the client opens `GET /requests/:id/stream`, which tails via `subscribeToEvents`.

**Enqueue-time discoverability.** For external dispatch, the worker runs in a separate process and would otherwise only register the request when it starts `runAction` — so a GET arriving first would find no record and 404. The transport host closes this gap: before dispatching to an external runner, `createInboundTransportHost.dispatch` writes the `activeRequests` entry and an `in_progress` request record at enqueue time. This extends *first-event persistence* — discoverability no longer waits for the worker, only for the enqueue. The GET then resolves the record and waits at sequence 0 for the first event. A shared `createInitialRequestRecord` builder constructs this stub the same way the worker would, so the worker adopts it and skips its own write.

Resume rides the same path: `resume-routes` re-dispatches a suspended request through `host.dispatch` with a fresh request id, so the resumed request is pre-registered too. A genuinely unknown request id still returns 404.

The tradeoff of enqueue-time registration is that the `activeRequests` heartbeat clock starts at enqueue, not at worker-start. The stale-request sweeper reaps the entry and marks the record interrupted when the worker never starts — and also if a backed-up queue delays worker-start past the staleness threshold (default 30s). The worker resets the heartbeat when it claims the job.

## Emission Rules by Block Kind

All blocks can emit explicitly via `ctx` methods. Additionally:

- **Generator**: Auto-emits `reasoning`, `message` (streaming), `tool_output` per tool invocation, final `block_trace`
- **Handler**: Auto-emits `block_trace` (internal only). Silent to client/LLM by default.
- **Sequencer**: Emits child block items. Optional `container` config for visual grouping.
- **Router**: Emits `router_decision` (trace) when a route is selected, then items from selected path. Optional `container` config.

State/resource mutations auto-emit `state_change` and `resource_change` items.

## Client Responsibilities

1. Maintain last seen sequence cursor
2. Deduplicate by stream identity + sequence number
3. Materialize item lifecycle state from events
4. On `request.completed`, refetch state snapshot (required correctness path)
5. Treat `state_change`/`resource_change` as invalidation signals for mid-request reactivity

[Following a session](#following-a-session), the floor is the last answer's `at` and dedupe is by `(requestId, item.id)`.

## Item Provenance

Every item carries provenance metadata for traceability:

```ts
type ItemProvenance = {
  blockName: string;
  blockInstanceId: string;
  parentBlockInstanceId?: string;
  phase: "main" | "sideChain";
  stepIndex?: number;
  attempt?: number;
};
```

This enables UI grouping, debugging, and devtools timeline views.

## Canonical Authority

This document is authoritative for the streaming model and event contracts. For full type definitions, refer to the published types in `@flow-state-dev/core` and `@flow-state-dev/engine`.


### Generator usage metadata on `block_trace`

A generator's `block_trace` item records what its model call spent (`modelUsage`) and which model answered (`model`). Both are recorded, when the model reports them, wherever the block ran (an action's root, a sequencer step, a router branch, another generator's tool), and on a `failed` row too when the model answered before the block failed. An evaluator's row carries the same two fields. `modelUsage` has `model`, `promptTokens`, `completionTokens`, `totalTokens`, optional `providerMetadata`, and Anthropic cache convenience fields (`cacheReadTokens`, `cacheCreationTokens`). This metadata represents only that generator call. It is a record of the call, not the request's count: `ctx.request.tokenUsage` reads the request's spend ledger (see `blocks.md`), which also counts steps a generator finished before it suspended or failed, and what earlier runs of a resumed request spent. With trace observability off, a lean trace still carries these counts, without `providerMetadata`. A completed block that settled a harness run also lists it under `harnessSpend` (harness, input and output tokens, cost, billing), lean traces included, so a continuation after a crash can still hand that run's spend on.

