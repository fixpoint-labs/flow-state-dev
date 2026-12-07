# FIX-3134 · Capabilities carry hook fills: memory capture moves into the memory capability

**Spec** · [Decisions](DECISIONS.md)

## Five people, before and after

| Someone who… | Today | After |
|---|---|---|
| **gives Workforce workers memory** (Teammates, the devteam) | Lists `mem.capability` in `agent.uses` and `mem.captureFromItems` in `agent.afterAnswer`. Forget the second and memory stays empty, silently | Lists `mem.capability` once. It reads and records. `.with({ capture: false })` turns the write half off |
| **hand-builds a flow with memory** (Kitchen Sink's chat) | The capability on the generator, `.sideChain(mem.captureFromItems)` on the sequencer | The sequencer declares `answerCompleted` and lists memory there; the generator lists it with `capture: false`. Leaving either out is a build error naming memory and the point ([D2](DECISIONS.md#d2)) |
| **brings its own history summary to Workforce** | `uses: [earlier.capability]` and `beforeAnswer: earlier.fold` | `uses: [earlier.capability]` and `hooks: { answerStarted: [earlier.fold] }` |
| **titles a session after each answer** (Claude Code-style lab, agent and coordinator) | `afterAnswer: titler()` | `hooks: { answerCompleted: [titler()] }` |
| **still passes `afterAnswer` or `beforeAnswer`** | It works | Refused at build, naming `hooks.answerCompleted` or `hooks.answerStarted` |

## The goal, and how we'll know it's met

**Memory is one capability in Teammates, the devteam and Kitchen Sink: listed once, it reads and
records through an answer point declared on one block per flow, and `afterAnswer` and
`beforeAnswer` are gone.**

| Is it the right goal? | |
|---|---|
| **The real need** | "Memory capture is wired separately from memory in every app" (FIX-3134). The epic's: "an app wires capture beside the capability" is a *not done* |
| **Smaller, and rejected** | "A preset can carry `hooks`." Ships the door with no user, and every app keeps its second half: two ways to attach |
| **Not done if** | An app still names `captureFromItems` or `afterAnswer` · a capture runs twice in one answer · `capture: false` still records · the lab's titler or the history summary still needs a deleted option · a hand-placed memory with no declaring block builds |

```mermaid
flowchart LR
  H["Teammates, devteam, Kitchen Sink · real model"] --> T1["session 1 · tell it a random code"]
  T1 --> T2["session 2, same user · ask for the code"]
  T2 -->|"recalled · memory listed once · one capture per answer"| P["PASS"]
  C["control · mem.capability.with capture false"] -.-> T1
  T2 -.->|"under the control"| F["must FAIL · not recalled"]
```

A second session can only know the code if the capability's own fill recorded it.

| How we verify | |
|---|---|
| **Goal check** | `goals/memory/capture-rides-the-capability/`, on the goal DSL, one leg per app, `fsdev run` on each app's real host, `openai/gpt-6-luna` |
| **Signal** | `a:recalled`: session 2's answer holds session 1's code, per app. `b:once`: the memory observer runs once per answer. `c:listed-once`: a source check finds memory once in each app's `uses` and no `captureFromItems`, `afterAnswer` or `beforeAnswer` outside the refusal and its test. `d:titled`: the lab's agent and coordinator sessions get a title after turn one |
| **Input** | A code chosen at random per run |
| **Anti-game** | Read session 2's answer, never the memory store or the fill's output |
| **Control that must fail** | `GOAL_CONTROL=no-capture` (`.with({ capture: false })` in each app) FAILs `a`. `GOAL_CONTROL=double` (Kitchen Sink keeps its side chain too) FAILs `b`. Today's `main` FAILs `c` |

## What changes

![Today: memory in agent.uses and its capture in agent.afterAnswer. After: memory listed once; the generator gets it with capture off, agent-run, which declares both answer points, with context and tools off, and capture fills answerCompleted there](figures/what-changes.svg)

One listing reaches two blocks; each preset lands on exactly one, so each fill runs once.

```diff
 // labs/teammates/host.mts (wherever main has it: see the seam below)
   uses: [mem.capability.with({ recall: false, connect: false, semantic: true, episodic: true }), reviewers.capability],
-  afterAnswer: mem.captureFromItems,

 // labs/claude-code-style/host.mts, agent and coordinator.agent
-  afterAnswer: titler(),
+  hooks: { answerCompleted: [titler()] },

 // apps/kitchen-sink/flows/chat-agent/run/run.ts
-export const runSequencer = sequencer({ name: "run", inputSchema })
+export const runSequencer = sequencer({ name: "run", inputSchema,
+    uses: [mem.capability.with({ digest: false, working: false, recall: false })] })
   …
   .step(thinkingStyleRouter)
+  .hook(answerCompleted)
-  .sideChain(mem.captureFromItems)
 // …/assistant/assistant.ts
-  uses: [mem.capability, featuresCapability, analystPerspective.capability],
+  uses: [mem.capability.with({ capture: false }), featuresCapability, analystPerspective.capability],
```

The devteam drops `afterAnswer` and passes `capture: false` when its option is off. `system()`'s
capability gains a default-on `capture` preset; `createMemoryCapability` and the history summary
gain nothing.

**Docs:** changesets for core (`hooks` in a preset, the answer points, the summary error's new
text), memory (`capture` preset) and workforce (`hooks`; `afterAnswer` and `beforeAnswer`
removed). At release, update *Workforce* (memory section), the Workforce, Capabilities, Memory
and Utility blocks references, and *Memory*. No new page; the hooks story is FIX-3133's.
Contributor docs in the PR: the answer points' rows in `docs/architecture/hooks.md`,
`docs/architecture/workforce-default-worker-flow.md`, a link from `capabilities.md` to the hooks
doc, and `labs/teammates/README.md`.

## How a capability's fill reaches its point

```mermaid
flowchart LR
  A["agent.uses · memory, listed once"] --> S["internal split · core/internal"]
  S -->|"capture off"| G["the answering generator · declares no point"]
  S -->|"digest, working, recall, connect off"| R["agent-run · declares answerStarted and answerCompleted"]
  R -->|"its own uses lists memory"| C["capture fills answerCompleted, once per answer"]
```

The split is the only writer of either copy, so "once per answer" has one place to hold.

## What stays as it is

- `mem.capture` and `mem.captureFromItems` as blocks, for a flow's own steps.
- Kitchen Sink's own side chains (`autoTitle`, `biasCheck`, the perspective capture): a hook fills someone else's point.
- Workforce's default history summary and its per-worker off switch.
- The FIX-2088 split: a failed capture never fails a conversation turn, and fails a task attempt only when the result goes to its filer.

## What's already here, and the debt

| Already here | What this does with it |
|---|---|
| **The job: run a block after the agent answers** | Two ways: `afterAnswer` / `beforeAnswer` (`workforce/src/agent-worker-flow.ts:381`, :404) and a sequencer's own `.sideChain`. After, hooks reach a block you don't own; `.sideChain` stays for your own. Searched `mechanisms.yaml`, and `afterAnswer`, `beforeAnswer`, `captureFromItems`, `.fold` across `packages/`, `labs/`, `apps/`, `goals/` |
| Workforce's `afterAnswer` / `beforeAnswer`, epic inventory row 6 | **Replaced** by `answerCompleted` / `answerStarted` and the `hooks` option, then refused by name |
| Capability presets ([epic row 10](../../epics/FIX-3130/SPEC.md#whats-already-here-and-the-debt)) | **Extended**: a preset carries `hooks` beside `tools` and `context` |
| The sequencer guard on context and tools (`core/src/capability/merge.ts:559-630`) | **Kept**: the split switches those presets off rather than relaxing it ([epic D2](../../epics/FIX-3130/DECISIONS.md#d2)) |
| [FIX-2088 D1 and its amendment](../FIX-2088/DECISIONS.md#d1-amendment), the after-answer failure split (`agent-worker-flow.ts:246`) | **Kept**, on the declared point |
| [FIX-1613, decided by the owner](../FIX-1613/DECISIONS.md#decided-by-jake) and [D3](../FIX-1613/DECISIONS.md#d3): a capability and a fold step run before the answer (`core/src/utility/history-summary.ts:1-21`) | **Kept**: the fold step stays a block the app places. On Workforce it goes on `hooks.answerStarted`, still run at the start of the turn, and the summary's error text says so |
| [FIX-435](https://linear.app/fixpoint-labs/issue/FIX-435), `createMemoryCapability` read-only beside `system()` | **Kept**: only `system()`'s capability captures |

| Adds | Existing piece considered | How composed |
|---|---|---|
| `answerStarted`, `answerCompleted` in `core/src/hooks/points.ts` | `.tap(beforeAnswer)` and `.sideChain(afterAnswer)` on `agent-run` | **Replaces** them at the same two places ([epic ER-4](../../epics/FIX-3130/DECISIONS.md#who-owns-what)) |
| The capability source in the fill resolver | Preset merge and `.with()` (`capability/define-capability.ts:142`) | **Extended**: FIX-3133's resolver, ER-2's order |
| The internal split helper | `.with()` keeps the base identity, so resources install once | **Composed** from two `.with()` calls; never published |
| A `capture` preset | `mem.captureFromItems` | **Composed**: one existing block on one point |
| `hooks` on the agent flow's options | Epic D4's factory-option door | **Forwards** to `agent-run`'s block config |
| The runtime-preset refusal | Dynamic `uses` resolution (`workforce/src/worker-capabilities.ts:481`) | **Extended**: selecting a preset whose `hooks` are on is refused by name there ([epic ER-2](../../epics/FIX-3130/DECISIONS.md#who-owns-what)) |

| The debt | |
|---|---|
| **Removes** | `afterAnswer`, `beforeAnswer`, `afterAnswerStep`'s option path, six fillers' second half, the summary error's pointer to a deleted option |
| **Adds** | Hand-built flows list a fill-carrying capability twice, by hand. Accepted under epic D2, which names its trigger |
| **Leaves** | Thought Fabric's perspective system has the same two halves (`perspectiveSystem().capture`), gated by mode in Kitchen Sink; hooks carry no condition. No issue filed: epic-agent decides |

**Net: down.** Two options and six hand-wired second halves go; one preset field, two points,
an internal helper and one refusal come.

## Sign off

**[The goal](#the-goal-and-how-well-know-its-met), at that size:** memory listed once in three
apps, and both answer options gone. If wrong: memory keeps two halves in hand-built flows.

**[The debt](#whats-already-here-and-the-debt), net down:** two options and six second halves
out; a preset field, two points and a helper in. If wrong: hand-built flows find the double listing worse than the side chain.

**Not put to you.** Engineering calls inside the epic's direction:
[D1](DECISIONS.md#d1) each preset on one block · [D2](DECISIONS.md#d2) capture is on by
default, so a hand-placed memory with no declaring block is refused.

**Open: none.**

Feature · core, memory, workforce, shift-manager, kitchen-sink, two labs, goals · medium · child of FIX-3130 · blocked by FIX-3133
