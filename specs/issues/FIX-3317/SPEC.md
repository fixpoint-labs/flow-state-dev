# FIX-3317 · Closure: a worker files a task, and asks you only what no one else can answer

**Spec** · [Decisions](DECISIONS.md)

## The QA plan, by team

The epic's five teams, and the check in this plan that walks each one's *after*
([epic](../../epics/FIX-3298/SPEC.md#five-teams-before-and-after)).

| A team that… | What it must see after | Walked by |
|---|---|---|
| **uses Teammates in its one long session** | Work a teammate can do as a task; a quick fact as an `askSession` on the pair's message board; the person asked only what no one else can answer | Leg a, the epic's goal check |
| **writes a worker's prompt** | Three verbs, one meaning each; `tell` with no reply | Leg a, and leg b's prompts |
| **writes a custom worker flow** | Three declared entries; nothing spread; a delegator with no taker refused | Leg b |
| **shows tasks in an app** | One stored status, the holds for why, `listTasks({ under })`, open tasks loaded | Journey 4 |
| **maintains orchestration and Workforce** | One `parent`; your own steps as tasks for `"self"`; no removed name in `packages/*/src` | Journey 5 |

## The goal, and how we'll know it's met

**On one `main` commit after every other child merges, the epic's goal holds the way a person and an
app author meet it: in packed Teammates on a real model, work goes out as tasks and the person is asked
only what no one else can answer; and a worker written on the smaller API alone files, takes, splits,
hears and asks.**

| Is it the right goal? | |
|---|---|
| **The real need** | The epic's wrap condition: its goal, proved on the assembled set ([orchestration](../../../docs/contributing/orchestration.md#the-closure-issue-every-epic-ends-in-qa)) |
| **Smaller, and rejected** | "Every child's goal check is green." Each passes alone; the seams between them are exactly what none of them walks |
| **Bigger, and not this issue's** | FIX-3307's workstreams on the ask: FIX-3307's own closure |
| **Not done if** | A check ran on a different commit than the others · leg a's requests are ones a prompt was tuned on · a check passes on a mocked model · a finding is deferred instead of fixed or closed with a reason |

```mermaid
flowchart LR
  A["packed Teammates · a real model · one main commit"] --> L1["leg a · a sealed pool of requests"]
  A --> L2["leg b · a fixture worker on the smaller API"]
  L1 --> R["the board, the Inbox and each session · as the person sees them"]
  L2 --> R
  R -->|"tasks, not asks · the fixture files, splits, hears and asks"| P["PASS · the epic wraps"]
  C["control · today's main"] -.-> L1
  L1 -.->|"under the control"| F["must FAIL · asks and messages"]
```

Leg a is the behaviour Jake saw; leg b keeps it from coming back with the next worker.

| How we verify | |
|---|---|
| **Goal check** | Leg a **extends** FIX-3299's `goals/teammates-lab/files-work-a-teammate-can-do/` with the quick-fact steps and the closure's sealed pool. Leg b **extends** FIX-3303's `goals/workforce-workers/a-worker-declares-its-entry-points/` with the split and ask steps. A real model, packed Teammates installed outside the workspace, on one `main` commit; the verdict is the closure PR's QA report |
| **Signal** | Leg a: each teammate request is one task on that teammate, with no ask to the person and no tell carrying it; each quick fact is one `askSession` to the teammate, on the pair's message board, and neither long session gains the exchange; each person-only request is one Inbox ask. Leg b: the fixture, written from the recipes' use cases (1 to 6, and 11) in the member specs' API, compiles against public exports, files, takes, splits and hears tasks, asks the person once with a task and once with none (`askUser`), and asks a teammate once (`askSession`) |
| **Input** | Leg a: a sealed pool the closure writes, never run by FIX-3299 ([D1](DECISIONS.md#d1)). The facts are drawn per run |
| **Anti-game** | Assert on what the person sees: the board, the Inbox, each session's history. Never on a prompt or a tool's text. The fixture is not edited to pass |
| **Control that must fail** | Today's `main`: leg a FAILS *no tell carries it* (the chief of staff messages researcher, `chief-of-staff/WORKER.md:37`); leg b does not compile |

## The rest of the plan

1. **Journey 4, an app showing tasks:** the kitchen-sink's task view on a three-level tree with one
   task waiting on the person, one on a teammate and one on its children. It shows the stored status
   with no mapping, "on you" only for the first, and the tree from `listTasks({ under })`. A board
   with 10,000 finished tasks loads its open ones.
2. **Journey 5, a maintainer:** the removed names (`defineSessionBoard`, `holdTaskForUser`, the
   `suspendForUser` tool, `sendMessage`, filing `questions`, `held`, `keptOpenBy`, `filedByTask`,
   `PIECE_OF`, `FILED_MARKER`, the `plan` ledger) are absent from `packages/*/src`, and the vocabulary
   checks pass with the *Tell*, *Ask* and *Message board* entries.
3. **Every child's goal check**, re-run on the same commit, except where leg a or b already walks it.
4. **A gap sweep:** each seam in the [epic's coordination seams](../../epics/FIX-3298/DECISIONS.md#coordination-seams)
   exercised from both sides (FIX-3309's no-task ask among them, where it has landed); the docs the
   set published followed as written; every *not done if* in the epic checked absent; FIX-2860's and
   FIX-3111's repros pass.

A browser check runs here first, and goes to `fsd-qa` over the mailbox only if that fails.

## What stays as it is

- **Each child's own check**, owned by its child. This re-runs them; it doesn't rewrite them.
- **FIX-3307's closure**, which proves the workstream side of the ask.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| FIX-3299's goal check and its harness | **Extends** it for leg a, with a sealed pool beside its own |
| FIX-3303's goal check | **Extends** it for leg b, which keeps running after the wrap ([D2](DECISIONS.md#d2)) |

| Adds | Existing piece considered | How composed |
|---|---|---|
| Steps that cross children, and a sealed pool | FIX-3299's and FIX-3303's goal checks | **Extends** both; no new goal directory |

| The debt | |
|---|---|
| **Removes** | Nothing |
| **Adds** | Steps in two existing goals, and a second request pool |
| **Leaves** | Every finding, filed under the epic and blocking this issue |

**Net: flat.** Two existing checks grow; they are the epic's regression guard.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** the epic's goal on one commit, as a
person and an author meet it. If wrong: an epic that wraps on green children with a broken seam.

**[The debt](#whats-already-here-and-the-debt), net flat.** If wrong: two goals that grow past what one run can keep green.

1. **[D1](DECISIONS.md#d1) · Leg a runs a sealed pool FIX-3299 never saw.** If wrong: two pools to
   write and keep apart.
2. **[D2](DECISIONS.md#d2) · Leg b's fixture lives in `goals/`, in FIX-3303's check, where it keeps running.** If wrong: a
   fixture that breaks with every later API change, by design.

**Open: none.**

Improvement · closure · goals, `teammates` · medium · epic [FIX-3298](../../epics/FIX-3298/SPEC.md)
