---
"@flow-state-dev/workforce": minor
---

Every worker on a flow that carries the routines mixin now holds `listRoutines`, `saveRoutine`, `pauseRoutine` and `deleteRoutine`, whatever its `tools:` line or `mixins:` picks say (FIX-3540). That includes hired and plugin workers on the workforce kit's flows. Before, a worker held them only when its file picked `routines: [tools]` or named them in `tools:`, so most workers told the user they couldn't schedule.

A worker saves, pauses or deletes a routine only on a turn the user's own message started. On any other turn (a task someone filed, an event it was told about, another worker's message, a routine firing) it is offered `listRoutines` alone, and a save, pause or delete called by name is refused with `not_your_turn`. A worker still reaches only the routines that act through it, and the user sees and pauses them in their routine list.

Breaking for worker files: the tools are no longer catalog entries, so on the kit's agent and coordinator flows a `tools:` line that names one is refused when the worker is minted, as any unknown tool is. Drop those names. To keep the tools from a flow's workers, install the mixin with `createRoutinesMixin(installation).with({ tools: false })`. The roster's `managesRoutines` now follows the flow, and is false for a coordinator on `round-robin` or `everyone` routing. A coordinator's `routines: true` actions are a request of the caller's own, so their writes still run, on the routines that act through that conversation.
