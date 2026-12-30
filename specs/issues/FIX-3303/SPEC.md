# FIX-3303 · The board declared once, and three entry points

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes a custom worker flow that files tasks** | Builds `defineSessionBoard`, resolves its board inside a block (it can come back empty), and spreads its tools, messages, actions, entries and views by hand | Declares what the flow does on a message, on a task, and when a task it filed ends. The flow builder adds the board, its tools, actions and views |
| **registers a worker whose `delegates:` list has no delegate that takes tasks** | Finds out when a filing fails at run time | Is refused by name at registration, naming the worker and the list |
| **reads a task in an app** | Hard-codes the board id `"tasks"`, in each app that reads one | Reads the board's name from one exported constant |
| **maintains Workforce** | Keeps `defineSessionBoard` in eight package files, 24 goal files and Shift Manager's `em.mts` | Keeps one table of entries, `worker-roles`, and the existing `taskBoard` |

## The goal, and how we'll know it's met

**An app author writes a worker flow that files, takes and hears tasks by declaring its three entry
points, with no board to build, resolve or spread.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's ER-6 and ER-7: recipes 1 to 3, the custom worker's plumbing |
| **Smaller, and rejected** | "Wrap `defineSessionBoard` in a helper." The spreads move one level down and the board still resolves empty |
| **Bigger, and not this issue's** | The fixture worker on the whole smaller API, leg b of the closure ([FIX-3317](../FIX-3317/SPEC.md)). The board view's home (FIX-3282) |
| **Not done if** | `defineSessionBoard` is in `packages/*/src` · a worker flow spreads a board's pieces by hand · a second board builder sits beside `taskBoard` · a worker that delegates with no taker registers |

```mermaid
flowchart LR
  W["a worker flow · three entry points · nothing spread"] --> R["registered · fsdev run · scripted model"]
  R --> T["files a task · takes one · hears one end"]
  T -->|"each entry runs · the board is there"| P["PASS"]
  C["control · today's main"] -.-> W
  T -.->|"under the control"| F["must FAIL · it doesn't compile"]
```

The check runs a worker written only against public exports.

| How we verify | |
|---|---|
| **Goal check** | `goals/workforce-workers/a-worker-declares-its-entry-points/` · `n/a` model · the implementer runs it at completion · the verdict lands in the implementation PR |
| **Signal** | The flow compiles against the public exports; a message files a task; the delegate's `onTaskReceived` takes it; `onTaskSettled` hears its end. And a flow with a manager's entry and no taking delegate is refused at registration, by name |
| **Input** | A two-worker team; a different team shape must pass too |
| **Anti-game** | Compile against the package's public exports, never a relative import |
| **Control that must fail** | Today's `main`: the declaration doesn't compile, so *the flow compiles* FAILS |

## What changes

![Four rows. defineSessionBoard and its resolver become a board the flow builder adds on the existing taskBoard. Spreading tools, messages, actions, entries and views by hand becomes three declared entries. The internal entries a flow wires today move into the builder. The hard-coded board id becomes one exported name](figures/what-changes.svg)

Each row is plumbing a worker author writes today, and what the builder does instead.

```diff
- const board = defineSessionBoard({ installation, flowKind: "lead", seed })
- export default defineFlow({
-   actions: { ...board.actions, ...board.entries },
-   uses: [board.tools, board.messages],
-   views: { ...board.views },
- })
+ export default workerFlow((installation, taskBoard) => ({
+   kind: "lead",
+   actions: { respond: { block: turn } },  // turn: uses: [taskBoard.tools]
+   onMessageReceived: turn,
+   onTaskReceived: doTask,
+   onTaskSettled: hearResult,
+ }))
```

The entries sit in the definition the build returns, beside its actions, since a turn is built with
the installation in hand ([decided while building](DECISIONS.md#decided-while-building)).

**Docs:** this documents the three entry points in its changeset; the workers guide's custom-flow
page changes at release.

## What stays as it is

- **`taskBoard` and `ctx.fns.<name>`**, with `.at({ session })` (FIX-2946, ER-6).
- **Two of the entries' names on `main`:** `onMessageReceived` and `onTaskSettled`. `work` becomes
  `onTaskReceived` ([D1](DECISIONS.md#d1)).
- **The internal entries** (`dispatch`, `checkWaitingTask`, `onTaskSteered`, `fileScheduledTask`):
  the builder adds them; their names are unchanged.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `defineSessionBoard` (`conversation-board/session-board.ts:171`) | **Removes** it, its resolver and its spreads |
| `taskBoard`, `ctx.fns.<name>` | **Builds on**; the builder installs one |
| `worker-roles.ts`, its entry table and `roleProblems` | **Extends**: a role is read from the declared entries |
| The installation's `delegates:` check (`createWorkerInstallation`) | **Extends**: an explicit list with no delegate that takes tasks is refused |
| `workerFlow(build, { roles })` | **Extends** with the three entries |
| `taskSettledEntry`'s policy, `decideNotice` | **Removes**; `onTaskSettled` reads the ending's record |
| Shift Manager's `em.mts` | **Moved** onto the declaration |
| The bare-board public names (`SessionBoard`, `SessionBoardOptions`, `filingConversationBoard`; `harness-manager`'s `SessionDoorBoard`, `board` option, `runBoardSegment`; the glossary's "A session's board") | **Renamed** with `Task` in them, and a sweep refuses a bare `…Board` export ([decided](DECISIONS.md#decided-not-asked)) |
| 24 goal files on `defineSessionBoard` | **Rewritten**, each by what it proves |
| Anything else that builds a board | **`defineConversationBoard`** inside `defineSessionBoard`, kept as the builder's internal |

| Adds | Existing piece considered | How composed |
|---|---|---|
| Three declared entries, `work` renamed `onTaskReceived` | `worker-roles`' table (`WORKER_TASK_ENTRY`), `workerFlow`'s `roles` | **Extends** the table; no second declaration. The old name is refused by name (BP-034) |
| The installed board | `taskBoard` | **Reuses** it; no `defineBoard` (ER-6) |
| A board-name constant | the literal `"tasks"` in apps | **Replaces** the literals |

| The debt | |
|---|---|
| **Removes** | `defineSessionBoard`, its resolver, every spread, the notice policy and `decideNotice`, the literal board ids |
| **Adds** | None |
| **Leaves** | The board view's home, FIX-3282's |

**Net: down.** A factory and its spreads go; three entries are declared where roles already are.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** three declared entries, nothing
spread. If wrong: a helper over the same plumbing.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: 24 goals rewritten for a
declaration nobody else uses.

1. **[D1](DECISIONS.md#d1) · `work` becomes `onTaskReceived`, so the three read alike** (owner). If
   wrong: every app and goal renames one entry for symmetry.
2. **[D2](DECISIONS.md#d2) · The flow builder installs the board.** If wrong: a worker flow that
   needs two delegation boards has to build the second itself.

**Open: none.** D1 is the owner's; it amends the epic's ER-7.

Improvement · `workforce`, `shift-manager`, apps, goals · large · epic [FIX-3298](../../epics/FIX-3298/SPEC.md)
