---
"@flow-state-dev/claude-code": minor
"@flow-state-dev/codex": minor
"@flow-state-dev/core": patch
"@flow-state-dev/workspace": patch
"@flow-state-dev/workstation": minor
---

Workstation runs your own Claude Code and Codex when they are newer than the ones it carries (FIX-3571), so Settings → Coding lists new models, and tasks can run on them, as soon as those apps update. It looks for `claude` and `codex` on your PATH and in `~/.local/bin`, and keeps its own copy when yours is older, is a prerelease, has another major version, or can't say its version. A version newer than ours is one we haven't tested. In an app of your own, turn it on with `claudeCodeHarness({ preferInstalled: true })` and `codexHarness({ preferInstalled: true })`; it is off by default.

Docs: `preferInstalled` on the Claude Code and Codex harness pages; which copy runs, on the Workstation settings page (Coding: Models).
