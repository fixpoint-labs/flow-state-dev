# FIX-3308 · Decisions

[Spec](SPEC.md) · **Decisions**

What the config's shape fixes, and what lost. The epic fixed the rest: milestones in key order,
blocks, verdicts as data (ER-1, ER-9).

```mermaid
flowchart TD
  I["FIX-3308"] --> D1["D1 · one milestone input · a judgement out"]
  D1 -.->|"a block that can't run alone"| X1["each block reads session state"]
  I --> D2["D2 · events reach the judge"]
  D2 -.->|"a move with no verdict"| X2["an on map of event to move"]
  I --> D3["D3 · milestones fixed per workstream"]
  D3 -.->|"code no workstream calls"| X3["milestones chosen at open"]
```

Solid edges are what you're signing. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · An act or judge gets one milestone input; a judge returns a verdict and why

| | |
|---|---|
| **Instead of** | Each block reading the workstream session's state itself |
| **Because** | A block that reads the flow's state can only run inside that flow, and only for the flow's current shape. A plain input runs anywhere: a test passes it, and Teammates passes Code Reviewer as the `reviewed` act without it knowing what a workstream session holds |
| **Locks in** | The milestone input: the workstream's name, the milestone, the input it was opened with, the round (counting this one), why it runs (`entered`, the verdict that sent it, or the event that started the turn) and that event's data. An act returns one line for the history; a judge returns `{ verdict, reason }`. Every act and judge any app writes is written to these, so a field added later is additive only |

![D1 trade-off: one milestone input and a judgement out, chosen, beside each block reading the session's state; decided by whether a block runs on its own; the price is that a block sees only what the input carries](figures/d1-block-contract.svg)

It comes down to a block tested alone: one that reads session state can't be.

**What would change my mind:** a judge that needs the workstream's history to decide, such as "has
this head been reviewed before". Then the history joins the input, not the session.

<a name="d2"></a>
## D2 · An outside event never moves a workstream on its own: the milestone's judge reads it

| | |
|---|---|
| **Instead of** | The lab's `on: { "review-comment": { to: "address" } }`, a map from event to move |
| **Because** | A move from a config line has no judge, so "done is a verdict" (ER-3) would need an exception for events, and an outsider's comment could move the workstream (ER-7 forbids it). One path is simpler: an event starts a turn, the current milestone's judge reads it in its input, and its verdict moves the workstream |
| **Locks in** | No `on` and no `opensOn` in the config; both are refused by name, since they are the lab's (BP-034). A workstream author writes the event rule in the judge, so a judge that ignores an event leaves the workstream where it was |

![D2 trade-off: events reach the milestone's judge, chosen, beside an on map of event to move; decided by who can move a workstream; the price is one more case in the judge's code](figures/d2-events-judged.svg)

It comes down to who decides a move: with an `on` map, a config line does, with no verdict.

**What would change my mind:** many workstreams repeating one event rule. Then a shared judge
helper, still a block, not a map.

<a name="d3"></a>
## D3 · Milestones are fixed per workstream; none are chosen at open

| | |
|---|---|
| **Instead of** | Milestones chosen at open from the input, which the issue asked this spec to settle |
| **Because** | The one workstream this epic ships, the Pull Request workstream, runs the same three for every pull request. A pick nobody calls is code to maintain. The routers that run the blocks (FIX-3309, ER-2) must know every block when the flow is built, so even later the choice could only pick among declared milestones |
| **Locks in** | One set per workstream. A workstream whose shape varies is two configs until a use shows otherwise. If a pick comes, it selects declared milestones at open and never changes mid-run (epic D2) |

![D3 trade-off: milestones fixed per workstream, chosen, beside milestones chosen at open; decided by whether any workstream needs it today; the price is a second config for a second shape](figures/d3-no-dynamic.svg)

It comes down to use: no workstream in the epic needs a pick.

**What would change my mind:** a second workstream with a milestone only some runs take, such as
docs review only when a pull request touches `apps/docs`.

## Decided, not asked

- **Every define-time mistake is reported at once**, one error naming each milestone and verdict
  at fault: no milestones; an integer-like milestone name; a move to an unknown milestone; a move
  to a milestone at or before its own with no `maxRounds`; a verdict named `wait` or `ask`, which
  are built in; `verdicts` on a milestone with no judge; a last milestone with no judge, which
  would end the workstream on an act alone. A `maxRounds` below 1 is refused.
- **The convergence point for "a loop has a cap"** is `defineWorkstream`. FIX-3309's flow counts
  rounds against the cap and asks past it; it trusts that every backward move carries one.
- **The verdict type is not named `Verdict`**, so it never shadows orchestration's (ER-9). The
  names beyond `defineWorkstream`, `milestones`, `act`, `judge`, `verdicts` and `maxRounds` are the
  implementer's.
- **The package is created here**, as `@flow-state-dev/workstreams` (FIX-3309's [D1](../FIX-3309/DECISIONS.md#d1)),
  and merges after FIX-3310, so no `Workstream` name means two things on `main` (an epic amendment
  in this PR).
- **No changeset.** The package's first published story is FIX-3309's.

## Considered and dropped

| Alternative | Why not |
|---|---|
| Reuse `goalSeekLoop` with one milestone per pass | It drains a task board between judgements; a milestone's work is any block, not a drain |
| A fluent builder (`workstream().milestone(…)`) | The owner set plain config, not a language (epic, 2026-12-16) |

## Analysis

**2026-12-20 · verdict: right approach, narrowed.** Run inline by the epic agent over the spec set,
with `reuse-review` (no sub-agent dispatch was available). Reuse: the
[Adds table](SPEC.md#whats-already-here-and-the-debt), one new definer. Should it exist: yes, ER-1
needs one model. Other shapes: `goalSeekLoop` reuse, dropped above. Changed: D2 and D3 subtract the
lab's `on` and the asked-for dynamic milestones. Concern: none open.

## Notes from review

Recorded for the implementer, not folded into the design.

- **cursor[bot], #6685:** "You already record a collapse trigger: merge FIX-3308 and FIX-3309 when
  3308 cannot be tested without the flow. For **implementation** simplicity, I'd treat that as the
  default plan unless there is a hard reason to land two direction PRs — one issue / one vertical
  PR reduces ordering mistakes (3310 → {3308,3309} → 3315) without changing architecture."
- **Second look on #6685:** "Folding the definer into 3309 as its first module keeps D1–D3 of 3308
  as decisions on 3309 and removes one serialization point. If the split exists for review size,
  say so in 3308; if not, merge." Answer: the split lets the definer and its table tests build
  beside FIX-3310 rather than after it; epic D1's trigger governs the collapse, and the
  implementer pulls it if this issue's tests can't stand without the flow.

## How it got here

- **2026-12-20** — drafted in the epic's spec set from the lab's `define.ts` and the epic's seeds.
