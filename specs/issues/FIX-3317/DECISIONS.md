# FIX-3317 · Decisions

[Spec](SPEC.md) · **Decisions**

Two calls about the QA run. What it runs, and that a finding blocks this issue, are the closure rule's
([orchestration](../../../docs/contributing/orchestration.md#the-closure-issue-every-epic-ends-in-qa)).

## The tree

```mermaid
flowchart TD
  I["FIX-3317"] --> D1["D1 · a sealed pool FIX-3299 never saw"]
  D1 -.->|"rejected"| X1["reuse FIX-3299's pool · tuned against by every child"]
  I --> D2["D2 · leg b's fixture lives in goals"]
  D2 -.->|"rejected"| X2["a fixture under the spec's poc · stops running at the wrap"]
```

Solid edges are what you sign. Dashed edges lost, and the label says why.

<a name="d1"></a>
## D1 · Leg a runs a sealed pool FIX-3299 never saw

| | |
|---|---|
| **Instead of** | Re-running FIX-3299's pool for leg a, or the owner's transcripts, which did not arrive |
| **Because** | Every API child keeps FIX-3299's check green, and its prompts are tuned against that pool for weeks. A pool the prompts were tuned on proves the tuning, not the goal; the epic's anti-game row forbids it. The closure writes its own pool, from the same three cases (a fact, copy, a preference only the person holds) plus a quick fact for the ask, and no child runs it before the closure does |
| **Locks in** | Two pools, kept apart: the closure's lives with its goal, written when this issue's implementation starts, not before. If transcripts arrive, their requests go to this pool, not FIX-3299's. Sealed means written last and never run by a child; it sits under `goals/`, readable by anyone. Once leg a has run, it is no longer held out: later prompt tuning needs a fresh pool. Amends the epic's *Input* row, which named the transcripts |

![D1 trade-off: a sealed pool FIX-3299 never saw, chosen, beside re-running FIX-3299's pool; decided by whether the prompts were tuned on it; the price is two pools to write and keep apart](figures/d1-sealed-pool.svg)

It comes down to tuning: a pool the prompts were tuned on proves the tuning. Both pools:
[epic, verification pools](../../epics/FIX-3298/DECISIONS.md#verification-pools).

<a name="d2"></a>
## D2 · Leg b's fixture lives in `goals/`, where it keeps running

| | |
|---|---|
| **Instead of** | Keeping it under this spec's `poc/`, as a retained experiment |
| **Because** | Leg b exists to stop the old plumbing coming back with the next worker. That needs it to run after the wrap, in the suites that run, and the closure rule commits the end-to-end checks where they keep running. FIX-3303's goal check already runs a worker on the declared entries; leg b adds its split and ask steps there, so one fixture is kept, not two (set review) |
| **Locks in** | A later change to the task API breaks this fixture, on purpose. Whoever changes the API updates it in the same PR |

![D2 trade-off: the fixture in goals, chosen, beside under the spec's poc; decided by whether it runs after the wrap; the price is a fixture every later API change must update](figures/d2-fixture-in-goals.svg)

It comes down to the wrap: a fixture under `poc/` stops running there.

## Decided, not asked

- **One commit.** Every check runs on one `main` commit after the last other child merges; a check
  made stale by another epic is updated and re-graded in the run, a real regression is filed.
- **Packed Teammates, installed outside the workspace**, as the epic's goal names.
- **Leg b is written from the recipes' use cases** (1 to 6, and 11) in the API the amended ER-2,
  ER-6 and ER-7 and the member specs fix, never the recipes' spellings (`defineBoard`, `boards()`
  are rejected). Public exports only, written before the children land, compiled once they have.
- **FIX-3306 deferred** leaves journey 4's 10,000-task step out, with the deferral quoted.

## Considered and dropped

| Alternative | Why not |
|---|---|
| A closure that only re-runs the children's checks | Item 3 alone; the seams go unwalked |
| A browser-only leg a | The board and the Inbox are read through the public client too; the lab's harness already does both |

## Analysis

2026-12-17 · watermark 2026-12-17 · **Right approach.** Run over the set.

1. **Reuse:** the lab's harness and the children's checks.
2. **Prior art:** a release's acceptance run on one build.
3. **Other shapes:** reusing FIX-3299's pool (D1, dropped).
4. **New factors:** the transcripts did not arrive.
5. **Necessity:** required by the closure rule.
6. **Ergonomics:** n/a.
7. **Concerns:** FIX-3309's side of the ask seam may land after this; the sweep says so if it has not.

## How it got here

- **Drafted (2026-12-17)** with the spec set, as the QA plan, reviewed while the children build.

**Open: none.**
