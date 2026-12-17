# FIX-3302 · A sub-task has a `parent`; your own steps are tasks for `"self"`

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **shows a task's sub-tasks in an app** | Reads `filedByTask`, or a `pieceOf` or `filedFrom` mark in metadata, depending on who filed it; there is no tree read | Reads `listTasks({ under: id })`: the task's tree, at any depth FIX-2947 allows |
| **writes a worker that plans its own steps** | Files them on a second ledger, `plan`, which refuses a step that depends on a delegate's task (`deps_across_ledgers`) | Files each step as a task for `"self"` on the same board. A step may depend on a delegate's task |
| **looks at a parent task with work still open under it** | Sees it `in_progress` with `keptOpenBy: "filed"` | Sees it `waiting` on its children (FIX-3301's hold). It ends after them |
| **maintains orchestration** | Keeps three links and a second ledger in step | Keeps one field |

## The goal, and how we'll know it's met

**Every sub-task names its parent one way, anyone can read a task's tree, and a worker's own steps sit
on the same board as its delegates' tasks, so one may wait on the other.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's ER-5: three links and a second ledger become one field and a tree anyone can read |
| **Smaller, and rejected** | "Add `listTasks({ under })` over `filedByTask`." The two marks and the second ledger stay, and the tree read misses every sub-task filed through them |
| **Bigger, and not this issue's** | Loading only open tasks ([FIX-3306](../FIX-3306/SPEC.md)). Depth and breadth limits, on the row ([FIX-2947](../FIX-2947/SPEC.md)) |
| **Not done if** | `filedByTask`, `PIECE_OF`, `FILED_MARKER` or the `plan` ledger is in `packages/*/src` · a parent can complete with a child open · a step can't depend on a delegate's task · the plan's answer step is lost |

```mermaid
flowchart LR
  W["a worker · scripted model · fsdev run"] --> S["files two steps for self · one depends on a delegate's task"]
  S --> B["one board"]
  B --> R["listTasks under the parent · each row's status"]
  R -->|"the whole tree · the step waits on the delegate · the parent ends last"| P["PASS"]
  C["control · today's main"] -.-> S
  R -.->|"under the control"| F["must FAIL · deps_across_ledgers"]
```

The check reads the board through `listTasks`, as an app would.

| How we verify | |
|---|---|
| **Goal check** | `goals/task-board/a-worker-plans-its-own-steps/`, rewritten on the new API · `n/a` model · the implementer runs it at completion · the verdict lands in the implementation PR |
| **Signal** | `listTasks({ under })` returns the parent's tree, three levels; the dependent step starts only after the delegate's task ends; the parent reads `waiting` on its children and ends after the last; the filer's next turn answers once the steps end, and a conversation with no parent task is woken to answer too; each `"self"` step is claimed once, by the board |
| **Input** | A two-step plan with one cross dependency, filed once from a task turn and once from a conversation turn; a three-level tree. A different plan shape must pass too |
| **Anti-game** | Read the board through `listTasks`; never assert on a key's spelling or a private field |
| **Control that must fail** | Today's `main`: the dependent step is refused `deps_across_ledgers`, so *the dependent step starts after the delegate's task* FAILS |

## What changes

![Four rows. filedByTask and two metadata marks become one parent field. No tree read becomes listTasks with under. The plan ledger becomes tasks for self on the same board. A parent's children are found by parent, for FIX-3301's children hold](figures/what-changes.svg)

Each row is a link or a ledger that goes, and the one field that replaces it.

```diff
- createTask({ …, metadata: { pieceOf: parentId } })
+ createTask({ …, parent: parentId })
- plan.add({ goal: "Draft the outline" })
+ createTask({ assignee: "self", parent: myTaskId, goal: "Draft the outline", deps: [researchTask] })
+ listTasks({ under: parentId })
```

**Docs:** the task-board page's sub-tasks section and the plan section change at release.

## What stays as it is

- **A task's key and id.** The key stays flat; a tree is an index read ([D1](DECISIONS.md#d1)).
- **FIX-2947's depth and top task on the row**, and its limits. This lands after it.
- **`followUpOf`**, a correction to finished work, not a child.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| `filedByTask`, `PIECE_OF`, `FILED_MARKER` | **Replaces** all three with `parent` |
| `listTasks`' `filedByTask` filter | **Extends** to `under`, a tree |
| The `plan` ledger (`conversation-board/plan.ts`), `deps_across_ledgers` | **Removes**; steps are tasks for `"self"` ([D2](DECISIONS.md#d2)) |
| `planned`'s drain: the plan board, its request state and step sessions (`plan.ts`, about 380 of its 517 lines; imported by ten Workforce source files) | **Removes** ([D2](DECISIONS.md#d2)): the board's one dispatcher runs a `"self"` step, as it runs a delegate's task |
| The answer-again step (`planned`'s last 70 lines, `MAX_ANSWERS_AGAIN`, `finishedTasksAnswerAgain`) | **Kept**, on its own, with one source: the tasks that finished while the turn answered |
| `onTaskSettled`'s `wake-turn` arm (`task-settled.ts:382`, `:401`) | **Extends**: the last open `"self"` task's ending always wakes the filer's turn |
| FIX-3301's `children` hold and its writer | **Kept**; the writer finds the children by `parent`, not `filedByTask` |
| FIX-2532's field indexes | **Builds on**: one on `parent` |
| [FIX-2947's spec](../FIX-2947/SPEC.md): depth and top on the row; the chain record goes | **Builds on**; lands after |
| FIX-2082 D2: a worker's step runs through its own `work` entry | **Kept**, as `onTaskReceived` (FIX-3303): every task for `"self"` does |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `parent` | `filedByTask` and its two marks | **Replaces** three links with one |
| `listTasks({ under })` | the `filedByTask` filter | **Extends** it |
| An index on `parent` | FIX-2532's field indexes | **Extends** them |

| The debt | |
|---|---|
| **Removes** | Two metadata marks, a filing field, the `plan` ledger, its refusal and its drain |
| **Adds** | None |
| **Leaves** | Each step is a claimed request, as a delegate's task is, not a turn inside the filing request; the answer comes in a woken turn ([D2](DECISIONS.md#d2)) |

**Net: down.** Three links and a ledger become one field and an index.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** one link, one tree read, one board.
If wrong: a tree read that misses the sub-tasks filed the old ways.

**[The debt](#whats-already-here-and-the-debt), net down.** If wrong: a conversation's plan that
never answers, because nothing wakes it.

1. **[D1](DECISIONS.md#d1) · The key stays flat; `parent` is an indexed field.** If wrong: a deep tree
   read costs one index read per level.
2. **[D2](DECISIONS.md#d2) · A worker's steps are tasks for `"self"`, run by the board's one dispatcher;
   their ending wakes the filer to answer.** If wrong: a plan's answer arrives a turn later than today.

**Open: none.** D2 is the one to weigh: an engineering call the owner left open, with its evidence.

Improvement · `orchestration`, `workforce` · medium · epic [FIX-3298](../../epics/FIX-3298/SPEC.md)
