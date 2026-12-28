---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
---

A generator's `block_trace` row now always says what the call spent and which model answered (FIX-869). Before, `modelUsage` or `model` was missing for a generator that ran in a sequencer or a router, was called as a tool, or failed after its model had answered. The DevTool's usage totals now include those calls.
