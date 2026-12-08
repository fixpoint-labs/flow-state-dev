---
"@flow-state-dev/core": minor
---

A capability preset can fill a hook, and core defines the two answer points (FIX-3134).

- **`hooks` in a preset.** `presets: { record: { hooks: { reviewed: [notify] } } }`. A capability's fills reach only a block whose own `uses` lists it and that declares the point; they run after the block's own `hooks` config, in `uses` order. Any other placement is refused as the flow is built, naming the capability, the preset and the point. `.with({ record: false })` turns them off. A config resolver that returns `hooks` is refused: fills go in a preset.
- **A dynamic `uses` entry** that has a hook-carrying preset on is refused by name when it resolves: fills resolve only when the flow is built.
- **`answerStarted` and `answerCompleted`**, exported from `@flow-state-dev/core/hooks`: before an agent answers (any value: the turn's input) and after it answers (the answer text, a string). The block that runs the answer declares them, with `.hook(answerCompleted, { alongside: true })` or the like.
- **A block's `blockCompleted` and `blockErrored` run a capability's fills** as they run its config's.
- The history summary's "no fold has run" error now names `hooks: { answerStarted: [<name>.fold] }` on Workforce's agent option.
- **A chained `.with()` composes preset toggles per key.** `cap.with({ a: false }).with({ b: false })` leaves both off; before, the second call's presets replaced the first's, so `a` came back on. A later toggle for the same preset still wins. Config is unchanged: a later `.with()` that carries config replaces it whole.

Docs: the Capabilities reference gains `hooks` in its preset fields table, with the placement rule, and says chained `.with()` toggles compose per key. The Utility blocks reference's history-summary error text changes. The hooks page (FIX-3133's) gains the answer points and the capability way to fill.
