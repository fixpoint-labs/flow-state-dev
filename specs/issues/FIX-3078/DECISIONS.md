# FIX-3078 · Decisions

[Spec](SPEC.md) · **Decisions**

What was considered, what was chosen, why, and what each choice locks in. Two decisions and one
open fork are the sign-off surface. Everything else here is context for them.

## The tree

```mermaid
flowchart TD
  I["FIX-3078"] --> D1["D1 · a notice on the socket, then a short read<br/>the session stream goes"]
  D1 -.->|"rejected · a redesign that reopens FIX-2367 D2"| X1["items on the socket"]
  D1 -.->|"rejected · a second live channel"| X2["one stream per tab"]
  I --> D2["D2 · one live follow per client and session<br/>history per filter · retry is public"]
  D2 -.->|"rejected · a stream per pane"| X3["a feed per call"]
  D2 -.->|"rejected · a filtered card shows nothing"| X4["one unfiltered feed"]
  I --> O["Open · which half ships now"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Session feeds ride the client's one socket as a notice, then a short read; the socket stays notice-only and the session stream goes

| | |
|---|---|
| **Instead of** | Carrying the items themselves on the socket, with order and replay · one server-sent stream per tab carrying every session |
| **Because** | The socket can't carry ordered, resumable items as it is: it sends notices with no rows and no sequence (`contracts/types/push-delivery.ts:14-16, 91-117`; "a notice says when, never what", `client/src/client.ts:593`). Teaching it to would reopen two signed-off calls ([FIX-2367 D2](../../epics/FIX-2367/DECISIONS.md#d2), [FIX-2428 D2](../FIX-2428/DECISIONS.md#d2): access is checked per read, not per notice). It doesn't need to. The bus already publishes `items`, `request` and `run` on the session's topic (`engine/src/bus/publish-writes.ts:446-476`), the socket forwards every kind (`engine/src/push/socket-session.ts:136-150`), and those are the kinds the session stream wakes on (`session-stream-routes.ts:408`). The feed's guarantees live in the read: order is sorted on the client (`session-feed.ts:148-151`); resume is a time floor with overlap and dedupe, not a sequence (`docs/architecture/streaming.md` → *Session stream*); and history hands to live with no gap because the socket acknowledges a topic before its first read (`push-hub.ts:244-268`), the same order the stream keeps (`session-stream-routes.ts:325`). A stream per tab is a second live channel beside the socket, which [FIX-2367 D4](../../epics/FIX-2367/DECISIONS.md#d4) rejected and the retired user stream already was |
| **Locks in** | `GET /sessions/:id/stream` and `client.sessions.stream` are deleted, with no alias (FIX-2965's rule). Anyone following a session by hand outside our client must move. On hosts without push (Next, Vercel), feeds read every 3 s, as views do ([FIX-2367 D3](../../epics/FIX-2367/DECISIONS.md#d3)), instead of a held stream about a second behind. Request streams stay SSE |

![D1: how a session feed reaches the page. Chosen: a notice, then a short read, beside items on the socket and one stream per tab. Decides it: what the socket must learn. Price: reads every 3 s on hosts without push. Locks in the route's deletion; flips if someone needs a session over plain HTTP](figures/d1-transport.svg)

It comes down to what the socket must learn: nothing, against a redesign or a second channel.

**What would change my mind:** someone who must follow a session over plain HTTP without our
client, or a need for sub-second session updates on Vercel. Then the route stays beside the
socket, and the debt goes up.

<a name="d2"></a>
## D2 · One live follow per client and session, shared by every pane; each item-type filter reads its own history; `retry()` is public

| | |
|---|---|
| **Instead of** | A feed per call, today's rule ([FIX-2374 E3](../FIX-2374/DECISIONS.md#decided-not-asked)) · one unfiltered feed that each pane filters itself |
| **Because** | Panes on one session differ only by filter, so they share the wake and the live items. History is per filter: a card that wants review stops reads the newest 200 *stops*, and the newest 200 items of a long session may hold none. Counted by pane, the last one closes it. Shift Manager's registry (`shift-manager/src/lib/session-feeds.tsx`) is then the hook's own behaviour, and the feed's doc, which already says views share it (`session-feed.ts:100-103`), becomes true. Once shared, one pane's close reopens nothing, so a Retry needs its own method |
| **Locks in** | `retry()` on `SessionFeed` and on `useSessionFeed`'s result. Panes on one session see the same runs and connection state. A caller that passes its own `client` shares only with callers that pass the same client object |

![D2: what two panes on one session share. Chosen: one follow with history per filter, beside a feed per call and one unfiltered feed. Decides it: a review-stop card in a long session. Price: a public retry. Flips if panes never filter differently](figures/d2-sharing.svg)

It comes down to a filtered card in a long session: an unfiltered shared feed shows it nothing.

<a name="open"></a>
## Open · Which half ships now: the sharing half alone, with the transport half joining FIX-2965, or all of it?

![Open fork: what ships now. Recommended: sharing now, the socket move inside FIX-2965, beside all of it now and all of it inside the epic. Decides it: whether it reworks a delivery path outside FIX-2965. Price: twelve sessions still hold twelve streams until the epic lands](figures/open-slice.svg)

**Plain terms.** The fix has two halves. Sharing makes two panes on one session use one stream;
it touches the hook and Shift Manager. The transport half moves every session feed onto the
page's existing push connection and deletes the per-session stream; that is what lifts the
six-stream ceiling. FIX-2965 is the epic that settles every notification and delivery path
once, and you want it done as one piece. The transport half is squarely one of its paths, and
it edits `useSession` beside its child FIX-2969.

**The trade-off.** Doing all of it now gives every app the fix at once, but reworks a delivery
path outside the epic and ahead of its audit (FIX-2972). Sharing now keeps the epic whole, and
apps on HTTP/1.1 hosts keep the ceiling until it lands. Teammates isn't waiting either way: it
is fixing its own page with existing pieces (FIX-3038). Folding all of it into the epic also
holds back the registry cleanup, which touches no delivery path.

**My recommendation:** ship the sharing half (D2) under FIX-3078 now. File the transport half
(D1) as a FIX-2965 child beside FIX-2969, carrying this spec's answer as its input. The halves
meet at one seam, so neither is redone later.

**What would change my mind:** Teammates Alpha (FIX-3025) needs live feeds on six or more
sessions before FIX-2965 starts, or FIX-3038 can't reach two connections without them. Then
all of it now.

**What being wrong costs:** low either way. The direction is the same; only the order moves.
Waiting costs other HTTP/1.1 apps some months under the ceiling. Going early risks one rework
if the epic picks a different shape for client streams.

## Decided, not asked

- **The convergence point is `followSession`.** Every live follow of a session goes through it:
  `sessionFeed`, and `useSession`'s live mode. No second follow is written in React or an app;
  Shift Manager's registry was one.
- **The share lives in the client package**, keyed by client object, not in React, so a caller
  without React shares too.
- **The shared follow reads every item type live; history is per filter.** A new filter never
  restarts the follow.
- **The read is the stream's loop body, moved.** One request answers the finished items since
  the floor, the unfinished runs, and the `at` to hand back. It refuses as the stream did: 404
  when the id holds another session, 409 when unattributed. Runs stay right with no server state
  per connection. Whether it is its own route or a mode of the state read is the implementer's.
- **The five states keep [FIX-2374 D2](../FIX-2374/DECISIONS.md#d2)'s meanings**, read off the
  live read: `live` once a read after the acknowledgement lands, `lapsed` when a read fails,
  `stopped` on 401, 403, 404 or 409.
- **Reads come no faster than the stream's** (once a second, after 100 ms of quiet). If
  `client.live` can't pace that way, it gets an option; never a second coalescer
  (`fsd/one-coalescer`).
- **`useSession` doesn't join the share** (its own store, FIX-2374 D1), but rides the socket
  through `followSession`.
- **A changeset is owed:** `client`, `react` and `engine` change public surface.

## Considered and dropped

| Alternative | Why not |
|---|---|
| HTTP/2 on the dev proxy | Dev only; every HTTP/1.1 deployment keeps the ceiling (the issue) |
| Keep the session stream on hosts without push | Two paths to keep in step, and the Next dev server is HTTP/1.1 |
| A feed per session and filter, nothing shared below | Two streams per session until the transport half lands |
| Cards read review stops from a view | Right for Teammates now (FIX-3038), not a framework rule |

## Settled

- **The socket wakes a session read within a second, and only for a caller allowed to read it**
  — **CONFIRMED**, no new POC: `goals/realtime/websocket-delivery/` re-run on `e3c093ef`,
  2026-12-02, PASS. Replies shown 4, 2 and 2 ms after saved; 0 reads in 10 s idle; a stranger's
  handler never ran; no push, shown 1502 ms. Its controls are recorded failing in its verdict
  log (2026-11-03). The premise held; nothing changed.

## Analysis

2026-12-02 · watermark 2026-12-02 (issue filed) · **Right approach; scope split recommended.**
Run inline by the author; this session had no sub-agent to hand it to.

1. **Reuse** — `reuse-review` on [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt):
   the share map and `retry()` **extend** `sessionFeed`; the read **extends** the stream's own
   loop, moved. None genuinely new. Recorded.
2. **Prior art** — Replicache's "poke" is a data-free hint over a socket, then a pull
   ([docs](https://doc.replicache.dev/byob/poke)): D1's shape. Inngest Realtime carries payloads
   on its socket ([docs](https://www.inngest.com/docs/features/realtime)), but runs it as a
   hosted service with its own token. Confirms D1.
3. **Other shapes** — a stream per tab; a view per card. Both in the tables. Next variant
   (another per-session live thing) composes from the same follow.
4. **New factors** — 15 issues since the watermark on these nouns. FIX-3038 is in flight
   (handoff below); PR #6106 edits `useSession.ts` (conflict only). Nothing moves direction.
5. **Necessity** — earns its place: an app registry is a call-site workaround (tenet 5).
   Leaner version: the sharing half. Raised as the open fork.
6. **Ergonomics** — no new concept; `retry()` is the one name to learn. One surprise goes:
   two panes on one session no longer cost two streams.
7. **Concerns** — read rate during a busy run; recorded under *Decided, not asked*.

## Where this meets FIX-3038

Teammates is fixing its own page now with existing pieces. With both halves, a Teammates page
holds the push socket plus one request stream while a task runs (`labs/teammates/src/app/tasks.ts:69`):
two. A send's streamed reply adds a third while it streams; that is FIX-2969's, not this
issue's. FIX-3078 provides: every session feed at no connection of its own, the hook shared per
session, and `retry()`. Teammates can then move its cards and panes back onto feeds.

## How it got here

- **Draft** — framed as a transport question; answered "don't teach the socket rows, it already
  sends the wake"; the feed's read moves to the client; sharing settled per filter; the two
  halves split for FIX-2965.

**Open: [which half ships now](#open).**
