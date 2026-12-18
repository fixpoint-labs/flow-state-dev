---
"@flow-state-dev/core": minor
"@flow-state-dev/engine": minor
"@flow-state-dev/workforce": minor
---

Kits and plugins add short, signed lines to a worker's instructions through slots its `WORKER.md` declares (FIX-3329).

- **`instructionSlots:` in `WORKER.md`.** A map of slot name to a one-line title: `instructionSlots: { workers: "Workers your plugins add" }`. Teammates' Chief of Staff declares `workers`.
- **Filling a slot.** A plugin adds a file at its worker's path plus `slots/<slot>.md` (`workforce/teams/teammates/workers/chief-of-staff/slots/workers.md`); a kit fills `workforce.slots.instructionFills` with `{ worker, slot, text }`. At most 250 characters, folded to one line; a longer or empty fill stops the start, naming who gave it. A fill for a slot the worker doesn't declare stops the start too; a fill for a worker the app doesn't have is skipped with one warning line.
- **What the worker reads.** Each filled slot, after the worker's own instructions and before the person's additional instructions: the slot's title as a heading, one line saying the lines come from installed kits and plugins, then `- From <author>: <text>` per fill. A slot nothing fills draws nothing, so the prompt is unchanged.
- **The author is the slot merge's.** `slot.list(schema, { authored: true })` hands each entry to the kit's install as `{ author, value }`: `kit "<name>"` for a kit's `contributes`, `the app` for the app's `fill`, `plugin "<name>"` for a plugin's file, and `the user folder` or `the working folder` for a scope folder's own file. An entry can't name its own author. `AuthoredEntry` and `AuthoredListSlot` are exported from `@flow-state-dev/core`. `authored` on a keyed slot is refused.

Docs: the worker-file page gains `instructionSlots:` and the `slots/` file; the plugins guide gains filling Chief of Staff's slot; the kits reference gains `authored` on `slot.list`.
