# FIX-3306 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls. That no read loads a whole board is the epic's (ER-8).

## The tree

```mermaid
flowchart TD
  I["FIX-3306"] --> D1["D1 · no archive · bounded reads"]
  D1 -.->|"rejected"| X1["archive after a set age · a mark or a move for storage alone"]
  I --> D2["D2 · open tasks are an index"]
  D2 -.->|"rejected"| X2["a collection of open tasks · a key that changes on ending"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · No archive: bounded reads are the fix

| | |
|---|---|
| **Instead of** | The issue's archive: finished tasks marked or moved after a set age (the epic's seed asked which) |
| **Because** | Once a request reads open tasks only and history a page at a time, an old finished task costs a request nothing. An archive would then buy storage alone, and add a sweeper, an age setting and a second place a finished task can be. Nobody has measured a board's storage as a problem |
| **Locks in** | A board keeps every task it was given, for as long as the session lives. Retention, if it comes, is a rule for sessions and their resources, not for boards alone |

![D1 trade-off: no archive with bounded reads, chosen, beside archiving after a set age; decided by what an archive would buy once reads are bounded; the price is storage that grows with history](figures/d1-no-archive.svg)

It comes down to what an archive would buy: nothing a request needs, once reads are bounded.

**What would change my mind:** a store's size, measured on a real long session, costs money or
speed. Then retention is filed against sessions, with that number.

<a name="d2"></a>
## D2 · The open set is an index, not a second collection

| | |
|---|---|
| **Instead of** | Two collections, open and finished, with a task moved on its ending |
| **Because** | A move changes a task's key on ending, and every reader by id (`getTask`, a steer, a dependency, the Inbox's answer route, FIX-3302's `parent`) would look in two places. An index on status (FIX-2532) gives the open read with the key fixed |
| **Locks in** | One index write per status change. The index files a task by phase: `open` (`queued`, `running`, `waiting`, FIX-3301's words), `owed` or `finished` ([Decided while building](#decided-while-building)) |

![D2 trade-off: an index on open status, chosen, beside two collections with a move; decided by whether a task's key changes on ending; the price is an index write per status change](figures/d2-index-not-move.svg)

It comes down to the key: a move changes it, and every reader by id pays.

## Decided, not asked

- **Every whole-board read on a request's path** (dispatch, the ending's hooks, cascades, owed
  notices) reads open rows, or a row by id. A finished dependency is read by id.
- **A page** is 50 tasks, newest finished first, with a cursor; `limit` is capped.
- **All three stores** (in-memory, SQLite, Postgres) serve the index; the in-memory one keeps the
  open set beside its map.

## Decided while building

Building showed the spec's shape needs these. None changes the direction; each is recorded here and
in the code.

- **The index is a phase, not open status.** It files a task as `open` (queued, running or waiting),
  `owed` (finished, and still owing its filer a notice, a resume, a cancel's cascade or a lapsed
  wait) or `finished`. A request reads `open` and `owed`: an owed notice and an unpaid cascade live
  on finished rows, and a board that read open rows only would never pay them. Still one index, one
  write per change ([D2](#d2)).
- **Three more indexes on every task ledger:** `causedBy`, so an ending's notice names the tasks it
  cancelled without reading the board; `runSession`, so the rows of one task session (finished
  ones too) are one read; and `followUpOf`, so a task's read shows its chain's latest result. A collection without the ledger's indexes is refused by name at
  construction; `defineTaskCollection` declares them.
- **A durable board's `list()` is the tasks in play plus every row the request read** by id, by page
  or by those indexes. `get(id)` stays synchronous and answers only rows read; `load(ids)`,
  `getCommitted(id)`, `loadCancelledBy(id)`, `loadRanIn(session)` and `loadIdsStartingWith(prefix)`
  read the rest by key. A board in memory still holds every row and has none of these.
- **The store is read once a request**, by the board's first resolution, as a prefetched board was.
  Reading it at every resolution let a long request dispatch a task filed after it began, against
  the rest of its reads (a roster read at its start).
- **History runs in newest-key order**, the cursor is the last key read. Minted ids are
  time-ordered, so newest key is newest filed, not newest finished. A page is 50 by default; a
  `limit` past 200 is refused, never read.
- **Task ledgers are lazy at every scope.** A prefetched ledger loads the whole board before any
  code runs.
- **The stores:** the in-memory store keeps index entries beside its rows (the spec's "open set
  beside its map"), and every store's key lookup takes a page (`limit`, `after`, `order`), which
  `findPage` on a resource collection exposes.
- **Still whole-board, on purpose:** a goal-seek loop's judge and `parallelTasks`' combine read
  every task (`readEveryTask`), since every result is their input. `flowPolicy`'s `fromCompleted`
  and the board-meta counts read only the rows loaded.
- **The task tools' `listTasks`** returns the tasks in play and the newest history page, with a
  `next` cursor; `cursor` reads the page after it.
  With `under`, it answers the whole tree, through the same read as the task-list view, and no
  `next`: a finished task under the root that is older than the page is listed too.
- **A found page's cursor is a key the reader may see.** The owner fence and a skills partition
  read on past keys they refuse, until the page is full or the index runs out.
- **A caller that reports finished work reads it by id.** Kitchen Sink's background-work reply
  keeps the ids its conversation filed and loads the unreported ones, rather than read the ledger's
  history.
- **A key lookup across storage cells reads on past keys another cell owns**, until it fills the
  page or the cell runs out, so a short page still means the end.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A cap on a board's size | Drops a person's history to bound a read that shouldn't load it |
| Cache the whole board per request | Still loads it once per request, the cost this removes |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach, leaner (D1).** Run over the set.

1. **Reuse:** FIX-2532's indexes and FIX-2944's ranges.
2. **Prior art:** a job queue reads its open jobs by an index on state (BullMQ's lists).
3. **Other shapes:** an archive (D1, dropped).
4. **New factors:** none.
5. **Necessity:** deferrable; it moves no part of the epic's goal.
6. **Ergonomics:** `listTasks` gains a page, nothing else.
7. **Concerns:** none open.

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. The archive was cut (D1); the issue was marked
  deferrable after the epic's review.

**Open: none.**
