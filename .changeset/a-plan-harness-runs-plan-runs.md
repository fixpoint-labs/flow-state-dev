---
"@flow-state-dev/harness-manager": minor
"@flow-state-dev/claude-code": minor
---

A coding task runs in plan mode exactly when its harness is a plan harness, and a plan run that writes fails by name (FIX-2878).

- **A plan harness is one whose own level is `read-only`** (`Harness.access`). Its runs are plan runs whatever a task's `plan` says. No host checks a harness id for this.
- **Breaking: `claudeCodeHarness({ plan: true })` is read-only.** The `claude-code-plan` value's `access` is always `"read-only"`, whatever `access` it is given, so every run of it is fed `read-only`: Claude Code's reading tools only (`Read`, `Grep`, `Glob`) in `dontAsk`, no MCP servers, no checkout settings. A plan run that relied on `Bash`, a web tool or an MCP server for reading no longer has them.
- **The server writes a coding task's `plan` at filing.** A filing outside any coding run carries the plan setting the default harness implies (`true` only on a plan harness); one from a coding run carries that run's. A filer's `plan` is dropped, as before.
- **The first claim freezes the plan setting** (`frozenPlan`): `true` on a plan harness, else the task's own. A task asking for plan on a harness that isn't a plan harness is refused at its claim, by name (`plan_unsupported`), and nothing runs.
- **A worker's `lock:` can pin `plan`.** `lock: { plan: true }` refuses a task that would not run as a plan run, at filing and at claim (`plan_locked`). `WorkerLock` gains `plan`.
- **A plan run that wrote is not done.** After a run on a plan harness, the coder flow checks its own checkout against the commit its branch was cut at: a file it wrote (committed or not), a HEAD switched off its branch, or its branch moved fails the attempt, naming which. Another task's branch, a `fetch` or a `gc` in the shared repository never fails it.

Docs: packages/harness-manager/README.md and apps/docs/docs/orchestration/harness-manager.md (where a coding task's plan setting comes from: a plan harness, `lock: plan`, `plan_unsupported`, and the plan-run check), and the Claude Code harness reference (`claudeCodeHarness({ plan: true })` is read-only)
