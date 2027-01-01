---
"@flow-state-dev/workforce": patch
---

Every worker on a flow that carries the routines mixin now holds `listRoutines`, `saveRoutine`, `pauseRoutine` and `deleteRoutine`, whatever its `tools:` line or `mixins:` picks say (FIX-3540). That includes hired and plugin workers on the workforce kit's flows. Before, a worker held them only when its file picked `routines: [tools]` or named them in `tools:`, so most workers told the user they couldn't schedule.

A worker saves, pauses or deletes a routine only on a turn the user's own message started. On any other turn (a task someone filed, an event it was told about, another worker's message, a routine firing) it is offered `listRoutines` alone, and a save, pause or delete called by name is refused with `not_your_turn`. A worker still reaches only the routines that act through it, and the user sees and pauses them in their routine list.

The tools are no longer catalog entries: a `tools:` line that names one is refused when the worker is minted, so drop those names. `routines: [tools]` in `mixins:` is still accepted and changes nothing. To keep the tools from a flow's workers, install the mixin with `createRoutinesMixin(installation).with({ tools: false })`. A coordinator's routine actions (`defineCoordinatorFlow({ routines: true })`) are a request of the caller's own, so their writes still run.
