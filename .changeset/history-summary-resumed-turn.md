---
"@flow-state-dev/core": patch
---

A turn that waited no longer fails when its conversation filled the history window meanwhile (FIX-3049).

A turn that waits on a call (a task, a user's answer) gives its session back, and other turns can land before it resumes. When enough land that earlier turns leave the history window, the resumed turn used to fail with `historySummary "historySummary": turns have left the history window and no fold has run`, because its fold step had finished on the first run, before the window filled, and a resume does not run a finished step again. It now answers with the summary there is, and the next fold records the turns that left meanwhile as lost (`gap: true`, `complete: false`). The error still stops a conversation that never runs the fold step; it no longer catches one path of a conversation that skips it while another path folds. The summary's resource state gains `foldStepRan`, set the first time a fold step runs in a conversation; a stored state without it reads as `false`.

Docs: apps/docs/docs/reference/utility-blocks.md (the `context` preset throws only when no fold step has run in the conversation; a resumed turn whose window filled while it waited answers and the summary is marked `complete: false`).
