# FIX-3306 · A long board loads only its open tasks

**Spec** · [Decisions](DECISIONS.md)

## Three people, before and after

| Someone who… | Today | After |
|---|---|---|
| **talks to a teammate in one session for weeks** | Every request on that session loads every task ever filed on its board, finished ones included, and dispatch sorts the whole list | Each request loads the board's open tasks. Finished ones stay stored and are never read unless asked for |
| **shows a board's history in an app** | Gets every task in one read | Reads finished tasks a page at a time, newest first |
| **opens one finished task by id** | One read, as today | One read, as today |

**Deferrable.** This is performance, not verb misuse: it moves none of the epic's goal, and the owner
may defer it without touching the rest of the set. It stays in the set because Teammates' long
session is the board that grows.

## The goal, and how we'll know it's met

**Opening a board costs what its open work costs, however many finished tasks it holds.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's ER-8 and BP-033: no read loads a whole board to find what is open |
| **Smaller, and rejected** | "Cap a board's size." It drops a person's history to bound a read that shouldn't load it |
| **Bigger, and not this issue's** | Archiving or deleting old tasks ([D1](DECISIONS.md#d1)). A board's storage grows; this bounds its reads |
| **Not done if** | A whole-board read (`listAll`) remains on a request's path · a finished row is read to dispatch · a page read is unbounded |

```mermaid
flowchart LR
  S["a board · 10,000 finished tasks · 20 open"] --> R["one request on its session · fsdev run"]
  R --> C["rows the store returned"]
  C -->|"at most the open rows plus one page"| P["PASS"]
  K["control · today's main"] -.-> R
  C -.->|"under the control"| F["must FAIL · 10,020 rows read"]
```

The check counts the rows the store returns to a request, not the time it took.

| How we verify | |
|---|---|
| **Goal check** | `goals/task-board/a-long-board-loads-its-open-tasks/` · `n/a` model · the implementer runs it at completion · the verdict lands in the implementation PR |
| **Signal** | A dispatch request reads no more rows than the board's open tasks; a history read returns one page and a cursor; a finished task by id is one read. On the SQLite and Postgres stores and the in-memory one |
| **Input** | 10,000 finished and 20 open rows, seeded. 100 finished and 2,000 open must pass too |
| **Anti-game** | Count rows the store returns, never wall time, which a fast disk hides |
| **Control that must fail** | Today's `main`: the request reads all 10,020 rows, so *no more rows than the open tasks* FAILS |

## What changes

![Three rows. A request loading every task becomes loading the open ones through an index on open status. Reading every task for history becomes reading finished tasks a page at a time. Dispatch sorting the whole list becomes sorting the open list](figures/what-changes.svg)

Each row is a whole-board read that goes, and the bounded read that replaces it.

```diff
- const rows = listAll()                       // every task on the board
+ const rows = openRows()                      // queued, running, waiting
+ listTasks({ status: "done", limit: 50, cursor })
```

**Docs:** the task-board reference's read section changes at release.

## What stays as it is

- **A task's key and id**, and a read by id. The open set is an index, not a move ([D2](DECISIONS.md#d2)).
- **FIX-3302's `parent` index**, which `under` reads.
- **Storage.** Finished tasks stay stored; nothing deletes them.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `listAll()` in `tasks/collection/resource-backed.ts` | **Replaces** each call on a request's path with the open read or a by-id read |
| FIX-2532's field indexes | **Extends** with one on open status |
| FIX-2944's index-backed prefix reads | **Builds on** |
| `listTasks`' filters | **Extends** with a page and a cursor |
| FIX-3301's statuses | **Builds on**: open is `queued`, `running`, `waiting` |
| Anything else that bounds a board | **None.** Searched `limit`, `cursor`, `page`, `archive` in `orchestration/src` |

| Adds | Existing piece considered | How composed |
|---|---|---|
| An index on open status | FIX-2532's field indexes | **Extends** them |
| A page read of finished tasks | `listTasks` | **Extends** its filters |

| The debt | |
|---|---|
| **Removes** | Whole-board reads on a request's path |
| **Adds** | One index write per status change |
| **Leaves** | A board's storage grows with its history; no archive ([D1](DECISIONS.md#d1)) |

**Net: flat.** One index is added; whole-board reads go.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a read costs the open work. If
wrong: a long session that still slows as its board grows.

**[The debt](#whats-already-here-and-the-debt), net flat.** If wrong: an index nobody reads.

1. **[D1](DECISIONS.md#d1) · No archive: bounded reads are the fix.** If wrong: storage grows with no
   end, and someone has to add retention later.
2. **[D2](DECISIONS.md#d2) · The open set is an index, not a second collection.** If wrong: an index
   write on every status change, for reads a move would also bound.

**Open: none.** D1 is the one to weigh: it drops the issue's archive.

Improvement · `orchestration`, stores · medium · deferrable · epic [FIX-3298](../../epics/FIX-3298/SPEC.md)
