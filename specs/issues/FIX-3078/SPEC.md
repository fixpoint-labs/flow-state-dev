# FIX-3078 · Session feeds share one connection per client instead of one SSE stream per session

**Spec** · [Decisions](DECISIONS.md)

## Six people, before and after

| Someone who… | Today | After |
|---|---|---|
| **opens a page that follows six or more sessions** (a task board, a waiting list) on an HTTP/1.1 host | Every session holds a stream. The seventh request to the host never leaves the browser, and panes sit on skeletons | Every session stays live over the page's one push socket. Other reads answer at once |
| **shows one session in two panes**, one filtered (a card that wants only review stops) | Two streams for one session. Shift Manager keeps its own feed registry to avoid it | One live follow. Each pane gets its own types, and a filtered pane still finds its newest match in a long session |
| **presses Retry on a feed that gave up** | Shift Manager closes and reopens it through its registry | `retry()` on the feed reopens it for every pane that shows it |
| **reconnects after a drop, or goes live after loading history** | Nothing lost or repeated: a time floor with overlap, and dedupe | The same. The floor rides the read instead of the stream |
| **watches a session on a host without push** (Next, Vercel) | One held stream per session, about a second behind | The feed reads every 3 s, as every view on that host already does. Nothing held open |
| **uses `useSession(id, { live: true })`** | One more held stream | Rides the same socket, with the same items and the same five states |

The issue's open question, answered: **the push socket can't carry ordered, resumable item
streams as it is, and it shouldn't learn to; that would be a redesign.** It carries notices,
never rows ([FIX-2367 D2](../../epics/FIX-2367/DECISIONS.md#d2)). But a feed doesn't need it to.
The socket already sends the exact wake the session stream uses, and the feed's guarantees live
in the read, not in the transport ([D1](DECISIONS.md#d1)).

## The goal, and how we'll know it's met

**A page that follows any number of sessions keeps every one of them live, and still answers
every other request at once.**

| Is it the right goal? | |
|---|---|
| **The real need** | "A page following N sessions holds a constant number of HTTP connections, whatever N is" (FIX-3078). Teammates freezes once six streams are open ([FIX-3038](https://linear.app/fixpoint-labs/issue/FIX-3038)) |
| **Smaller, and rejected** | "Two hooks on one session share one feed." It removes duplicates only: twelve different sessions still hold twelve streams. Teammates grows by one stream per conversation and per waiting card, each a different session, so sharing alone doesn't touch its freeze (FIX-3038). Whether to ship only this first is the [open fork](DECISIONS.md#open); the recommendation is no |
| **Bigger, and not this issue's** | "A page holds at most two connections." Request streams (a running task's tool calls, a send's reply) stay SSE ([FIX-2367 D4](../../epics/FIX-2367/DECISIONS.md#d4)); [FIX-2969](https://linear.app/fixpoint-labs/issue/FIX-2969) owns their hook |
| **Not done if** | The check uses an uncapped fetcher with no six-per-host limit · it passes only with five sessions or fewer · replies show only because the send's own response carried them · a filtered pane misses its newest match |

```mermaid
flowchart LR
  H["real serve host with push · 12 sessions"] --> B["client capped at 6 connections per host"]
  B --> F["12 feeds open · a reply lands in each"]
  F --> R["a view read, sent after all 12 open"]
  R -->|"answers under 1 s · each reply shown under 2 s · 1 held"| P["PASS"]
  C["control · feeds on the session stream"] -.-> F
  R -.->|"under the control"| X["must FAIL · the read never answers"]
```

The check reads what the client's own reads returned and what the host holds open. Under the
control the view read must hang, or the check proves nothing.

| How we verify | |
|---|---|
| **Goal check** | `goals/realtime/session-feeds-one-connection/` · model n/a · run by the implementer at completion · verdict in the implementation PR. A real `serve()` host; the client's fetcher capped at six connections per origin, as a browser's HTTP/1.1 pool is. A real browser run confirms it where the implementer can |
| **Signal** | `a:read-answers`: the view read answers under 1000 ms. `b:replies-live`: each of the 12 replies shows in its feed under 2000 ms after it is saved. `c:held`: at most 1 long-lived connection on the host. `d:shared`: two feeds on one session with different filters make one wake subscription, and the filtered one shows its newest match from a 250-item session whose newest 200 items hold none. `e:handover`: a reply saved between the socket's acknowledgement of a topic and that feed's first read shows exactly once. `f:reconnect`: replies saved while the socket is dropped and while it re-mints show exactly once, and the feed reports `reconnecting`, not `lapsed`, while its timer reads still land. `g:run-ends`: a run that ends with no change to its child session's record leaves `runs` within 2000 ms. `h:no-push-live`: on a `serve()` host with `push: false`, a feed reaches `live` once its first read lands, shows a reply under 3000 ms, and never reports `connecting` after that. `i:no-widening`: no single request reads more than one page of runs, whether it is sent five times the page of run ids, a replayed cursor, or no floor (counted at the store). `j:resync-after-expiry`: in a session with more open runs than a page, a feed that returns after its cursor expired still ends with every open run in `runs`, and never shows a partial set as complete. `k:quiet-paging`: in a session with three pages of open runs and no writes, `runs` is complete within 2000 ms of the first read |
| **Input** | 12 sessions. Any count above six must pass; 40 must pass too |
| **Anti-game** | Don't count feed objects or assert on the hub's internals. Don't use an uncapped fetcher. Don't deliver replies through `followResponse`. Legs e and f time their writes off the socket's own frames (a tap that records them, changing nothing), not off sleeps |
| **Control that must fail** | `GOAL_CONTROL=sse-feeds` (feeds on the session stream, a scratch patch) and today's `main` both FAIL `a:read-answers` and `c:held`; `main` also FAILs `d:shared`. `GOAL_CONTROL=floor-only-runs` (the read ignores the open run ids it is handed) must FAIL `g:run-ends`. `GOAL_CONTROL=read-before-ack` (the first read runs before the acknowledgement) must FAIL `e:handover`. `GOAL_CONTROL=no-push-as-lost` (the callback reports *lost* where push is unavailable) must FAIL `h:no-push-live`. `GOAL_CONTROL=unpaged-open` (a read with no floor reads every run) must FAIL `i:no-widening`. `GOAL_CONTROL=truncate-on-expiry` (an expired cursor answers the page it has as complete) must FAIL `j:resync-after-expiry`. `GOAL_CONTROL=page-on-wake` (a cursor followed only on the next notice or tick) must FAIL `k:quiet-paging` |

## What changes

![Two panels. Today: six held session streams fill the browser's six connections beside the push socket, and a seventh request waits in the browser. After: one socket carries notices for every session, each feed answers with a short read, and the view read goes through](figures/what-changes.svg)

Each line is a connection the browser holds. Today six streams use the whole pool; after, the
socket is the only one held, whatever the session count.

**Shift Manager, once the hook shares:**

```diff
- <SessionFeedsProvider client={client}>{children}</SessionFeedsProvider>
+ {children}

- const feed = useSharedSessionFeed(sessionId);
- const retry = useRetrySessionFeed(sessionId);
+ const feed = useSessionFeed(sessionId, { client });
+ const retry = feed?.retry;
```

**Teammates' card and task pane, unchanged, at a different cost:**

```diff
  const stops = useSessionFeed(runSession, { client, itemTypes: REVIEW_STOPS }); // card
  const feed = useSessionFeed(runSession, { client });                           // task pane
+ // one live follow for runSession; with the transport half, no held connection at all
```

**By hand, against the host (the transport half):**

```diff
- GET /api/flows/sessions/:id/stream?since=…        held open, one per session
+ notices for the session's topic on the client's one socket,
+ then one short read: the items and runs since the floor
```

**Docs:** sharing half: update the client reference's hook rows and the react README's
`useSessionFeed` entry (sharing, filters, `retry`). Transport half: update *Live updates*
(session items ride the same connection), the client reference (`useSession` live,
`sessions.stream` gone), the HTTP API reference (the stream row goes, the read row is added),
*What the browser sees*, and the items reference's session events. No new page. Contributor:
`docs/architecture/streaming.md` → *Session stream* is rewritten in the same PR.

## How a change reaches the pane

```mermaid
flowchart LR
  W["request and session writes"] --> BUS["change bus · items, request, run"]
  BUS --> S["the client's one socket"]
  S -->|"notice, no rows"| L["one live read per session, per client"]
  L -->|"since the floor"| R["one short read · items and runs"]
  R --> F["the shared follow"]
  F --> P["each pane's filter"]
```

The bus already publishes these notices on the session's topic and the socket already forwards
them; only the last three boxes are new.

## What stays as it is

- The socket's contract: notices and control frames only, one socket per client, each topic
  counted. Nothing is added to it.
- Request streams: a send's own reply, `useRequestStream`, `followResponse`.
- The feed's shape: items, history, runs, the five connection states, `loadEarlier`.
- Access: every read is checked as today, and the mint checks each session topic.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **The job: keep a screen current on a session** | Two ways today: `streaming` (the session stream, under `sessionFeed` and `useSession` live) and `push-delivery` (`client.live`, under every view). Closest: `push-delivery`. This change removes one way and adds none. Searched `docs/mechanisms/mechanisms.yaml`, and `stream(`, `subscribe(`, `live(`, `followSession` across `packages/` |
| Session-topic notices (`items`, `request`, `run`) | **Builds on.** Published (`bus/publish-writes.ts:446-476`) and forwarded (`push/socket-session.ts:136-150`) |
| `client.live` | **Builds on.** The follow's wake, coalescing, retry and timer |
| The session stream's read (`readFinishedItems`, `RunTracker`, `stillTheSession`) | **Moves.** It becomes the one read a notice wakes |
| `GET /sessions/:id/stream`, `client.sessions.stream` | **Removes** ([D1](DECISIONS.md#d1)) |
| `followSession` | **Extends.** The one place every live follow passes through |
| Shift Manager's registry ([FIX-2776](../FIX-2776/SPEC.md)) | **Removes**, so that design is superseded ([D2](DECISIONS.md#d2)) |
| [FIX-2367 D2](../../epics/FIX-2367/DECISIONS.md#d2), a push carries a notice, never rows | **Kept.** It is why items don't ride the socket |
| [FIX-2367 D4](../../epics/FIX-2367/DECISIONS.md#d4) *Locks in*: SSE item streams stay as they are | **Amended in part.** The session stream leaves SSE; request streams stay |
| [FIX-2367 D6](../../epics/FIX-2367/DECISIONS.md#d6) and [FIX-2426](../FIX-2426/SPEC.md), the bus wakes the session stream | **Superseded** with the route. The same wake reaches the client's read; the fallback is the socket's timer ([FIX-2428 D3](../FIX-2428/DECISIONS.md#d3)) |
| [FIX-2374 E3](../FIX-2374/DECISIONS.md#decided-not-asked), one feed, one connection, no per-client cache | **Superseded** by [D2](DECISIONS.md#d2) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| A per-client map of live follows, counted by session | `push-delivery` · `createPushHub`'s topic count; Shift Manager's registry | The hub counts topics but holds no items; the registry is one app's. Composed: one `client.live` per session over the hub's counted topic |
| `retry()` on the feed and the hook result | Close and reopen | Once shared, one pane's close no longer reopens anything |
| One read of the items and runs since a floor, handed the open runs the caller holds | `sessions.state` with `refreshSessionWindow`; `sessions.children` | No floor: every notice would re-read the whole window and every child. The stream's loop already computes this read; it moves, it is not copied. Its per-connection memory of open runs (`RunTracker`) moves to the caller, as ids the read re-checks by key; open runs past one page come by cursor, one page per request ([D1](DECISIONS.md#d1)) |
| An optional callback on `client.subscribe` and `client.live` saying whether push covers the topics, has lost them, or is unavailable | `push-delivery` · the hub's own `covered` (`push-hub.ts:175-176`), which drives its timer | Already computed, never reported. Without it no screen can tell "socket down, reads landing" from "live", so the feed's `reconnecting` state can't exist ([D1](DECISIONS.md#d1)) |

| The debt | |
|---|---|
| **Removes** | The session stream route and its held loop; `client.sessions.stream`; the session stream event types the route alone sends, published from `@flow-state-dev/contracts/items` and re-exported by `@flow-state-dev/core/items`; Shift Manager's registry, provider and retry hook, with their goal fakes |
| **Adds** | None. The per-client map is the convergence point, permanent by design |
| **Leaves** | Request streams, one per running request (FIX-2969, FIX-2965). `useSession` keeps its own item store beside the feed ([FIX-2374 D1](../FIX-2374/DECISIONS.md#d1)) |

**Net: down.** A route, a client method, its event types and an app registry go; one read, one
method and one optional callback come.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** any number of sessions, a
constant number of connections. If wrong: we ship sharing nobody feels, or hold the issue open
for request streams it was never meant to move.

**[The debt](#whats-already-here-and-the-debt), net down:** a route, a client method, its event
types and an app registry go; one read, `retry()` and a coverage callback come. If wrong: a
deleted route someone outside the repo was following by hand.

1. **[D1](DECISIONS.md#d1) · Feeds ride the socket as a notice, then a short read; the session
   stream goes; the caller carries its open runs; the live read reports whether push covers it.**
   If wrong: we rebuild the socket to carry rows, reopening two signed-off decisions.
2. **[D2](DECISIONS.md#d2) · One live follow per client and session; each filter reads its own
   history; `retry()` is public.** If wrong: a public method we can't take back.

**Open: [which half ships now](DECISIONS.md#open).** It is the one to weigh. Recommended: both
halves under FIX-3078 now, sharing first, and FIX-2965 records session feeds as settled.

Improvement · `engine` + `client` + `react` + `contracts` + `core` + `shift-manager` · medium · related to epic FIX-2965
