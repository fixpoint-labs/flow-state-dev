# FIX-2946 · Task boards are per-session copies: the conversation board and plan ledger leave user scope

**Spec** · [Decisions](DECISIONS.md)

| Someone who… | Today | After |
|---|---|---|
| **files a task in the launch chat** (em) | Writes one per-user ledger, under the launch chat's partition, with flow isolation forced off so coder's flow can reach it | Writes the launch chat's own copy of the board |
| **settles a task from its own session** (coder) | Finds the board through `boardAboveOf` (the filing session, or the conversation that routed it) and a partition | Reaches it through the task: `ctx.cap.work.at({ session: ctx.cap.work.task().session })`. The claim still guards the settle, and the filer's turn starts once |
| **opens Shift Manager's board, the coding board or the Inbox** | Each reads across conversations its own way | Each is a user-scope view reading across sessions (`acrossSessions()`), one conversation's board through `where: { session }` ([D3](DECISIONS.md#d3)), and hears a sub-task filed in a session made after it opened |
| **sends a worker message to a task by id** | Workforce asks a partition index which conversation holds the task | Workforce reads across sessions, filtered at the store by the row's key, which is the task id |
| **had boards and plans before the upgrade** | Rows under user scope, keyed by partition | The old partitioned rows are abandoned, not moved: hosts reset that data before launch ([D2](DECISIONS.md#d2)). A ledger declared with `partitionBy`, and a dispatch naming a partition, are refused by name |
| **defines a board backed by a factory, or by one run** | n/a | Gets no `.at` or `.acrossSessions`: such a board has no other session's copy the board can find |

## The goal, and how we'll know it's met

**em files a task in one conversation, coder settles it from its own session, em's turn starts
once, and Shift Manager's board shows it with a sub-task filed in a session made after the board
opened, with no partition left in the code.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's leg a, and its *learns task boards* team: a board has a copy per session, reached by naming the session ([FIX-2941](../../epics/FIX-2941/SPEC.md)) |
| **Smaller, and rejected** | "The conversation board moves to session scope." Leaves the plan ledger partitioned, so `partition.ts` stays ([epic D2](../../epics/FIX-2941/DECISIONS.md#d2)), and the three screens on their own paths |
| **Bigger, and not this issue's** | Merging the plan and delegation boards, task lifecycles, verdict templates, one person-wait tool: the follow-on task-API epic ([D1](../../epics/FIX-2941/DECISIONS.md#d1)) |
| **Not done if** | A task board's `partitionBy`, `findTaskPartitions` or the `byTaskId` index remain (the skills library's `partitionBy` is FIX-2948's) · a claimed turn finds its board any way but `ctx.cap.<name>.task()` (a turn that holds no claim reads the session's birth state through `boardSessionFromBirthState`, which FIX-2947 deletes with the state it reads) · a screen reads a board through a session · em's turn starts twice · the goal passed only on SQLite |

```mermaid
flowchart LR
  E["em files · launch chat · real model"] --> W["coder works and settles · its own session"]
  W --> S["Shift Manager's board · open from the start"]
  W -->|"settle on the launch chat's copy"| T["em's next turn · once"]
  S -->|"task and late sub-task shown"| P["PASS"]
  T --> P
  C["control · change topic off"] -.-> S
  S -.->|"under the control"| F["must FAIL · the late sub-task never shown"]
```

The check reads what Shift Manager shows and em's turn count, never the board's return values.

| How we verify | |
|---|---|
| **Goal check** | `goals/sessions-reach/boards-per-session/` · real model for em · SQLite and Postgres · run by the implementer at completion, after FIX-2777 merges · verdict in the implementation PR |
| **Signal** | The task and coder's sub-task, filed in a session made after the board opened, appear on Shift Manager's board within 2 s of filing. em's turn after the settle starts exactly once. The coding board and the Inbox show the same task. `partitionBy` is absent from `orchestration/src/tasks`, `orchestration/src/task-board` and workforce's ledgers; the skills library's goes in FIX-2948 |
| **Input** | The concept doc's CSV export story. Another task wording must pass, 2 of 3 runs on the real model |
| **Anti-game** | Assert on Shift Manager's view answer and em's request count, never on `createTask`'s or the settle's return |
| **Control that must fail** | `GOAL_CONTROL=topic-off` must FAIL *late sub-task shown*. Today's `main` fails *no partition left* |

## What changes

```mermaid
flowchart LR
  subgraph today["Today"]
    U["one per-user ledger · partitionBy · flowIsolation false"] --> I["byTaskId index"]
    B["boardAboveOf"] --> U
    R["three screens · three paths"] --> U
  end
  subgraph after["After"]
    L["launch chat's copy"] 
    K["task session's copy"]
    X["ctx.task.session"] --> L
    V["a user-scope view · acrossSessions"] --> L
    V --> K
  end
```

The one per-user ledger becomes one copy per session. A task names its board; screens read
across sessions; the partition, its index and the board-above helper go.

```diff
- const board = await conversationLedgerAt(ctx, boardAboveOf(ctx))
+ const board = ctx.cap.work.at({ session: ctx.cap.work.task()!.session })
  await board.settle(taskId, result)
```

*Amended after approval:* the task's board session is `ctx.cap.<name>.task()`, on the board's own
capability, not an engine-level `ctx.task`: orchestration can't add fields to the engine's block
context, and the engine doesn't know what a task is. It is a function because every member of a
capability's accessor is one.

*Amended after approval:* this ships in three PRs. PR 1 adds the reach (D1: `.at({ session })`
and `.acrossSessions()`, typed by backing). PR 2 moves the boards to session scope and takes the
partition code out: the session filter (D3), `task()`, the screens' reads, no mover (D2). PR 3
adds the goal check below and moves Shift Manager's board screen, after FIX-2777.

**Docs:** the task-board guide's *where a board lives* changes to "a copy per session, reached by
naming the session", in this PR's changeset. Its PR retires *partition*, *board above* and
`partitionBy` in `docs/contributing/glossary.mjs`. *Amended in PR 2:* it retires the board's
partition names (`boardAboveOf`, `findTaskPartitions` and the rest) under *A session's board*;
the bare word and `partitionBy` stay while the skills library uses them, until FIX-2948.

## What stays as it is

- **What a task is**: its rows, statuses, claim, settle and cascade. This issue moves where boards
  live, not their lifecycle (epic D1).
- **Two stores**: the delegation ledger and the plan ledger keep their shapes (epic D2).
- **`defineTaskCollection`**, the one board definer, and `ctx.cap.<name>` for a block's own copy.
- **The board's settle as a named action** (epic Q1).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The conversation ledger (`workforce/src/conversation-board/ledger.ts`) and the plan ledger (`plan.ts`), user scope, `partitionBy` | **Moves** both to session scope, shapes kept |
| `partition.ts`, `find-task-partitions.ts` and `define-task-collection.ts`'s forced `flowIsolation: false` and `byTaskId` index (`orchestration/src/tasks/collection/`) | **Removes** |
| `boardAboveOf` (`board-above.ts`) | **Replaced** by `ctx.task.session` |
| The board's typed capability (`TaskBoardHandle.capability`, `ctx.cap.<name>`) | **Extends** with `.at({ session })` and `.acrossSessions()` over FIX-2942's and FIX-2945's reads ([Q2](../../epics/FIX-2941/DECISIONS.md#q2), [D1](DECISIONS.md#d1)) |
| The parent-row read and settle on the request host (`core/src/types/request-host.ts`) | **Replaced** by reach through the task |
| `taskSessionOf` and `findTaskPartitions` in `workforce/src/messages/` (`message-target.ts`, `queue.ts`, `consult.ts`) | **Replaced** by the read across sessions, filtered at the store by the row's key (ER-7) |
| Shift Manager's board read through kit views (FIX-2683; FIX-2777 deletes `reads.ts`), the coding board (`harness-manager/src/kit/coding-board.ts`), the Inbox view (`workforce/src/workers/inbox-view.ts`) | **Moved** onto one view's read across sessions |
| FIX-2750's partition key (`engine/src/push/partition-key.ts`) | **Removed** with partitions; FIX-2945's session key replaces it |
| FIX-2080's filed cascade and FIX-2078's ending delivery | **Kept**, now addressed by session |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `ctx.cap.<name>.at({ session })`, `.acrossSessions()` | The capability; a `boards()` helper | Two methods on the capability, thin over the resource reads. No `boards()` (Q2) |
| `ctx.cap.<name>.task()` (the task's id and its board's session) | `boardAboveOf`; the task entry's server-written state | Set by the claim gate from the claimed row, server-side. Replaces the helper in claimed turns; a turn with no claim reads the birth state until FIX-2947 |
| `where: { session }` on a read across sessions ([D3](DECISIONS.md#d3)) | `ctx.resources.at` in a view; reading every board and keeping one | A narrowing of FIX-2945's owner join, in the store's query |

| The debt | |
|---|---|
| **Removes** | `partition.ts` (206 lines), `find-task-partitions.ts` (60), `board-above.ts` (26), 52 `partitionBy` lines, three cross-session screen paths, the parent-row read and settle, the forced `flowIsolation: false`, the `byTaskId` index, FIX-2750's partition key |
| **Adds** | The session filter on the read across sessions (D3). No mover and no start check (D2); FIX-2950 has nothing left to remove |
| **Leaves** | Two board stores (epic D2), for the task-API epic |

**Net: down.** Several hundred lines go, and the upgrade backfill that read partitioned rows goes with them.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the board end to end, the plan
ledger with it, and every screen on one read. If wrong: partitions survive beside reach.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: a host keeps stored rows it
didn't reset.

1. **[D1](DECISIONS.md#d1) · Only a board on a durable session-scoped collection offers `.at` and
   `.acrossSessions`; a factory-backed board doesn't.** If wrong: an app with a factory board has
   no reach until it declares its collection.
2. **[D2](DECISIONS.md#d2) · No mover: old partitioned rows are abandoned, and hosts reset that
   data before launch** (amended by the owner after approval). If wrong: a host that kept data
   loses its open tasks.
3. **[D3](DECISIONS.md#d3) · A read across sessions can name one session** (added after approval).
   If wrong: a second store-query shape to keep.

**Open: none.**

Improvement · `orchestration` + `workforce` + `harness-manager` + `shift-manager` + `core` · large · epic FIX-2941
