---
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/teammates": minor
---

No coding agent runs unless someone chose it (FIX-3258). With no *Code with* pick, no `defaultHarness` and, on a filing a user makes, no worker `harness:`, a coding filing is refused as `harness_unchosen` and nothing is filed; the refusal and the coordinator's context ask for a pick in *Code with* and name the agents that are ready, or what to run when none is. Readiness never picks one, and a chosen agent that isn't ready is still refused, never swapped. A worker's own `harness:` counts only on a user's filing, never on one a model makes for it. The `readiness` view takes an optional `sessionId`, and each entry gains `chosen`. Teammates no longer defaults the `harness` setting to Cursor: unset, each conversation picks its agent once in *Code with*.

Docs: apps/docs/docs/catalog/starters/teammates.md, apps/docs/docs/concepts/coding-harnesses.md
