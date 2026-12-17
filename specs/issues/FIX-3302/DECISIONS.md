# FIX-3302 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls. One `parent` and the tree read are the epic's (ER-5) and are not reopened.

## The tree

```mermaid
flowchart TD
  I["FIX-3302"] --> D1["D1 · a flat key, parent indexed"]
  D1 -.->|"rejected"| X1["the key spells the tree · a task found only through its parent"]
  I --> D2["D2 · steps are tasks for self · the answer step waits on them"]
  D2 -.->|"rejected"| X2["keep the plan ledger · lift the cross-ledger refusal"]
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
## D2 · A worker's steps are tasks for `"self"`, and its answer step waits on their ending

| | |
|---|---|
| **Instead of** | Keeping the `plan` ledger and lifting `deps_across_ledgers`, so a step there may depend on a task on the board |
| **Because** | Two ledgers with links across them are two places to read a tree. On one board, a step is a task like any other: it may depend on a delegate's task, and anyone can read it. The plan's answer step survives without a ledger and stays in `planned`: it works the steps its request filed, then answers, up to `MAX_ANSWERS_AGAIN` times, as today, whether the turn is a conversation's (no parent) or a task's. When the filer is a task, the task also waits on its children (FIX-3301's hold) |
| **Locks in** | A worker's own steps show on the board a person reads, under their parent. `"self"` is only an input word: it is stored as the filer's worker id. Each step gets its own model turn in the filing request, as a plan step does today (`plan.ts`: the plan board's one worker is the worker's own turn): `planned` works the open `"self"` tasks its request filed, read by id or by the `parent` index, and a step waiting on a delegate's task parks the drain until it ends, as a `session: "new"` step does today. No claim or dispatch is added, and no turn more than today |

![D2 trade-off: steps as tasks for self on one board, chosen, beside the plan ledger with links across; decided by whether a step can wait on a delegate's task and anyone can read the tree; the price is a worker's steps on the board a person reads](figures/d2-steps-for-self.svg)

It comes down to the cross dependency: on one board it is an ordinary one.

## Decided, not asked

- **The children hold is FIX-3301's**, defined and written there. This changes only how its writer
  finds the children: by `parent`.
- **A parent ends after its children.** Completing with a child open is refused, `children_open`,
  naming them; the turn waits on the children hold or cancels them.
- **Until FIX-3306's paging lands, nothing on the dispatch path lists the whole board.** The drain
  and `under` read the `parent` index (ER-8); an implementation PR that adds a whole-board list there
  is sent back.
- **`parent` is set at filing and fixed.** A task filed from a task turn gets that task as its
  parent unless it names another on the same board.
- **Depth and breadth limits stay FIX-2947's**, on the row. This writes `parent` beside them.
- **Stored rows with the old links are refused by name** (BP-034).

## Considered and dropped

| Alternative | Why not |
|---|---|
| `under` returns direct children only | An app would walk the tree itself, five calls for what one read answers |
| Hide `"self"` tasks from the person's board view | A filter in every view; a view may fold them under the parent instead |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach, with one departure (D1).** Run over the set.

1. **Reuse:** FIX-2532's indexes; the `work` entry for `"self"`.
2. **Prior art:** issue trackers keep a parent field and a flat id (Linear, GitHub sub-issues).
3. **Other shapes:** a key that spells the tree (D1, dropped).
4. **New factors:** FIX-2947 is still in spec review; this lands after its implementation.
5. **Necessity:** three links already disagree on which sub-tasks a parent has.
6. **Ergonomics:** `"self"` reads naturally; it is stored resolved.
7. **Concerns:** none open.

## How it got here

- **Drafted (2026-12-17)** as a spec-set member. The issue's key layout was weighed against lookup
  by id (D1).

**Open: none.**
