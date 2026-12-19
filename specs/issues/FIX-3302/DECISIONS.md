# FIX-3302 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls. One `parent` and the tree read are the epic's (ER-5) and are not reopened.

## The tree

```mermaid
flowchart TD
  I["FIX-3302"] --> D1["D1 · a flat key, parent indexed"]
  D1 -.->|"rejected"| X1["the key spells the tree · a task found only through its parent"]
  I --> D2["D2 · steps are tasks for self · one dispatcher runs them"]
  D2 -.->|"rejected"| X2["keep the plan ledger · lift the cross-ledger refusal"]
  D2 -.->|"rejected"| X2b["keep planned's drain, fence its rows · two runners, one more mark"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · The key stays flat; `parent` is an indexed field

| | |
|---|---|
| **Instead of** | The issue's first wording: a key that spells the tree (`tasks/<parent id>/<task id>`), so a subtree is one prefix range read |
| **Because** | Every caller finds a task by its id alone: `getTask`, a steer, the Inbox's answer route, a dependency. A key that spells the tree needs the parent to find the row, or a second map from id to key. An index on `parent` (FIX-2532) gives the children in one read, and FIX-2947 caps depth at five, so a whole tree is at most five reads |
| **Locks in** | A task's key never changes. `under` reads one level per index read. FIX-3306 indexes this layout: open status, and `parent` |

![D1 trade-off: a flat key with parent indexed, chosen, beside a key that spells the tree; decided by how a task is found by its id; the price is one index read per level of a tree](figures/d1-flat-key.svg)

It comes down to the id: every caller finds a task by it, and a tree key hides it behind the parent.

**What would change my mind:** a tree read shows up hot in a trace, at depth. Then a prefix copy of
the tree, beside the flat key, is weighed.

<a name="d2"></a>
## D2 · A worker's steps are tasks for `"self"`, run by the board's one dispatcher; their ending wakes the filer

| | |
|---|---|
| **Instead of** | Keeping the `plan` ledger and lifting `deps_across_ledgers`. Or, once the steps are on the board, keeping `planned`'s drain and fencing its rows so the dispatcher skips them (the owner's option B, #6619) |
| **Because** | Two ledgers with links across them are two places to read a tree; on one board, a step is a task like any other, may depend on a delegate's task, and anyone can read it. Then the owner's question: "Because `"self"` is stored as the filer's worker id with status `queued`, the two runners can race on the same rows." Measured on `main` (below), one runner is less code: the board already runs a worker's own step through its task entry, and a conversation already hears a filed task's end. A fence would be one more stored mark saying who runs a row, the shape ER-3 and ER-5 remove |
| **Locks in** | A worker's own steps show on the board a person reads, under their parent. `"self"` is only an input word: it is stored as the filer's worker id. The dispatcher claims a `"self"` step once its `deps` end and runs it through `onTaskReceived`, in a request of its own. When the last open `"self"` task a turn filed ends, the filer is woken: a task filer by its children hold's release (FIX-3301), a conversation with no parent task by `onTaskSettled`'s `wake-turn` arm, always on for `"self"`. The woken turn answers with the steps' endings. A turn woken by its own steps may file more for `"self"` at most `MAX_ANSWERS_AGAIN` times in a row, counted on the session |

**The evidence (`main`, 2026-12-17).**

| | Option A: one runner (chosen) | Option B: keep the drain, fence it |
|---|---|---|
| `plan.ts` (517 lines) | The ledger, its board, request state and drain go (lines 66 to 445); the answer-again step (446 to 517) stays, on its own | All kept, rewired from the plan ledger onto the main collection |
| Its importers | Ten Workforce source files drop their plan hooks (`board.ts`, `held-task.ts`, `refused-session.ts`, `session-board.ts`, `task-admission.ts`, `task-entry.ts`, `task-progress.ts`, `task-settled.ts`, `messages/midway-question.ts`, `workers/conversation-board-view.ts`) | All ten kept |
| New code | The `wake-turn` arm always on for a `"self"` task's last ending (`task-settled.ts:382`, `:401`); a per-session answer count | A stored fence on each inline row, and a dispatcher filter that reads it |
| Runners on one collection | One | Two, kept apart by the fence |
| A parentless conversation | Woken by `onTaskSettled`, as it is for a delegate's task today | Answered inside its request, as today |
| Cost | Each step is a claimed request, and the answer comes a turn later | As today: steps run inside the filing request |

![D2 trade-off: steps as tasks for self, run by the board's one dispatcher, chosen, beside the plan ledger or a fenced inline drain; decided by how many runners watch one board; the price is a claimed request per step and an answer a turn later](figures/d2-steps-for-self.svg)

It comes down to the runners: two loops on one board need a fence, and one doesn't.

## Decided, not asked

- **The children hold is FIX-3301's**, defined and written there. This changes only how its writer
  finds the children: by `parent`.
- **A parent ends after its children.** Completing with a child open is declined, `children-open`
  (the collection's decline, as `not-running` is); the turn waits on the children hold or cancels
  them. *Built:* the decline names no child; a turn never meets it, since its end parks the task on
  the children hold, so only a direct `complete` call reads it.
- **Until FIX-3306's paging lands, nothing on the dispatch path lists the whole board.** The
  filer's wake and `under` read the `parent` index (ER-8); an implementation PR that adds a whole-board list there
  is sent back. *Built:* a task filer's wake is the children hold's release, and `under` reads the
  index, one read per task that has children. A conversation's steps have no parent to index, so
  its wake filters the session's own board, which the same notice entry has already read whole to
  free its session (`wakeIfStartable`): no new store read. It moves onto FIX-3306's open-status
  index with the rest of that entry.
- **`parent` is set at filing and fixed.** A task filed from a task turn gets that task as its
  parent unless it names another on the same board.
- **Depth and breadth limits stay FIX-2947's**, on the row. This writes `parent` beside them.
- **Stored rows with the old links are abandoned** (BP-034, before 1.0). *Built:* not refused by
  name. A stored `filedByTask` or piece mark is read by nothing: such a row is a task with no
  parent, its pieces unlinked from it. A refusal would need a reader of the retired field on every
  load, to say no to a shape nothing writes.

## Considered and dropped

| Alternative | Why not |
|---|---|
| `under` returns direct children only | An app would walk the tree itself, five calls for what one read answers |
| Hide `"self"` tasks from the person's board view | A filter in every view; a view may fold them under the parent instead |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach, with one departure (D1).** Run over the set.

1. **Reuse:** FIX-2532's indexes; the task entry (`onTaskReceived`) and the `wake-turn` arm for `"self"`.
2. **Prior art:** issue trackers keep a parent field and a flat id (Linear, GitHub sub-issues).
3. **Other shapes:** a key that spells the tree (D1, dropped).
4. **New factors:** FIX-2947 is still in spec review; this lands after its implementation.
5. **Necessity:** three links already disagree on which sub-tasks a parent has.
6. **Ergonomics:** `"self"` reads naturally; it is stored resolved.
7. **Concerns:** none open.

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. The issue's key layout was weighed against lookup
  by id (D1).
- **Owner's review of #6619 (2026-12-17).** `"me"` became `"self"` (owner). The two runners: the
  owner left A or B to the engineer, whichever is simpler against the code; A, by the table in D2.
- **Built (2026-12-18).** What the build settled that the spec left open, or changed:
  - **The tree read is one index read per task with children**, not one per level: the store's
    index read takes one value. A tree of five levels and ten parents is ten reads. D1's "what
    would change my mind" stands.
  - **A task's children are filed by its own turns** (review of #6641). On Workforce's board a
    task runs in a session of its own and waits on that session's board only, so a filing that
    names a task on the filer's own board as `parent` is refused `parent_files_its_own`: the
    parent would never see the child end, its end would be declined `children-open`, and it would
    be left running. A task's own turns still file under it, unnamed. Refusing was smaller than
    teaching the children hold and its release to watch a second board.
  - **The cascade owes for a task that ran** (`run` set), as it owed on the piece marks: only a
    run files under a task (the refusal above), so a task filed and cancelled before it ran has
    nothing under it.
  - **Steps that end together wake the conversation once** (review of #6641). A step whose notice
    the conversation hasn't handled yet counts as open; the notices run one at a time, so only
    the last one handled wakes the turn, and the self-step limit counts one wake per round.
  - **`"self"` is offered only on a flow that takes tasks** (its task entry runs the step); on any
    other flow the filing is refused `step_from_its_own_turn`, as a public action's is. A step
    runs in a session of its own: `session: "ongoing"` is refused `step_session_ongoing`.
  - **A step's assignee stays on the worker**, and a delegate's off it: either move is refused
    `step_and_task_filed_apart`.
  - **`planned` keeps its name**, as the flow's wrap of a turn with its answer-again step; with no
    source it returns the turn itself.
  - **A filing's read of a busy dependency.** Steps now run as they are filed, so a step's
    dependency read raced the run that had just started its sibling, and lost every retry:
    the engine's same-value write chased a row another request kept writing. A same-value write
    against the row the store just answered is now no conflict (engine, `resource-cas.ts`).

**Open: none.**
