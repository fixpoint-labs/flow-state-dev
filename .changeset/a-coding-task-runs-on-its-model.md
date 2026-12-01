---
"@flow-state-dev/core": minor
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/claude-code": minor
"@flow-state-dev/codex": minor
"@flow-state-dev/cursor": minor
---

A coding task runs on the model its first claim froze (FIX-2878).

- **A harness value names its default model.** `Harness` takes `defaultModel`: the model a run fed none uses. `codexHarness({ model })` and `cursorHarness({ model })` set it from a model their options name outright; `cursorHarness()` with none names `"default"`, Cursor's own pick. `claudeCodeHarness()` names none.
- **Breaking: `HarnessFeeds.model` carries a model selection.** It resolves a `HarnessModel` (exported from `@flow-state-dev/core/harness`, with `harnessModelSchema`, `harnessModelId` and `harnessModelLabel`): an id, or an id with params. A host that hands the feed to a block taking a model id maps it with `harnessModelId`. The harness values hand the fed model to their vendor in place of their own `model` option; with none fed, the option stands.
- **The server writes a coding task's model at filing.** A filing outside any coding run carries the default harness's `defaultModel` beside its harness; one from a coding run carries that run's model.
- **The first claim freezes the model and feeds it to every run.** The task's model, else its harness's `defaultModel`, else the default the harness's `models()` list marks at that claim, is frozen as `frozenModel` and fed to each attempt, steer and talk through the `model` feed. A later change to the default reaches only tasks not yet claimed.
- **A model the harness can't run is refused by name.** At the first claim, a task's model must be one the harness's `models()` lists, a variant's params included. Otherwise the run uses the harness's default, and the refusal, naming the model and why, is on the run record (`frozenModelRefusal`) and the coding board row (`modelRefused`).
- **A worker's `lock:` can pin `model`.** Compared whole: the same id with other params is refused, at filing and at claim (`model_locked`).
- **`codexHarness({ thread: { model } })` and `cursorHarness({ agent: { model } })` keep working.** A model named in the Codex thread options, or in Cursor's `agent` or `send` options, is handed to the block as its one model setting, so the block's "set together" refusal no longer fires.
- **`listClaudeCodeModels` takes a `signal`**, and `claudeCodeHarness().models` passes its caller's: a stopped list closes Claude Code at once.
- **`harnessStub` records the model** each run was fed (`StubRun.model`).

Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (where a coding task's model comes from: the task, then the harness's `defaultModel`; the model check at the first claim; `lock: model`), and the core harness reference (`Harness.defaultModel`, `HarnessFeeds.model`, `HarnessModel`)
