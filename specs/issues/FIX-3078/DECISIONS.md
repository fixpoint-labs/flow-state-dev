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
| **Because** | The socket can't carry ordered, resumable items as it is: it sends notices with no rows and no sequence (`contracts/types/push-delivery.ts:14-16, 91-117`; "a notice says when, never what", `client/src/client.ts:593`). Teaching it to would reopen two signed-off calls ([FIX-2367 D2](../../epics/FIX-2367/DECISIONS.md#d2), [FIX-2428 D2](../FIX-2428/DECISIONS.md#d2): access is checked per read, not per notice). It doesn't need to. The bus already publishes `items`, `request` and `run` on the session's topic (`engine/src/bus/publish-writes.ts:446-476`), the socket forwards every kind (`engine/src/push/socket-session.ts:136-150`), and those are the kinds the session stream wakes on (`session-stream-routes.ts:408`). The feed's guarantees live in the read: order is sorted on the client (`session-feed.ts:148-151`); resume is a time floor with overlap and dedupe, not a sequence (`docs/architecture/streaming.md` → *Session stream*); and history hands to live with no gap because the socket acknowledges a topic before its first read (`push-hub.ts:244-268`), the same order the stream keeps (`session-stream-routes.ts:325`). A stream per tab is a second live channel beside the socket, which [FIX-2367 D4](../../epics/FIX-2367/DECISIONS.md#d4) rejected and the retired user stream already was. Two things the held stream kept in its own memory have to move with it, and both have a home. **The open runs:** `RunTracker.refresh` re-reads the runs it already knows are open by key (`session-stream-routes.ts:647-659`), because a run can end with no change to its child's record, so no floor finds it. The caller now carries those ids; see *Decided, not asked*. **Whether push is live:** the hub already computes it (`push-hub.ts:175-176`) and tells no one, so a screen can't tell "socket down, timer reads landing" from "live" |
| **Locks in** | `GET /sessions/:id/stream`, `client.sessions.stream` and the event types only it sends (`@flow-state-dev/contracts/items`, re-exported by `@flow-state-dev/core/items`) are deleted, with no alias (FIX-2965's rule). Anyone following a session by hand outside our client must move. One optional callback on `client.subscribe`'s and `client.live`'s options reports whether push covers the topics, has lost them, or is unavailable on this host; every live read in every app can use it, so its name is checked against the glossary in the implementation PR. On hosts without push (Next, Vercel), feeds read every 3 s, as views do ([FIX-2367 D3](../../epics/FIX-2367/DECISIONS.md#d3)), instead of a held stream about a second behind. Request streams stay SSE |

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
## Open · Which half ships now: both halves now, or sharing now with the transport half joining FIX-2965?

![Open fork: what ships now. Recommended: both halves now, sharing first, beside sharing now with the socket move in FIX-2965, and all of it inside the epic. Decides it: whether it fixes the Teammates freeze. Price: it changes a delivery path outside FIX-2965, and adds a public callback to the live read](figures/open-slice.svg)

**Plain terms.** The fix has two halves. Sharing makes two panes on one session use one stream;
it touches the hook and Shift Manager. The transport half moves every session feed onto the
page's existing push connection and deletes the per-session stream; that is what lifts the
six-stream ceiling. FIX-2965 is the epic that settles every notification and delivery path
once, and you want it done as one piece. The transport half is one of its paths.

**What we learned since the first draft.** A Teammates page grows by one stream per
conversation it follows (one per teammate) and one per waiting card. Running tasks add none.
Each of those is a different session, so sharing alone does nothing for the freeze: only the
transport half fixes Teammates (FIX-3038's finding). That is the condition the first draft
named for changing the recommendation.

**The trade-off.** Both halves now fixes Teammates and every other HTTP/1.1 app now, but changes
a delivery path outside FIX-2965 and before its audit (FIX-2972). Review also made the transport
half bigger. It now carries the open runs across reads and adds a public callback to the live
read, so a screen can say "reconnecting" honestly. That is about two more days, and one more
public option on the primitive every live screen uses. Sharing now with the transport half in
the epic keeps the epic whole, but leaves Teammates frozen, or patched with app workarounds that
get undone later, until the epic ships.

**My recommendation:** both halves now, under FIX-3078, as two PRs: sharing first, because it is
small and settles the hook. FIX-2965 records session feeds as settled, so its client-streams
child (FIX-2969) covers request streams only. This doesn't bend the epic's rule: it removes a
second way to follow a session, and adds none.

**What would change my mind:** you want every delivery-path change made inside FIX-2965, even
if Teammates Alpha waits or ships with app-side workarounds. Then the recommendation is sharing
now, with the transport half as a FIX-2965 child.

**What being wrong costs:** moderate. If the epic later picks another shape for client streams,
the transport half is redone once: one read and one callback, not the socket. Waiting costs
Teammates Alpha its live feeds, or workarounds that get thrown away.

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
  when the id holds another session, 409 when unattributed. Whether it is its own route or a
  mode of the state read is the implementer's.
- **The caller carries the open runs; no request reads more than one page of runs.** The feed
  hands back the ids of the runs the last answer named as unfinished. The read checks those by
  key, as `refresh` did, plus the runs that moved since the floor. An id that is not a child of
  the checked session is dropped without a read, and a list longer than the page is cut to it.
  The page is a fixed cap the implementer sets; the mint's 100 topics, `PUSH_MINT_MAX_TOPICS`,
  is the precedent. When open runs exceed a page, the answer returns a continuation cursor. The
  client follows it at once, with back-to-back reads of one page each, until the run set is
  complete. It doesn't wait for a notice or a timer tick, so a quiet session fills `runs` too.
  That includes the open: a
  read with no floor returns page 1 and a cursor, never every run at once.
  - **A cursor is a position, not an authorisation.** Replaying one costs at most a page per
    request, which rate limits treat like any read.
  - **A bad cursor restarts paging.** An expired, missing or invalid cursor sends the feed back
    to page 1: an explicit, bounded resync, never a refusal.
  - **`runs` is never partial.** Until paging completes, the feed keeps the last complete set
    (or `null` on first open). A partial set is never shown as complete.

  Caller input can only narrow or re-walk a read already scoped by the session (BP-031). A run
  ending already publishes a `run` notice on the parent's topic (`publish-writes.ts:448, 476`),
  so the wake is there; only the read's selection needed this. **Paging is the implementer's
  mechanism**, not a decision on the sign-off. The direction it holds is: one page per request,
  and never a partial run set. Codex reviews the mechanism again on the implementation PR.
- **The five states keep [FIX-2374 D2](../FIX-2374/DECISIONS.md#d2)'s names and outcomes;
  `reconnecting` is widened.** `connecting` until the first read lands (after the
  acknowledgement where push exists). `live` while reads land and push either covers the topic
  or is unavailable on this host. `reconnecting` when push stops covering a topic it covered,
  while timer reads still land. `lapsed` only when a read fails, with the read's existing
  backoff. `stopped` on 401, 403, 404 or 409. The input is the coverage callback in D1. It
  reports three values: covers, lost, and unavailable (the hub's no-push mode, `push-hub.ts:337-342`).
  So a host without push (Next, Vercel) reaches `live` at its first landed read, and is never
  `reconnecting`. **How `reconnecting` differs from D2:** there it is the brief wait for the
  first retry after a close. Here it can last as long as the socket stays down, while the screen
  stays current on its timer. That widening is deliberate, and the release note says so. The
  alternative, `lapsed` on every socket blip, would show every screen as stale while its reads
  were landing.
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

2026-12-02 · watermark 2026-12-02 (issue filed) · **Right approach.** The first run recommended splitting the scope; the review round reversed that (see *How it got here*).
Run inline by the author; this session had no sub-agent to hand it to.

1. **Reuse** — `reuse-review` on [Builds on / Adds](SPEC.md#whats-already-here-and-the-debt):
   the share map and `retry()` **extend** `sessionFeed`; the read **extends** the stream's own
   loop, moved; the coverage callback **extends** `client.subscribe` with what the hub already
   computes. None genuinely new. Recorded.
2. **Prior art** — Replicache's "poke" is a data-free hint over a socket, then a pull
   ([docs](https://doc.replicache.dev/byob/poke)): D1's shape. Inngest Realtime carries payloads
   on its socket ([docs](https://www.inngest.com/docs/features/realtime)), but runs it as a
   hosted service with its own token. Confirms D1.
3. **Other shapes** — a stream per tab; a view per card. Both in the tables. Next variant
   (another per-session live thing) composes from the same follow.
4. **New factors** — 15 issues since the watermark on these nouns. FIX-3038 is in flight
   (handoff below); PR #6106 edits `useSession.ts` (conflict only). Nothing moves direction.
5. **Necessity** — earns its place: an app registry is a call-site workaround (tenet 5).
   Leaner version: the sharing half, which doesn't fix Teammates. Raised as the open fork.
6. **Ergonomics** — no new concept; `retry()` and the coverage callback are the names to learn. One surprise goes:
   two panes on one session no longer cost two streams.
7. **Concerns** — read rate during a busy run; recorded under *Decided, not asked*.

## Where this meets FIX-3038

FIX-3038's worker measured where a Teammates page's streams come from: one per conversation
feed (one per teammate) and one per waiting card. Running tasks open none. Each is a different
session, so D2 alone saves nothing there. D1 is what fixes it. With D1, a page holds the push
socket plus one request stream while a send is streaming its reply: two at most. That streamed
reply is FIX-2969's, not this issue's. FIX-3078 provides: every session feed at no connection of
its own, the hook shared per session, `retry()`, and a `reconnecting` state Teammates can show
honestly. Teammates can then move its cards and conversations back onto feeds.

## How it got here

- **Draft** — framed as a transport question; answered "don't teach the socket rows, it already
  sends the wake"; the feed's read moves to the client; sharing settled per filter; the two
  halves split for FIX-2965.
- **Review round 2** — D1 now carries the open runs on the caller and adds a coverage callback
  to the live read, because Codex showed a floor-only read drops a run that ends with no
  change to its child's record, and that nothing reports a dropped socket while reads still land.
  The goal check gained handover, reconnect and run-end legs; the release now names `contracts`
  and `core`. A follow-up folded Gitar's finding that a host without push could never leave
  `connecting`: the coverage callback gained an *unavailable* value, `reconnecting` is now stated
  as widened from D2, and the goal check gained `h:no-push-live`. Two follow-ups on the open runs ended in bounded paging: a
  signed overflow marker was tried first, and Codex showed it could be replayed, and could drop
  open runs on expiry. Paging is left to the implementer, held by the two invariants above. The recommendation became both halves now, because FIX-3038 found that sharing
  alone saves Teammates nothing.

**Open: [which half ships now](#open).**
