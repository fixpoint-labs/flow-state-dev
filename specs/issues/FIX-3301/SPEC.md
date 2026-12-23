# FIX-3301 · One waiting status, beside the holds that say why

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **shows tasks in an app** | Reads `held`, `keptOpenBy`, `holds` and the `wait` slot, which disagree, and maps stored words to display words | Reads one stored status in the words apps show (`queued`, `running`, `waiting`, `done`, `failed`, `cancelled`) and the holds for why. No mapping |
| **looks at a task waiting on them** | Sees *waiting* only where the view derived it; a held task reads *held* | Sees *waiting*, and *on you* when a hold is theirs |
| **files a task for a teammate who can't take it, then releases it** | The release can leave it where nothing runs it (FIX-3111) | The release follows the filing rule for its assignee, and is refused by name when no one would run it |
| **leaves a task open with no lease** | It can sit `in_progress` forever, never revisited (FIX-2860) | Every task that isn't moving is `waiting` on a hold that names what releases it, or `queued` for the claim |

## The goal, and how we'll know it's met

**A task that isn't moving says so one way: its status is `waiting` and its holds say on what, and a
task that is about to run is `queued`; no row sits open with nothing to move it.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's ER-3 and ER-4: three "not moving" marks become one, and FIX-2860 and FIX-3111 are their disagreement |
| **Smaller, and rejected** | "Rename `held` to `waiting`." Leaves `keptOpenBy` beside it, and both bugs open |
| **Bigger, and not this issue's** | `parent`, and finding the children through it ([FIX-3302](../FIX-3302/SPEC.md)). The agent ask's hold ([FIX-3300](../FIX-3300/SPEC.md)) |
| **Not done if** | A `waiting` row can be written with no open hold · an app or view keeps a status mapping · FIX-2860's or FIX-3111's repro still fails · `held` or `keptOpenBy` is in `packages/*/src` |

```mermaid
flowchart LR
  R["the two bugs' repros · and a row per hold kind"] --> B["a real board · fsdev run · scripted worker"]
  B --> V["each row's stored status and holds · and the task view"]
  V -->|"waiting has a hold · queued gets claimed · no mapping"| P["PASS"]
  C["control · today's main"] -.-> B
  V -.->|"under the control"| F["must FAIL · a row left open with nothing to move it"]
```

The check reads what a board stores and what the task view shows, not the collection's internals.

| How we verify | |
|---|---|
| **Goal check** | `goals/task-board/a-waiting-task-says-why/` · `n/a` model (a scripted worker) · the implementer runs it at completion · the verdict lands in the implementation PR |
| **Signal** | Every row ends in a state something moves: FIX-2860's row is claimed again; FIX-3111's release is refused by name or run; each hold kind's row reads `waiting` with that hold, and the view's status equals the stored one |
| **Input** | One row per hold kind and per old `keptOpenBy` value; the two repros as their issues give them. A different assignee mix must pass too |
| **Anti-game** | Read the board through `listTasks` and the task view, never the collection's private fields |
| **Control that must fail** | Today's `main`: FIX-2860's row is never claimed, so *every row ends in a state something moves* FAILS |

## What changes

![Five rows. The held status becomes waiting with an own hold. keptOpenBy suspended becomes waiting with the suspension's hold. keptOpenBy filed becomes waiting with a children hold. keptOpenBy steer becomes queued. The stored words pending, in_progress, completed and errored become queued, running, done and failed, and the view's mapping goes](figures/what-changes.svg)

Each old way of saying "not moving" lands on one status and one hold.

```diff
- task.status === "held" || task.keptOpenBy !== null
+ task.status === "waiting"            // task.holds says on what
- const state = taskView(task).state   // "queued" | "held" | "running" | "waiting" | …
+ const state = task.status            // the same words, stored
```

**Docs:** the task-board page's status table and the *Hold* entry change at release.

## What stays as it is

- **`holds`, its two sources and its one write** (`collection/holds`). This adds kinds and the
  status; FIX-3300 writes the ask's holds through it.
- **`getTask`'s `wait` slot.** One request waiting on a task's end, never a "not moving" mark.
- **The Inbox**, which lists open `"user"` holds, as today.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The `held` status | **Removes**; a held task is `waiting` with its own hold |
| `keptOpenBy` and `setKeptOpenBy` | **Removes**; each value gets a home ([D1](DECISIONS.md#d1)) |
| `Task.holds`, `openHolds`, `openUserHolds` | **Extends** with a `children` kind |
| The task view's `TaskViewStatus` (`inbox/task-view.ts:28`) | **Removes** the mapping; the view reads the stored status |
| FIX-2317: a question is one kind of hold | **Kept** |
| FIX-2860, FIX-3111 | **Closed by** this rule; their repros become its tests. FIX-3111 may land first on the direct route |
| Anything else that says "not moving" | **The `wait` slot only**, kept: searched `held`, `keptOpenBy`, `paused`, `parked` in `orchestration/src` |

| Adds | Existing piece considered | How composed |
|---|---|---|
| The `waiting` status | `held`; the view's `waiting` | **Replaces** `held`, in the view's word |
| A `children` hold kind | `keptOpenBy: "filed"` | **Replaces** the mark with a hold, written where the mark is today |

| The debt | |
|---|---|
| **Removes** | `held`, `keptOpenBy`, the view's status mapping, and each app's own mapping |
| **Adds** | None. Stored tasks are abandoned and refused by name (BP-034) |
| **Leaves** | The `wait` slot's lapsed-drain flag, which FIX-3302's plan change removes |

**Net: down.** Two marks and every mapping go; one status word and one hold kind are added.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one way to say "not moving", and
no row left open with nothing to move it. If wrong: a renamed status with the two bugs still open.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: apps keep a mapping for a word
the store doesn't have.

1. **[D1](DECISIONS.md#d1) · A task about to run again is `queued`, not `waiting`.** If wrong: a
   started task reads as back in the queue between turns.
2. **[D2](DECISIONS.md#d2) · "On you" is read from the holds, not stored.** If wrong: every app that
   shows "on you" reads the holds to say it.

**Open: none.** D1 is the one to weigh.

Improvement · `orchestration`, `workforce`, apps · medium · epic [FIX-3298](../../epics/FIX-3298/SPEC.md)
