# FIX-3308 · Workstream config: milestones of act and judge blocks, verdicts as data

**Spec** · [Decisions](DECISIONS.md)

## Four people, before and after

| Someone who… | Today | After |
|---|---|---|
| **writes work that runs in milestones** | Writes a state machine by hand, or files each step as a task | Writes `defineWorkstream({ name, milestones })`: per milestone an `act` block and a `judge` block, and `verdicts` mapping what the judge said to where it goes |
| **makes a mistake in that config** | Finds it at run time, if a run reaches it | Is refused when the config is defined, with every mistake named: an unknown target, a loop with no `maxRounds`, a last milestone with no judge, a number for a milestone name, a reserved verdict redefined |
| **writes a milestone's work as a sequencer, a generator, or a block that places hooks** | Has no slot for it | Passes that block as `act`. A judge is a block too, so it can be a model call |
| **tests one act or judge on its own** | n/a | Runs it with a plain milestone input, with no workstream session ([D1](DECISIONS.md#d1)) |

## The goal, and how we'll know it's met

**A workstream is written as config of blocks, and a config that could loop without asking, end
without a verdict, or move to a milestone that doesn't exist is refused before anything runs.**

| Is it the right goal? | |
|---|---|
| **The real need** | One model every workstream is written in ([epic](../../epics/FIX-3307/SPEC.md#the-set--as-of-2026-12-17), ER-1) |
| **Smaller, and rejected** | "The lab's `define.ts`, renamed." It accepts `opensOn` and an `on` map, both of which the epic drops (ER-6, [D2](DECISIONS.md#d2)) |
| **Bigger, and not this issue's** | Running a workstream, the progress entry, open by key: FIX-3309. The Pull Request workstream: FIX-3315 |
| **Not done if** | A config whose loop has no `maxRounds` defines · a config whose last milestone has no judge defines · a judge's verdict that isn't in `verdicts` and isn't built in is found only at run time · the verdict type shadows `goalSeekLoop`'s exported `Verdict` (ER-9) |

```mermaid
flowchart LR
  T["a table of configs · good and bad"] --> D["defineWorkstream"]
  D -->|"each good one defines · each bad one throws naming the milestone and the verdict"| P["PASS"]
  B["an act and a judge block"] --> R["run alone on a milestone input"]
  R -->|"the judgement parses"| P
  C["control · the loop check removed"] -.-> D
  D -.->|"under the control"| F["must FAIL · the loop row defines"]
```

The check reads what `defineWorkstream` accepts and refuses, not what a run later does.

**No `goals/` check fits:** this issue ships a definer with no runtime, so its proof is the
package's tests over a table of configs. The runtime goal check is FIX-3309's, which runs these
configs. **Control that must fail:** with the loop check removed, the row *a move back with no
`maxRounds`* defines, and the PR shows that red before the green.

## What changes

```mermaid
flowchart LR
  subgraph Today["today · the lab, PR 6589"]
    L1["phases · opensOn · an on map"] --> L2["checked when defined"]
  end
  subgraph After["after"]
    A1["milestones in key order · act and judge blocks · verdicts"] --> A2["every mistake named at define"]
  end
```

The lab's shape, with the two event routes taken out and *milestone* for *phase*.

```diff
+ import { defineWorkstream } from "@flow-state-dev/workstreams";
+
+ export const pullRequest = defineWorkstream({
+   name: "pull-request",
+   milestones: {
+     reviewed: {
+       act: review,                 // any block: a sequencer, a generator, a hook
+       judge: reviewedJudge,        // returns { verdict, reason }
+       verdicts: { clean: "next", pushed: { to: "reviewed", maxRounds: 3 } },
+     },
+     checksGreen: { judge: checksJudge, verdicts: { green: "next", pushed: { to: "reviewed", maxRounds: 3 } } },
+     merged: { judge: mergedJudge, verdicts: { merged: "done", pushed: { to: "reviewed", maxRounds: 3 } } },
+   },
+ });
```

Built in, never declared: `"next"` and `"done"` as moves; a judge's `wait` (end the turn, a later
event judges again) and `ask` (the person's answer is the verdict); a milestone with no judge
moves `"next"` once its act has run, and one with no act is judged straight away. The last
milestone must have a judge, so `"next"` from it, and so done, is always a verdict.

**Docs:** no page of its own. FIX-3309's changeset carries the shared story ("a workstream is
config of blocks; it is done when a judge says so"), and `defineWorkstream` is in it.

## What stays as it is

- **`goalSeekLoop`** and its `Verdict`. Judge and verdict mean what they mean there (ER-9).
- **The task board.** A workstream is not a task (epic [D2](../../epics/FIX-3307/DECISIONS.md#d2)).
- **Running it.** The flow, the entry and open by key are FIX-3309's.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| The lab's `labs/workstreams/src/workstream/define.ts` on #6589 | **Starting point.** Kept: key order, the integer-key refusal, the loop check. Dropped: `opensOn` (ER-6), `on` ([D2](DECISIONS.md#d2)), *phase* |
| `goalSeekLoop`'s `Verdict` (orchestration) | **Named against.** Not reused: it loops one task-board drain with three fixed decisions, where a milestone's verdicts are the author's |
| `router`, `sequencer`, `BlockDefinition` (core) | **Builds on.** `act` and `judge` are `BlockDefinition`s with the input and output schemas [D1](DECISIONS.md#d1) fixes |
| FIX-2092's `defineWorkflow` (#3970, closed unmerged) | **Superseded**, by epic D2 |
| Anything else that defines milestones | **None.** Searched `milestone`, `phase`, `defineWorkflow`, `verdicts` across `packages/`: only `goalSeekLoop` and the retired `PhaseSpec` family |

| Adds | Existing piece considered | Verdict, and how composed |
|---|---|---|
| `defineWorkstream` and its define-time checks | `goalSeekLoop`; a hand-written machine | **New**, a pure function over a config of `BlockDefinition`s. `goalSeekLoop` is one judge over one drain |
| The milestone input and judgement schemas | `goalSeekLoop`'s judge input | **New**: the judge here reads a milestone and an event, not a drain |

| The debt | |
|---|---|
| **Removes** | Nothing on `main`. The lab's definer stays on #6589, not for merge |
| **Adds** | One definer and two schemas, in the new package FIX-3309 fills |
| **Leaves** | `goalSeekLoop`'s separate judge contract. Two judge shapes for two jobs, named apart |

**Net: flat.** A small definer, with nothing on `main` it replaces.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** config of blocks, and the
mistakes that break a run refused at define. If wrong: a workstream that loops forever or ends
on nobody's verdict, found in production.

**[The debt](#whats-already-here-and-the-debt), net flat:** a definer and two schemas. If wrong:
a second judge contract beside `goalSeekLoop`'s that should have been one.

1. **[D1](DECISIONS.md#d1) · An act or judge gets one milestone input; a judge returns a verdict
   and why.** If wrong: a judge that needs history it can't see. The one to weigh.
2. **[D2](DECISIONS.md#d2) · An outside event never moves a workstream on its own: the
   milestone's judge reads it.** If wrong: the same event rule written in many judges.
3. **[D3](DECISIONS.md#d3) · Milestones are fixed per workstream; none are chosen at open.** If
   wrong: a second workstream config where one could have picked.

**Open: none.**

Feature · new `@flow-state-dev/workstreams` (its first export) · small · epic [FIX-3307](../../epics/FIX-3307/SPEC.md) · merges after FIX-3310 · blocks FIX-3309
