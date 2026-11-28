---
"@flow-state-dev/claude-code": patch
---

`claudeCodeHarness()` accepts `extraAllowedTools`, tools added to its default `Read`, `Write`, `Edit` and `Bash` list, so a host can offer `Skill`, `Grep` or `Glob` without writing its own harness. Pre-approving `Grep` or `Glob` skips path prompts, including outside the working directory. The harness still loads project settings only, with hooks off. Optional `disableSkillShellExecution` fences inline shell snippets in skill files when a host needs that (FIX-2877).
