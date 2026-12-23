---
"@flow-state-dev/harness-manager": minor
---

**A coding task runs on the coding agent its coder names** (FIX-3351). Assigning the task to a coder is how you pick the agent, and nothing overrules it.

- **Every worker with `flow: coder` names its `harness:`.** One that names none is refused at start, unless the app fills exactly one harness.
- **A task names its model.** `createTask` takes `input: { model }`, an id or an id with an effort, checked against the coder's own list and refused with the names it does list. A follow-up that names none keeps the model its session last ran on.
- **Removed:** the kit's `defaultHarness`, a worker's `lock:`, the *Code with* session field and the `models` view (`CODE_WITH_FIELD`, `codeWithSchema`, `harnessModelsViewRef`), and `chosen` and `sessionId` on the `readiness` view. A `harness`, `plan` or `harnessFeature` on a task is refused by name. A stored `lock` that holds only the agent is ignored; one that holds a model or a mode is refused.
- **A coding task filed before this version is refused by name.** File it again.

Docs: the harnesses catalog page, *Coding harnesses*, the kits reference, *Harness runs* and the `harness-manager` README.
