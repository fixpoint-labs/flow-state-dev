# FIX-3318 · Message boards: a shared message record that workers read from their own side

**Spec** · [Decisions](DECISIONS.md)

## Three people, before and after

| Someone who… | Today | After |
|---|---|---|
| **has two teammates that tell each other things** | A `tell` lands in the other worker's long session as a delivered message, and the two directions sit in two histories | Both directions go on the pair's message board. Each worker reads it from its own side, and neither long session gains the exchange |
| **writes a worker flow whose session has both boards** | Has one *board*, the task board, and no word for the other | Reaches the task board at `ctx.fns.<name>`; the message board is the session's `messageBoardId` and its turn's history. No tool names either board |
| **builds workgroups** (FIX-3311) | Has no shared record to put a group's messages in | Opens an N-member message board; a tell or an `askSession` to a session carrying it posts there |

## The goal, and how we'll know it's met

**Two workers that tell each other things share one history: each reads the other's messages, from
its own side, in a session of its own on the board, and neither long session gains the exchange. The
server, never a tool call, says who sent each message.**

| Is it the right goal? | |
|---|---|
| **The real need** | The owner's case on #6619: a DM keyed per asker "creates two separate half-duplex sessions per pair". ER-1 and ER-2 need a landing for `tell` and `askSession` that isn't a long session ([epic D3](../../epics/FIX-3298/DECISIONS.md#d3)) |
| **Smaller, and rejected** | Each worker's board session reads only its own items. That is the half-duplex pair again |
| **Bigger, and not this issue's** | `askSession` and its wait (FIX-3300). Who is in a workgroup and its sessions (FIX-3311). A person posting on a board, and an app's board view (FIX-2839's kit, which composes this record) |
| **Not done if** | A tell to a bare worker id lands in either long session · a Teammates tell to `{ session: "main:<id>" }` misses that worker's conversation with the user ([D4](DECISIONS.md#d4)) · one direction is missing from the other side's history · a turn reads the whole board · a tool call or app code can set a message's sender · the worker sessions view lists a session on a board |

```mermaid
flowchart LR
  F["packed Teammates · a real model"] --> T["writer tells researcher a drawn fact · then researcher tells writer one"]
  T --> B["the pair's message board · both long sessions · each board session"]
  F --> S["a tell whose input names a sender"]
  B -->|"each side's next turn states the other's fact · no message or turn in a long session"| P["PASS"]
  S -->|"refused · no row under the named sender"| P
  C["control · today's main"] -.-> F
  B -.->|"under the control"| X["must FAIL · the tell lands in the long session"]
```

The check reads the board, the message log and each session's history as a person would.

| How we verify | |
|---|---|
| **Goal check** | `goals/teammates-lab/a-pair-shares-a-message-board/` · a real model · the implementer runs it at completion · the verdict lands in the implementation PR. FIX-3299's check re-runs with it |
| **Signal** | writer's tell and researcher's are two rows on one board, each under its sender; researcher's turn on the board states writer's fact, and writer's next turn there states researcher's; each reads the other's message as `user`, named, and its own as `assistant`; neither long session gains a delivered message or a turn; the worker sessions view lists neither board session. A `tell` called with `from: "writer"` in researcher's session is refused by name, and the board gains no row |
| **Input** | Two facts drawn per run, one in each worker's working folder |
| **Anti-game** | Assert on the log's rows and the session histories, never on a tool's return or a prompt's text |
| **Control that must fail** | Today's `main`: a tell lands in the long session, so *neither long session gains* FAILS; and `GOAL_CONTROL=sender-from-input` (the stamp reads a tool's `from`) FAILS *refused by name* |

## What changes

![Five rows. A tell landing in the teammate's long session becomes a row on the pair's message board. Two histories, one per worker, become one record read from each side. A turn reading its own session's items becomes a turn on the board reading its latest messages by perspective. A session with one unnamed board becomes a session with a task board and a message board, each named. No shared record for a workgroup becomes an N-member message board](figures/what-changes.svg)

Each row is what a message between workers does today, and what it does on a board.

```diff
  tell({ to: "researcher", text: "The launch moved to the 9th." })
-   // a delivered message in researcher's long session
+   // a row on the pair's board, pair:researcher:writer; researcher's session on it takes a turn
  tell({ to: { session: "<a session carrying a messageBoardId>" }, text: "…" })
+   // a row on that board; askSession's into works the same way (FIX-3300)
  tell({ to: { session: "main:plugin-manager" }, text: "Plan the new plugin with the user." })
+   // Teammates' session resolver: plugin-manager's conversation with the user, on no board (D4)
  tell({ to: "researcher", text: "…", from: "writer" })
+   // refused: from is set by the server
```

**Docs:** the messages page and the glossary's *Message board* entry change at release.

## What stays as it is

- **The message log** (`messages/message-log.ts`), its rows, its indexes and its Messages view. A
  board's messages are its rows ([D2](DECISIONS.md#d2)).
- **How a sender is stamped.** `send-message.ts` takes the sending worker from the session's
  read-only worker id (`WORKER_ID_STATE_KEY`, line 315, refusing `not_a_worker` with none), the
  session from `ctx.session.identity.id` (line 518), and the user from `ctx.session.identity`'s
  `userId` and `orgId` (line 171). The board reads those fields; it adds no second source.
- **The derived worker session id.** A worker's session on a board is one more criterion on it.
- **The task board and `ctx.fns.<name>`** (FIX-2946, ER-6), unchanged beside the message board.
- **The generator's `history` slot**, which takes a function (`GeneratorHistoryConfig`).

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The message log: user-scoped, server-written, one row per message, sender and sessions never tool input (`log-row.ts`) | **Builds on.** A board's history is its rows, each with one more field, `messageBoardId` |
| `tell`'s delivery into the target's long session (FIX-3299's rename of `sendMessage`) | **Moves** the landing between workers to the board |
| `WorkerSessionCriteria`, `CRITERIA_STATE_KEYS`, `workerConversations` | **Extends** with `messageBoardId`, which the person's list leaves out |
| `messages/message-target.ts`, its `{ session }` check | **Reused** as `into`, checked on the session's own record (BP-031) |
| The glossary's "A session's board" (FIX-2946), renamed by FIX-3303 | **Beside it:** "A session's message board" |
| FIX-2839, a message board kit (Backlog) | **Composes this record**, adding no second store |

| Adds | Existing piece considered | How composed |
|---|---|---|
| The `messageBoards` collection | The message log; a record holding the messages | **New, small**: a board's id, its members and its window's row ids. The messages stay log rows ([D2](DECISIONS.md#d2)) |
| A turn's history from a board | A session's own items; consult (`consult.ts`) | **New read**, through the generator's `history` function |
| `messageBoardId` on a row and a session | `toSession` and the criteria keys | **Extends** both |

| The debt | |
|---|---|
| **Removes** | A tell between workers landing in a long session |
| **Adds** | One collection, bounded per board; one field on a row; one criterion |
| **Leaves** | Message rows grow as the log's do today; no new retention |

**Net: level.** One small collection; the messages it shares were already stored.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one history per pair, read from
each side, with a server-set sender. If wrong: workers that repeat themselves to each other, or a
record a model can sign as someone else.

**[The debt](#whats-already-here-and-the-debt), level:** one bounded collection over rows that
exist. If wrong: a second copy of every message.

1. **[D1](DECISIONS.md#d1) · One message board per pair, read from each side** (owner). If wrong:
   a second read path for a turn's history that no answer uses.
2. **[D2](DECISIONS.md#d2) · A board keeps its members and a window; its messages are the log's
   rows.** If wrong: a turn that needed a message from before the window.
3. **[D3](DECISIONS.md#d3) · A session with both boards: the task board on `ctx.fns`, the message
   board in the session's state and history, and no tool names either.** If wrong: FIX-3311 adds a
   read handle a release later.
4. **[D4](DECISIONS.md#d4) · No new tell target: `{ session }` and an app's session resolver; Teammates resolves `main:<id>`**
   (owner, 2026-12-19). If wrong: a request for the user that they never see, or chatter in their conversations.

**Open: none.** D1, D4 and the name are the owner's. D2 and D3 are engineering calls, made here.

Improvement · `workforce` · medium · epic [FIX-3298](../../epics/FIX-3298/SPEC.md) · blocks FIX-3300, FIX-3311
