# FIX-3147 · A hook fill can carry a `when` condition

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After, as recommended |
|---|---|---|
| **fills a point from outside the placer** (a capability preset, a kit or plugin fill) **and wants the fill to run only sometimes** | Can't put a condition on the fill entry. The entry is a plain block | Wraps the fill in a sequencer with `.tapIf(cond, fill)`, about three lines. The placement's other fills still run. No new field |
| **places a point and wants it to run only sometimes** | Writes `.tapIf(cond, h.block)` or `.sideChainIf(...)` | The same. The condition gates every fill of that placement, as it does today |
| **reads a trace where a conditional fill did not run** | n/a | Sees the wrapper's node complete with no child under it. There is no node marked "skipped" |
| **reads the issue's three retirement targets** (Workforce's history-summary fold, Kitchen Sink's perspective capture, two Workforce factory slots) | Each is a conditional step the placer writes | Unchanged. Each condition belongs to the placer ([D1](DECISIONS.md#d1)) |
| **writes a fill for a hook whose fills answer** (`outputSchema`) | No such hook exists in the repo | Unchanged as recommended. If `when` is built, a `when` on such a fill is refused when the flow is built ([D2](DECISIONS.md#d2)) |

The owner decided on Dec 8 that a fill may carry `when`. Since then, hooks became blocks (FIX-3196)
and fills may answer. This spec checks the decision against the code as it is now. Its
recommendation is **not to build `when` now**, and the open fork puts that to the owner. If the
owner still wants it, its shape is settled here, so nothing is re-decided at implementation.

## The goal, and how we'll know it's met

**The author of a fill can make it run only sometimes without the placer's help and without
stopping the placement's other fills, and each hand-placed condition the issue names ends where
its owner can write it.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Anything that should run only sometimes is still placed by hand as a `.tapIf` / `.sideChainIf` step, because 'hooks carry no condition'." ([FIX-3147](https://linear.app/fixpoint-labs/issue/FIX-3147)). FIX-3196 names whose condition it is: "`when` is the filler's condition and `.handler()` is the placer's choice: two authors" ([FIX-3196 → Decided, not asked](../FIX-3196/DECISIONS.md#decided-not-asked)) |
| **Smaller, and rejected** | "Add the field and stop." It would leave the three retirements unexamined, and they are the issue's only evidence of need |
| **Not done if** | A conditional fill stops the placement's other fills · a filler must edit the placer's sequencer to gate its own fill · the three named conditions are left with no reason given · if `when` is built: a false `when` turns into an answer on a hook whose fills answer, or a lifecycle point's fill ignores its `when` |

```mermaid
flowchart LR
  F["one placement · two fills · one from a capability preset"] --> R["a real createFlowState host"]
  R --> P["stored trace items"]
  P -->|"ask runs both · tell skips one, the other runs"| OK["PASS"]
  C["control · the placer gates the placement instead"] -.-> R
  P -.->|"under the control"| X["must FAIL · tell-other-fill-runs"]
```

The check reads which fills left a node in the stored trace. Under the control the placer's
condition stops both fills, and the check must fail.

| How we verify | |
|---|---|
| **Goal check (as recommended)** | [`poc/wrapped-fill/check.mts`](poc/wrapped-fill/check.mts), run on this spec's head ([output](poc/wrapped-fill/OUTPUT.md)). There is no implementation PR if the owner agrees, so this is the check |
| **Signal** | **a** on `ask`, the conditional fill and the other fill both complete under the hook block · **b** on `tell`, the conditional fill has no node, the other fill completes, the request completes · **c** on `tell`, the wrapper's node completes under the hook block |
| **Control that must fail** | `POC_CONTROL=placer`: the condition moves to the placer (`.tapIf(cond, answered.block)`). Must FAIL **`tell-other-fill-runs`** and only that. Seen failing |
| **Only if the open fork goes to build** (no work is planned otherwise) | `goals/hooks/a-fill-runs-only-when/`, the same legs with `{ block, when }` in place of the wrapper, plus a skipped node by name, a lifecycle point's fill, and the D2 refusal. Control `GOAL_CONTROL=ignore-when`: must FAIL `b:conditional-fill-skipped`. The off state (no `when`) is the same run with `when` removed, and must equal today's trace |
| **Anti-game** | Read nodes from stored `block_trace` items, never the resolver's list or a spy on `hook()` |

## What changes

![Where each part of FIX-3147 goes: the when field is recommended not to be built, since a filler wraps its own fill today; the three hand-placed conditions stay, since each is the placer's own; if the owner builds when anyway, its shape is settled](figures/what-changes.svg)

As recommended, no package changes. The three conditions stay where they are, and the hooks
docs gain one paragraph on how a filler gates its own fill.

**A filler that gates its own fill, as recommended (works today):**

```diff
  const perspective = defineCapability({
    name: "perspective",
-   presets: { capture: { hooks: { answerCompleted: [capture] } } },
+   presets: { capture: { hooks: { answerCompleted: [
+     sequencer({ name: "capture-when-ask", inputSchema: z.string() })
+       .tapIf((answer, ctx) => ctx.session.state.mode === "ask", capture),
+   ] } } },
  });
```

**The same, if the owner builds `when`:**

```diff
-   presets: { capture: { hooks: { answerCompleted: [capture] } } },
+   presets: { capture: { hooks: { answerCompleted: [
+     { block: capture, when: (answer, ctx) => ctx.session.state.mode === "ask" },
+   ] } } },
```

**Docs:** as recommended, no package changes and no changeset. User docs have no hooks page yet.
FIX-3196's pending changeset (`.changeset/a-hook-is-placed-as-a-block.md`) makes `/release-docs`
write one; that page gains a short section, "A fill that runs only sometimes", showing the
wrapper. The follow-up that closes this issue adds the same paragraph to
`docs/architecture/hooks.md`, so the release pass finds it. If `when` is built: the same page,
showing `{ block, when }` instead, a changeset on `core` and `engine`, and the glossary's Hook
entry.

## How a condition reaches a fill

```mermaid
flowchart LR
  P["the placer"] -->|"tapIf cond, h.block"| ALL["gates every fill of the placement"]
  F["the filler · block, capability, kit, plugin"] -->|"wraps its fill · tapIf cond, fill"| ONE["gates its own fill only"]
  ALL --> HB["the hook block · hook fill value"]
  ONE --> HB
  HB --> T["trace · fill name n"]
```

There are two authors and each already has a tool. The placer's condition covers the whole
placement. The filler's condition covers only its own fill, and it rides inside the fill block.

## What stays as it is

- Fill entries stay plain blocks in every source: a block's `hooks`, a capability preset, a kit's
  `slots.hooks`, plugin `hooks/` files, `request.hooks` and an entry's `hooks`.
- The hook block's shared fill runner (`runParsed`, which `hook()` uses) and the engine's lifecycle runner, the two places a fill runs. FIX-3196's O1 and O2.
- Workforce's `agent-run` (the fold before `answerStarted.block`), Kitchen Sink's `run` sequencer
  (`.sideChainIf` before `answerCompleted.block`), `definePlanning({ afterPlan })` and
  `fitCheck({ onEvaluationFailed })`.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **Other ways to run a block only sometimes** | `sequencer-dsl` (`.stepIf`, `.tapIf`, `.sideChainIf`, `.branch`), the closest; `capability` (a dynamic `uses` entry, which may not carry fills: `capability/types.ts`, tested in `capability-hooks.test.ts`); `resource` (`reactTo`'s `{ block, when }`); and `when` on `selectModel`, a webhook binding and a `.rescue` entry. Searched `when:`, `If(`, `condition` across `packages/*/src`. **`when` on a fill would be a fifth `when` field** beside `reactTo`, `selectModel`, a webhook binding and `.rescue`, and one more way to gate a block beside the sequencer's conditional verbs. As recommended, this adds none and **reuses** `.tapIf` inside the fill |
| `.tapIf` in a sequencer | **Reused.** A filler's wrapper is one, and the POC shows it on a capability preset fill. A skipped `.tapIf` step runs no child, so the wrapper completes with nothing under it (`core/src/blocks/sequencer.ts`, `tapIf`; the POC's `tell`) |
| Memory's capture fill | **Precedent kept.** It gates inside its own pipeline (`.stepIf` on its evaluator head, `memory/src/memory-system-blocks.ts`) |
| `reactTo`'s `{ block, when }` (`core/src/types/resource-change.ts`) | **Considered.** The closest entry shape if `when` is built. Its predicate differs: `when(change)` reads a resource change, with no `ctx`. A built fill `when` takes the shape, not those semantics |
| [FIX-3196 → Decided, not asked](../FIX-3196/DECISIONS.md#decided-not-asked): "FIX-3147 stays its own issue", and "`when`, if it lands, is checked in `hook()` too" | **Amended in part.** The two-author split stands. A fill also runs in the engine's lifecycle runner (`runObserver`), and the default block calls the shared runner (`runParsed`) without `hook()`, so a built `when` is checked in `runParsed` and `runObserver` |
| [FIX-3196 O1, O2](../FIX-3196/DECISIONS.md#o1) | **Kept.** As recommended, nothing changes. If built, [D2](DECISIONS.md#d2) keeps them unchanged |
| FIX-3134's reason for keeping two conditions off hooks ("hooks carry no condition") | **Superseded in reason, not in outcome.** The two stay off hooks because the condition is the placer's ([D1](DECISIONS.md#d1)) |

| Adds | Existing piece considered | Why it doesn't fit / how composed |
|---|---|---|
| Nothing, as recommended | `.tapIf` inside the fill | Composed: the filler's wrapper is today's sequencer |
| *If built:* `{ block, when }` fill entry | The wrapper; `reactTo`'s entry | A second way to gate a fill beside the wrapper, which stays valid. Matches `reactTo`'s shape |
| *If built:* a `skipped` trace status | A `.tapIf` skip, which writes nothing | New: the only skip the trace would record |

| The debt | |
|---|---|
| **Removes** | Nothing, as recommended. |
| **Adds** | Nothing, as recommended. *If built:* a second way to gate a fill, a fill entry shape read in five sources (a block's `hooks`, a capability preset, a kit or plugin fill, `request.hooks`, an entry's `hooks`) and two run paths, a new trace status and the DevTool's reading of it, and a refusal (D2). Not permanent by design: the wrapper stays valid beside it |
| **Leaves** | Workforce's history summary keeps its fold as a hand-placed step beside the capability that renders it. Accepted: one flow places it ([D1](DECISIONS.md#d1)). No issue filed; it moves when a second flow needs the fold |

**Net: flat as recommended.** Nothing is added or removed. If built: up, by one way to gate a
fill and one trace status, with nothing removed.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** a filler gates its own fill
without the placer, the other fills still run, and the three named conditions end with a reason.
If wrong: we close the issue while a real filler still has to edit someone else's sequencer.

**[The debt](#whats-already-here-and-the-debt), flat as recommended:** nothing added, nothing
removed. If wrong: fillers write the same three-line wrapper in many places, and the trace never
names a skip.

**Open, the one to weigh: [should a fill carry its own `when`?](DECISIONS.md#open)** Recommended:
no, the filler wraps its fill. If wrong: one more release with wrappers in fill code.

1. **[D1](DECISIONS.md#d1) · The issue's three hand-placed conditions stay where they are.** Each
   condition is the placer's. If wrong: the history summary's fold stays hand-placed in Workforce
   when a second flow wants it.
2. **[D2](DECISIONS.md#d2) · Only if `when` is built: a `when` on a fill of a hook whose fills
   answer is refused at build.** If wrong: a filler that must answer only sometimes needs the
   placer to place a `.handler()`.

Feature · `core` + `engine` if built, none as recommended · small (0 or 1 field, 1 trace status, 0 retirements) · no epic (follows FIX-3130, FIX-3196)
