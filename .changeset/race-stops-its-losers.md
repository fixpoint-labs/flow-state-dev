---
"@flow-state-dev/core": patch
---

`.race()` now stops the blocks that lost (FIX-3400). Once a block wins, `ctx.signal` aborts in every other block of the race and in the blocks and background work it started, so a losing model call or fetch that takes the signal ends instead of running to the end. The winner's own `.sideChain()` work goes on. A loser that throws on the abort shows as failed in the trace; the race still returns the winner's output.

Docs: the Sequencer methods reference's `.race()` entry: what stops when a block wins, and that the step still waits for every started block to settle.
