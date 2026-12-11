---
"@flow-state-dev/memory": minor
---

`system()`'s capability records each answer itself, through a default-on `capture` preset (FIX-3134).

- **`capture` fills `answerCompleted`** with `mem.captureFromItems`. List `mem.capability` on the block that declares `answerCompleted` (Workforce's agent flow does) and memory reads and records; no separate capture step.
- **Breaking for hand-built flows:** a block that lists `mem.capability` with capture on and does not declare `answerCompleted` is refused as the flow is built, naming memory and the point. On a generator, list `mem.capability.with({ capture: false })`, and list memory on the sequencer that declares the point with its prompt presets off: `mem.capability.with({ digest: false, working: false, recall: false })`, then `.hook(answerCompleted, { alongside: true })` where `.sideChain(mem.captureFromItems)` was.
- `.with({ capture: false })` turns the write half off. `createMemoryCapability` has no `capture` preset and places on any block. `mem.capture` and `mem.captureFromItems` stay, for a flow's own steps.

Docs: *Memory* and the Memory reference show capture riding the capability, the hand-built flow's two listings, and `capture: false`.
