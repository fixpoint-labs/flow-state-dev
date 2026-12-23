---
"@flow-state-dev/core": patch
"@flow-state-dev/engine": patch
---

A generator's `block_trace` row now always says what the call spent and which model answered (FIX-869).

`modelUsage` and `model` were filled in only for some placements. A generator run as a sequencer step or a router branch had no `model`, one called as another generator's tool had neither, and a generator at an action's root lost both when it failed after the model had answered. All of these rows now carry both fields, so the DevTool's usage totals include generators called as tools and calls that failed. `ctx.request.tokenUsage` is unchanged: it already counted them.

Docs: none.
