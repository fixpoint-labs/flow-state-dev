# FIX-3303 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls. One way to reach a board (`taskBoard`, ER-6) and three entry points (ER-7) are the
epic's. D1 amends ER-7's names.

## The tree

```mermaid
flowchart TD
  I["FIX-3303"] --> D1["D1 · the names main has"]
  D1 -.->|"rejected"| X1["onMessage and onTask · two new names, not past tense"]
  D1 -.->|"rejected"| X1b["rename work too · churn in 49 files"]
  I --> D2["D2 · the flow builder installs the board"]
  D2 -.->|"rejected"| X2["the author adds taskBoard · the entries and the board can disagree"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The entries keep the names `main` has: `onMessageReceived`, `work`, `onTaskSettled`

| | |
|---|---|
| **Instead of** | The epic's `onMessage` and `onTask` beside `onTaskSettled`, or a uniform past-tense set with `work` renamed |
| **Because** | `onMessageReceived` and `onTaskSettled` are entry names on `main` today (`messages/keys.ts`, `board-entries.ts`), and past tense, as the house rule for hooks asks. `onMessage` and `onTask` would be two new names for two existing entries, breaking the pattern the epic's analysis flagged. `work` is named in 49 worker and goal files; renaming it buys symmetry and costs every app a change |
| **Locks in** | The declaration reads `onMessageReceived`, `work`, `onTaskSettled`. Amends ER-7 and the epic's debt line ("three entry names" become none) |

![D1 trade-off: the names main has, chosen, beside two new names or a renamed work; decided by what every app and goal already names; the price is work as the odd one out](figures/d1-names-on-main.svg)

It comes down to what apps already name: two of three are past tense on `main` today.

**What would change my mind:** the owner prefers uniform names over the churn. Then `work` becomes
`onTaskReceived` in this PR, refused by its old name, and nothing else moves.

<a name="d2"></a>
## D2 · The flow builder installs the board

| | |
|---|---|
| **Instead of** | The author adding `uses: [taskBoard(…)]` and declaring the entries beside it |
| **Because** | `onTaskSettled` must hear the board its flow files on, and `dispatch`, `checkWaitingTask` and the steer entry must run on it. When the author wires both, they can name different boards, which is today's "resolves empty" in another form. A flow that declares `onTaskSettled`, or files at all, gets one session board, named by one exported constant |
| **Locks in** | One delegation board per worker flow. A flow that wants a second board uses a plain `taskBoard`, with no entries. A worker flow whose role delegates and whose delegates take no tasks is refused at registration (`roleProblems`) |

![D2 trade-off: the builder installs the board, chosen, beside the author adding taskBoard; decided by whether the entries and the board can disagree; the price is one delegation board per worker flow](figures/d2-builder-installs.svg)

It comes down to agreement: one place installs both, so they can't name different boards.

## Decided, not asked

- **Tools on a worker's turn:** `createTask`, `updateTask`, `getTask`, `listTasks` (the task tools),
  `askUser` and `askSession` (FIX-3300), `tell` (FIX-3299), `reportProgress` (a note on its own task: neither a tell nor
  an ask, kept) and `listDelegates` (a read, kept). The *Task tools* glossary entry is edited only if
  the set changes from what it names.
- **`onTaskSettled` reads the ending's record** when `decideNotice` goes; it hears every ending of a
  task its flow filed.
- **The internal entries** keep their names and move into the builder, marked as today
  (`markRolePiece`), so `roleProblems` still finds them.
- **Shift Manager's `em.mts`** moves onto the declaration here; it does not wait for Shift Manager.
- **The board view stays where FIX-3282 puts it**; no second view.

## Considered and dropped

| Alternative | Why not |
|---|---|
| `defineBoard({ name, scope })` and `boards(ctx, name)` | The recipes page's sketch; `taskBoard` and `ctx.fns` do that job (epic, decided while drafting) |
| A mixin that carries the entries | A mixin carries no actions, views or entries (epic D1) |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach, with one name change (D1).** Run over the set.

1. **Reuse:** `taskBoard`, `worker-roles`, the entries on `main`.
2. **Prior art:** a framework that declares handlers by event (an HTTP router's `on`).
3. **Other shapes:** new names (D1, dropped).
4. **New factors:** FIX-3282 moves the board view.
5. **Necessity:** recipes 1 to 3 are the custom worker's whole cost.
6. **Ergonomics:** past tense kept; `work` the exception.
7. **Concerns:** 24 goal files to rewrite; each by what it proves.

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. The epic's past-tense seed became D1 once the
  existing entry names were read.

**Open: none.**
