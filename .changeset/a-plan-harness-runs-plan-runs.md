---
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/claude-code": minor
---

A coding task runs in plan mode exactly when its harness is a plan harness, and a plan run that writes fails by name (FIX-2878).

- **A plan harness is one whose own level is `read-only`** (`Harness.access`). Its runs are plan runs whatever a task's `plan` says. No host checks a harness id for this.
- **Breaking: `claudeCodeHarness({ plan: true })` is read-only.** Its `access` is always `"read-only"`, so every run of it gets Claude Code's reading tools only (`Read`, `Grep`, `Glob`) in `dontAsk`, no MCP servers and no checkout settings.
- **The server writes a coding task's `plan` at filing**: the filing run's, else what the default harness implies. A filer's `plan` is dropped.
- **The first claim freezes it** (`frozenPlan`). A task asking for plan on a harness that isn't a plan harness is refused at its claim, by name (`plan_unsupported`).
- **A worker's `lock:` can pin `plan`** (`plan_locked`), at filing and at claim. `WorkerLock` gains `plan`.
- **A plan run that wrote fails its attempt, by name.** After every turn of a plan harness (`harnessManager`'s `harnessAccess: "read-only"`), an errored or thrown one included, the manager checks the run's own checkout against the commit its branch was cut at: its files, HEAD, its branch and its index. It never reads the shared git directory, so other tasks' refs, a `fetch` or a `gc` never fail it.

Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (where a coding task's plan setting comes from: a plan harness, `lock: plan`, `plan_unsupported`, and the plan-run check), and the Claude Code harness reference (`claudeCodeHarness({ plan: true })` is read-only)
