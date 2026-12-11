# FIX-3134 · Decisions

[Spec](SPEC.md) · **Decisions**

Two engineering calls inside the epic's direction (epic-em); neither goes to the owner. The
epic's rules bind this spec: [D2](../../epics/FIX-3130/DECISIONS.md#d2) (a capability fills only a
block whose own `uses` lists it and that declares the point), ER-2 (placement and order are
FIX-3133's), ER-4 (the answer points live in core).

## The tree

```mermaid
flowchart TD
  E["FIX-3134"] --> D1["D1 · each preset of a fill-carrying capability lands on one block"]
  D1 -.->|"rejected"| X1["agent-run gets a copy; the generator keeps capture on"]
  E --> D2["D2 · capture on by default; a hand-placed one with no declaring block is refused"]
  D2 -.->|"rejected"| X2["capture opt-in; hand-built flows unchanged"]
```

<a name="d1"></a>
## D1 · On the agent flow, each preset of a fill-carrying capability lands on exactly one block

| | |
|---|---|
| **Instead of** | Passing `agent-run` a copy with its generator presets off, and leaving the generator's copy whole, capture included |
| **Because** | "Fills once" in epic D2 is dedup on one block, not across blocks. With capture on both copies, the generator holds a fill for a point it doesn't declare, and FIX-3133 refuses that at build (its leg c). The split is the placement that builds, and it runs each fill once. `agent-run` keeps FIX-2088's rescue on the point through FIX-3133's `rescue` option, which takes `.rescue()`'s own handlers ([FIX-3133 D2](../FIX-3133/DECISIONS.md#d2)) |
| **Locks in** | The internal helper (`@flow-state-dev/core/internal`) is the one writer of both copies: the generator's with every preset carrying `hooks` off, `agent-run`'s with every preset carrying context, tools or history off. The answering generators declare no answer point; `agent-run` declares both. A fill-carrying capability with context or tools outside a preset is refused by name on `agent-run` (epic D2) |

**What would change my mind:** an answering generator that must declare an answer point itself.
Then capture moves to it and `agent-run`'s copy goes.

![D1: chosen, every preset on one block, beside agent-run getting a copy while the generator keeps capture on. Decides it: no fill sits on a block that doesn't declare its point; the other way is refused at build. Tie: the app lists memory once either way. Price: two .with() copies per capability. Locks in the split helper as the one writer. Flips if a generator must declare the point](figures/d1-one-block-per-preset.svg)

It comes down to a fill on a block that doesn't declare it: the other way doesn't build.

<a name="d2"></a>
## D2 · `capture` is on by default; a hand-placed capability with no declaring block is refused

| | |
|---|---|
| **Instead of** | Capture opt-in (`.with({ capture: true })`), so a hand-built flow that puts memory on its generator builds unchanged |
| **Because** | The epic promises `.with({ capture: false })` as the opt-out. Today a memory with no capture is documented as silently empty (`reference/workforce.md`: "it stays empty"); a refusal turns that into a build error naming memory and `answerCompleted` |
| **Locks in** | Hand-built flows list the capability twice: the declaring block with generator presets off, the generator with `capture: false`. In the repo: Kitchen Sink's chat. `createMemoryCapability` gains no `capture` preset, so a read-only memory places anywhere |

**What would change my mind:** hand-built placements outnumbering the agent flow's. Then epic D2's
named opt-in, never an inert fill.

![D2: chosen, capture on by default with a refusal for a hand placement, beside capture opt-in. Decides it: a forgotten write half becomes a build error instead of silent empty memory. Workforce apps list memory once. Price: hand-built flows list it twice. Locks in the default set; flips if hand placements outnumber the agent flow's](figures/d2-on-by-default.svg)

It comes down to a forgotten write half: opt-in keeps today's silent empty memory.

## Decided, not asked

- **One declaring block per answer point.** Agent flow, both turns (`agentWorkerTurn` serves the
  `agent` and coordinator flows): `agent-run` declares `answerStarted` where `.tap(beforeAnswer)`
  is today (`agent-worker-flow.ts:1360`, after the default summary's fold) and `answerCompleted`
  where `.sideChain(afterAnswer)` is (:1380). Each answer fires them, planned steps and answer-again
  included, as today. Kitchen Sink: `run` declares `answerCompleted` only; nothing there fills
  `answerStarted`, so it isn't declared. No generator declares either.
- **The points.** `answerStarted`: waits; a failure fails the step (`beforeAnswer`'s); input the
  turn's input, `z.unknown()`, since it differs per flow. `answerCompleted`: alongside; input the
  answer text, a string (`afterAnswer`'s). FIX-2088's split is kept: `agent-run` keeps its
  `agent-after-answer-rescue` on the point, through `.hook()`'s `rescue` option (FIX-3133 D2).
- **`hooks` on the agent flow's options** is `agent-run`'s block config (epic D4's door), so
  `workforce({ agent })` and `coordinator.agent` take it too.
- **Your own steps stay steps.** Kitchen Sink's other side chains stay on the sequencer it owns.
- **Workforce's default summary keeps `.tapIf(on, fold)`**: hooks carry no condition, and the
  per-worker off switch needs one. An app's own summary goes in `agent.uses` with
  `hooks: { answerStarted: [earlier.fold] }` on the agent option, and the default steps aside as
  today. The history summary gains no preset.
- **Refusals.** `afterAnswer` and `beforeAnswer` are refused by name at run time wherever the
  agent options go, naming the `hooks` key (ER-6). Not through a `?: never` type field: that keeps
  the names declared, and the closure's row-6 probe reads a declared name as present. Selecting at
  runtime a preset whose `hooks` are on, such as a worker file picking `capture`, is refused by
  name where dynamic `uses` resolves; this issue builds that refusal (epic ER-2). A capability
  that only defines such a preset is not refused. The summary's error names
  `hooks: { answerStarted: [earlier.fold] }` on the agent option.
- **Memory's build order** (capture needs the capability's resources, the preset needs capture) is the implementer's call.
- **Teammates' host.** On `main` at 9745fb55 it is `labs/teammates/host.mts:123-124`; FIX-3025's
  split has no issue, branch or PR yet. The implementation PR edits the host wherever `main` has
  it when the PR opens; if a split PR is open then, it waits for that merge and rebases. Never
  both copies. `goals/teammates-lab/a-worker-talks-to-another-while-you-talk/run.mts:142-143`
  patches the host by pattern and moves with it.

## Considered and dropped

- **A public split helper for hand-built flows.** Epic D2 keeps it internal; it is the opt-in
  that D2's trigger would bring.
- **A separate capture capability** (`mem.captureCapability`). Today's two halves, renamed.
- **Moving Kitchen Sink's other side chains to hooks.** Two ways to run your own step.
- **A `fold` preset on the history summary.** Nothing in the repo would use it and the epic
  didn't ask for it; `hooks.answerStarted` on the agent option already places an app's fold.

## Open, and settled

**Open: none.** No POC: every premise is an anchor re-read on `main` at 9745fb55. No counted
facts rest here; the attach count is the closure's.

## Analysis

Run by epic-agent over the whole spec set (spec-set member rule); not run here.

## How it got here

- **Draft** — memory's two halves framed as one capability through FIX-3133's capability door;
  each fill-carrying preset lands on one block, `agent-run` the one declaring block on the agent
  flow; built on epic D2, ER-2 and ER-4 at 9745fb55.
- **Spec set (Dec 7)** — the EM's rulings over the set: the `fold` preset dropped, D1's strict
  refusal and `.rescue()` support stated as settled, the old options refused at run time, and the
  runtime-preset refusal built here.
