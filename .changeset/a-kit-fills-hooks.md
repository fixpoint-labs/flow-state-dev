---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": patch
"@flow-state-dev/orchestration": minor
"@flow-state-dev/workforce": minor
"@flow-state-dev/shift-manager": patch
---

A kit fills hooks: a `hooks` slot puts blocks on named points in every flow the kit installs (FIX-3135).

- **`slot.hooks({ point: hook, ... })`** declares a kit slot of hook fills. The kit's factory gives one slot key per point (`workforce.slots.hooks.taskSettled`), and `.at("<block>")` before the point narrows a fill to the one declaring block with that name (`workforce.slots.hooks.at("task-settled").taskSettled`). An app fills it with `fill: { [workforce.slots.hooks.taskSettled]: [notify] }`; another kit through `contributes`. Each point's fills run in install order, the app's last, after the declaring block's own fills. A fill of a point the slot doesn't take, or of the slot whole, is refused at construction, naming it. `.at(name)` that matches no declaring block in a flow, or more than one (block names can repeat), is refused as the flow is built, naming the blocks; `.at()` on `requestStarted` or `requestFinished` is refused, since the request raises them, not a block. `HooksSlot`, `HookSlotFill` and `HookSlotKeys` are exported.
- **`orchestration.taskSettled`** (`taskSettledHook`, from `@flow-state-dev/orchestration`): a filer's notice of a task's ending is being settled. `taskSettledEntry` raises it after the notice is taken and before the flow's block, with `{ notice, task, board }`, in a step named `task-settled`. Its fills wait, and one that throws fails the step, so the notice stays owed and is sent again. An ending no conversation hears raises nothing: it reaches the board's `onUndeliverable`.
- **The workforce kit's `hooks` slot** takes `requestStarted`, `requestFinished` and `taskSettled`, on every worker flow, built-in or the app's own (any flow that spreads `installation.session()`). Workforce's own fills run first on each point: a user's message on a worker's `respond` door is marked a user's turn, the app's declared routines are seeded when a worker request ends, and a task that failed for good is reported to the Error Reporter and its subscriptions end as its conversation settles the notice. A custom worker flow no longer marks its door: its `respond` door is marked for it, and a door tapped with the old mark step should drop the tap. An answer point is not in this slot: add a capability to `workforce.slots.uses` instead.
- **The devteam EM** takes the tasks that finished while it answered in the same request as a user's line, as the built-in agent flow does.

Docs: packages/workforce/README.md (the kit's `hooks` slot: its three points, what Workforce's own fills do on each, `.at()`, and that a custom worker flow's door is marked for it) and the kits reference page in apps/docs (the `hooks` slot, `slot.hooks`, `.at()` before the point and its refusals), beside the hooks story FIX-3133's changeset carries; packages/orchestration/README.md and the orchestration page that documents `taskSettledEntry` gain `orchestration.taskSettled`: `taskSettledHook` to fill or declare it, and `TaskSettledValue`, the `{ notice, task, board }` a fill takes.
