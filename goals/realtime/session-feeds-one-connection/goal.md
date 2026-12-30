# realtime › session feeds share one connection per client

**Issue:** FIX-3078
**Outcome:** A browser tab that follows any number of sessions holds one connection on the host, the push socket, and nothing per session. Its other reads are never starved by feeds, each session's replies still show within two seconds, and the feed's guarantees (no gap from history to live, nothing lost or repeated across a dropped socket, the open runs whole) hold on the short read the socket wakes.
**Input:** Real `serve()` hosts on bound ports over a three-action flow (`say`, `fill`, and `spawn`, a dispatcher whose runs wait until the check releases them) behind a bearer-token sign-in, on FIX-2426's crossing double (`goals/lib/crossing-bus.mts`). Real WebSocket clients and `sessionFeed`. The viewer's fetcher holds six connections per origin, each until its response body ends, as a browser's HTTP/1.1 pool does. Leg h runs on a host with `push: false`. Held-out: 12 sessions, then 40; any reply text and session id must pass.
**Signal:**
- `a:read-answers` — with every feed open, a view read sent after them answers under 1000 ms.
- `b:replies-live` — each session's reply shows in its feed under 2000 ms after it is saved.
- `c:held` — the host holds at most one long-lived connection for the viewer.
- `d:shared` — two feeds on one session with different filters: one write makes one follow read and the host holds nothing for the session; the filtered feed shows its newest match from a 250-item session whose newest 200 items hold none.
- `e:handover` — a reply saved between the socket's acknowledgement of a topic and the feed's first read shows exactly once.
- `f:reconnect` — replies saved while the socket is dropped and while it re-mints show exactly once, and the feed says `reconnecting`, never `lapsed`, while its timer reads land.
- `g:run-ends` — a run stays in `runs` through a read whose floor is past its record's last change, and leaves within 2000 ms of ending.
- `h:no-push-live` — on a host with `push: false`, the feed reaches `live` at its first read, shows a reply under 3000 ms, and never says `connecting` again.
- `i:no-widening` — no single changes request reads more than a page of runs, counted at the store (bound 52: the page, the row a cursor resumes after, and the row that says more remain), whether it is handed five pages of run ids, a replayed cursor, or no floor.
- `j:resync-after-expiry` — with 150 open runs, a feed whose walk's cursor expired still ends with every run, and never shows a partial set.
- `k:quiet-paging` — with 150 open runs and no writes, `runs` is whole within 2000 ms of the first read.

**Anti-game:** Every assertion reads what a feed showed (`getSnapshot()`), what a client's own read returned, or what the host served and holds open (taps on the HTTP server and the session store that change nothing they answer). Real sockets against bound ports. Each graded list is floored with `tell.over`; the lists whose empty state is the claim say so. Leg j shortens the cursor's lifetime to 200 ms through the route module's own limits, and delays the first cursor request past it.
**Model:** n/a
**Run:** `pnpm tsx goals/realtime/session-feeds-one-connection/run.mts`
**Controls:** each runs the file again with a patch applied as the module loads (`goals/lib/module-patch.mts`).
- `GOAL_CONTROL=floor-only-runs` — the read ignores the open run ids it is handed. Must FAIL `g:run-ends`.
- `GOAL_CONTROL=read-before-ack` — the first read runs before the acknowledgement, and the acknowledgement reads nothing. Must FAIL `e:handover`; `f:reconnect` may go red with it. (A read before the acknowledgement alone is only an extra read: the acknowledgement reads again.)
- `GOAL_CONTROL=no-push-as-lost` — coverage says `lost` where push is unavailable. Must FAIL `h:no-push-live`.
- `GOAL_CONTROL=unpaged-open` — a walk reads every run at once. Must FAIL `i:no-widening`.
- `GOAL_CONTROL=truncate-on-expiry` — an expired cursor answers what it has as complete. Must FAIL `j:resync-after-expiry`.
- `GOAL_CONTROL=page-on-wake` — the client reads one page and leaves the cursor for the next notice. Must FAIL `k:quiet-paging`; `j:resync-after-expiry` may go red with it, as it follows the same cursor.
- Feeds on the session stream: the spec's `sse-feeds` scratch patch can't apply, since this change deletes the stream route. Today's `main` (the parent of this change, feeds on the stream) stands in: run this file with `packages/` checked out from `main`. Must FAIL `a:read-answers`, `c:held` and `d:shared`.

## Verdict log
| Date | Commit | Model | Verdict | Notes |
|------|--------|-------|---------|-------|
| 2026-12-03 | fix/FIX-3078-feed-transport (rebased on main 974ea06a) | n/a | PASS | a: view read 3 ms (12), 0 ms (40) · b: replies at most 929 ms (12), 978 ms (40) · c: 1 held, the socket, for 12 and 40 · d: one follow read per write, none held, newest match shown · e: once · f: reconnecting → live, each reply once · g: stayed through a read past its last change, left 113 ms after ending · h: live at first read, reply 2988 ms (bound 3000: the no-push timer is 3 s, so this leg has little headroom) · i: 51, 51, 52, 52 rows (bound 52) · j: whole (150), never partial · k: whole 0 ms after the first read |
| 2026-12-03 | fix/FIX-3078-feed-transport (rebased on main 974ea06a) | n/a | FAIL (expected) | `floor-only-runs`: `g:run-ends` only (a read past the run's last change left 0 runs while it ran) |
| 2026-12-03 | fix/FIX-3078-feed-transport (rebased on main 974ea06a) | n/a | FAIL (expected) | `read-before-ack`: `e:handover` (0 copies) and `f:reconnect` (0 and 0), since nothing reads on an acknowledgement |
| 2026-12-03 | fix/FIX-3078-feed-transport (rebased on main 974ea06a) | n/a | FAIL (expected) | `no-push-as-lost`: `h:no-push-live` only (connecting → reconnecting, never live) |
| 2026-12-03 | fix/FIX-3078-feed-transport (rebased on main 974ea06a) | n/a | FAIL (expected) | `unpaged-open`: `i:no-widening` only (150, 150, 101, 101 rows) |
| 2026-12-03 | fix/FIX-3078-feed-transport (rebased on main 974ea06a) | n/a | FAIL (expected) | `truncate-on-expiry`: `j:resync-after-expiry` only (50 of 150 shown as whole) |
| 2026-12-03 | fix/FIX-3078-feed-transport (rebased on main 974ea06a) | n/a | FAIL (expected) | `page-on-wake`: `k:quiet-paging` (50 of 150 within 4 s), and `j` as a consequence (the feed never followed a cursor) |
| 2026-12-03 | `main` (974ea06a) packages under this run.mts | n/a | FAIL (expected) | `a:read-answers` (6 of 12, 6 of 40 feeds live; the view read never answered), `b:replies-live`, `c:held` (6 held requests, all `/stream`), `d:shared` (0 follow reads, two held for one session); the legs after d can't run on `main` (no socket mint, no changes read) |
