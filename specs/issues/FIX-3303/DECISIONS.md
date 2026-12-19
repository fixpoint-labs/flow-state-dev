# FIX-3303 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls. One way to reach a board (`taskBoard`, ER-6) and three entry points (ER-7) are the
epic's. D1 is the owner's (#6619) and amends ER-7's names.

## The tree

```mermaid
flowchart TD
  I["FIX-3303"] --> D1["D1 · work becomes onTaskReceived · on-entity-event names"]
  D1 -.->|"rejected"| X1["keep work · the odd one out, frozen into the builder"]
  D1 -.->|"rejected"| X1b["onMessage and onTask · two new names for existing entries"]
  I --> D2["D2 · the flow builder installs the board"]
  D2 -.->|"rejected"| X2["the author adds taskBoard · the entries and the board can disagree"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · `work` becomes `onTaskReceived`, so the three entries read `onMessageReceived`, `onTaskReceived`, `onTaskSettled` (owner)

| | |
|---|---|
| **Instead of** | The names `main` has (`onMessageReceived`, `work`, `onTaskSettled`), this card's first answer; or the epic's `onMessage` and `onTask` |
| **Because** | The owner, on #6619: the trio "freezes an inconsistent public trio (`onX` / verb / `onY`) into the new `workerFlow` builder", and "given that this epic already makes breaking stored-shape changes, renames `sendMessage` → `tell`, and rewrites 24 goal files, this is the cheapest time to make the public API uniform." It is this card's own flip, taken now |
| **Locks in** | The declaration reads `onMessageReceived`, `onTaskReceived`, `onTaskSettled`: `on` + entity + past-tense event. `WORKER_TASK_ENTRY` becomes `"onTaskReceived"`; `work` is refused by its old name (BP-034), and the 49 worker and goal files that name it change in this PR. Amends ER-7 |

![D1 trade-off: onTaskReceived beside onMessageReceived and onTaskSettled, chosen, beside keeping work; decided by whether the builder freezes a uniform trio; the price is renaming work in 49 files](figures/d1-uniform-names.svg)

It comes down to the builder: whatever it declares is the public API from here on.

<a name="d2"></a>
## D2 · The flow builder installs the board

| | |
|---|---|
| **Instead of** | The author adding `uses: [taskBoard(…)]` and declaring the entries beside it |
| **Because** | `onTaskSettled` must hear the board its flow files on, and `dispatch`, `checkWaitingTask` and the steer entry must run on it. When the author wires both, they can name different boards, which is today's "resolves empty" in another form. A flow that declares `onTaskSettled`, or files at all, gets one session board, named by one exported constant |
| **Locks in** | One delegation board per worker flow. A flow that wants a second board uses a plain `taskBoard`, with no entries. A worker with an explicit `delegates:` list none of whose flows takes tasks is refused at registration, by the installation's roster pass; otherwise the filing rule refuses at run time ([decided](#decided-not-asked)) |

![D2 trade-off: the builder installs the board, chosen, beside the author adding taskBoard; decided by whether the entries and the board can disagree; the price is one delegation board per worker flow](figures/d2-builder-installs.svg)

It comes down to agreement: one place installs both, so they can't name different boards.

## Decided, not asked

- **Tools on a worker's turn:** `createTask`, `updateTask`, `getTask`, `listTasks` (the task tools),
  `askUser` and `askSession` (FIX-3300), `tell` (FIX-3299), `reportProgress` (a note on its own task: neither a tell nor
  an ask, kept) and `listDelegates` (a read, kept). The *Task tools* glossary entry is edited only if
  the set changes from what it names.
- **`onTaskSettled` reads the ending's record** when `decideNotice` goes; it hears every ending of a
  task its flow filed, after the settlement effects below have run.
- **The internal entries** keep their names and move into the builder, marked as today
  (`markRolePiece`), so `roleProblems` still finds them.
- **Where the no-taker refusal runs.** `roleProblems` runs at hire, before any worker runs
  (`hire.ts`, `contractProblemsOf`), but reads one flow and sees no delegates, and a worker's
  delegates change at run time (`addDelegate`, `delegates: all` resolved per user). So registration
  keeps the structural checks, and refuses only what is fixed there: the installation's pass over
  `delegates:` (`createWorkerInstallation`, `installation.ts`) refuses an explicit list in which no
  delegate's flow declares `onTaskReceived`. Everywhere else the rule is the filing rule (ER-3): a filing to a
  delegate that takes no tasks is refused, `no_taker`, against the list as it is then.
- **Self-planning needs no delegate.** A flow whose turns file, for `"self"` included, gets the board
  and the task tools, as `turnFiles` gives a stepper today; the no-taker refusal is for a delegating
  role only, and a worker filing for `"self"` takes its own steps through `onTaskReceived`.
- **The builder always runs the settlement effects** before the flow's `onTaskSettled`: the next
  attempt's board run, a parked filer's resume (today `decideNotice`'s `run-board` and
  `resume-wait` arms, `task-settled.ts`), and the filer's wake when its last open `"self"` task
  ends ([FIX-3302 D2](../FIX-3302/DECISIONS.md#d2), today's `wake-turn` arm), whether or not the
  flow declares the entry. Only the notice policy goes.
- **The bare-board public names on `main` are renamed here** (the owner's rule: "we always say
  taskBoard or messageBoard not just board"). This PR already removes `defineSessionBoard` and
  rewires `harness-manager`'s coder flow, so it owns them: `SessionBoard` and `SessionBoardOptions`
  go with `defineSessionBoard`; `filingConversationBoard` becomes `filingTaskBoard`;
  `harness-manager`'s `SessionDoorBoard`, its session door's `board` option and `runBoardSegment`
  become `SessionDoorTaskBoard`, `taskBoard` and `runTaskBoardSegment`; the glossary term "A
  session's board" becomes "A session's task board". Each old name is refused by name (BP-034).
- **A sweep holds the rule, in this PR:** a glossary check over `CODE_OR_PUBLISHED` that refuses an
  exported identifier ending in `Board` without `Task` or `Message` before it. It can go green only
  once the renames above land, which is here. A sweep over prose ("the board" in docs) is a
  follow-up for `release-docs`: user docs change at release, and prose has too many fair uses to
  sweep blind.
- **Shift Manager's `em.mts`** moves onto the declaration here; it does not wait for Shift Manager.
- **The board view stays where FIX-3282 puts it**; no second view.

## Decided while building

Engineering calls the build made; none moves a gate.

- **The entries are declared in the definition `build` returns**, not in `workerFlow`'s options: a
  turn is a block built with the installation in hand, so it can't be named before `build` runs.
  `build` gets `(installation, taskBoard)`; returning a definition gets the board installed, and
  returning a defined flow (`defineFlow`) gets none, as before.
- **`taskBoard` is what the flow's own blocks reach:** `tools` (one mixin: the task tools,
  `askUser`, `reportProgress`, the steers, `listDelegates`, `tell`), `planned`, `triggerPass`,
  `tasks(ctx)` (the turn's reach, so a `"self"` step files) and `files(ctx)`. The board's flow kind
  is read per call, since it is known only once `build` has returned.
- **Roles are read from the definition:** the board makes a manager, `onTaskReceived` a contributor.
  `roles` beside a definition is refused by name. `onTaskReceived` takes a turn (wrapped in
  `workerTaskEntry`) or an entry `workerTaskEntry` built (for a task input declaration).
- **The builder refuses what would leave a declaration unread:** a top-level `on…` key that is not
  one of the three (a misspelled entry point would otherwise drop silently), `onTaskReceived` under
  `task.actions`, and a piece the board installs declared by hand.
- **No `onTaskSettled` declared** means an ending lands as a line and wakes no turn: the old
  `"fixed"` policy. The coordinator's routing still decides per session whether an ending wakes its
  turn or lands as a line (an internal `endingWakes` beside its turn), so the notice policy goes
  from the board and orchestration.
- **The no-taker refusal** applies to a worker whose flow runs a board (`manager` or `coordinator`)
  and whose `delegates:` is an explicit, non-empty list. `installation.session()` always declares
  the board's state, so a definition needs no session plumbing. Three fixtures had a standard worker
  in that state and stopped starting: files-and-splits' `desk.router` is now Alice's own,
  hired in leg c; the manager-queue Lab's twin now asserts the refusal itself; Kitchen Sink's
  `no-delivery` control serves `support.help` with no delegates instead of an `agent` flow that
  takes no task.
- **A request stored under `work` is refused, not migrated** (BP-034). Resuming it fails in the
  engine with `Flow "<kind>" does not define action "work"`, which names the old entry. A
  Workforce-worded refusal would need the engine to know Workforce's retired name, or each flow
  to declare a `work` stub that the hire refusal and the dispatch-entry check both reject.
- **The board-name constant is `WORKER_TASK_BOARD_ID`** (`"tasks"`), exported from the root and
  `/browser`; Shift Manager reads it.
- **Renames beyond the list above, for the sweep to go green:** `defineConversationBoard` (internal)
  becomes `defineConversationTaskBoard`, orchestration's `createCheckBoard` and
  `TaskToolActionsBoard` become `createCheckTaskBoard` and `TaskToolActionsTaskBoard`, and
  `openPairBoard` becomes `openPairMessageBoard`. The sweep reads `export` lines in
  `packages/*/src` and lets a name through when `Task`, `Message` or a preposition (`Of`, `On`,
  `To`, `Under`) comes before `Board`, since `…OnMessageBoard` names a message board.
- **Goals that copy themselves into an older checkout** name the task entry by what the checkout
  exports (`WORKER_ENTRY_POINTS` present: `onTaskReceived`, else `work`), so their controls still
  run there.

## Considered and dropped

| Alternative | Why not |
|---|---|
| `defineBoard({ name, scope })` and `boards(ctx, name)` | The recipes page's sketch; `taskBoard` and `ctx.fns` do that job (epic, decided while drafting) |
| A mixin that carries the entries | A mixin carries no actions, views or entries (epic D1) |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach, with one rename (D1, the owner's).** Run over the set.

1. **Reuse:** `taskBoard`, `worker-roles`, the entries on `main`.
2. **Prior art:** a framework that declares handlers by event (an HTTP router's `on`).
3. **Other shapes:** keeping `main`'s names, or new ones (D1, dropped).
4. **New factors:** FIX-3282 moves the board view.
5. **Necessity:** recipes 1 to 3 are the custom worker's whole cost.
6. **Ergonomics:** three names in one pattern, `on` + entity + past-tense event.
7. **Concerns:** 24 goal files to rewrite; each by what it proves.

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. The epic's past-tense seed became D1 once the
  existing entry names were read.
- **Owner's review of #6619 (2026-12-17).** `work` becomes `onTaskReceived`: D1's flip, taken now.
- **Built (2026-12-18).** The entries moved into the definition `build` returns; the calls are in
  [Decided while building](#decided-while-building).

**Open: none.**
