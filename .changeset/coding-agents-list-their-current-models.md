---
"@flow-state-dev/claude-code": minor
"@flow-state-dev/codex": minor
"@flow-state-dev/cursor": patch
"@flow-state-dev/workstation": patch
---

Settings → Coding lists each coding agent's current models again (FIX-3570). Claude Code and Codex list only the models their installed version knows, so both move up: `@flow-state-dev/claude-code` now needs `@anthropic-ai/claude-agent-sdk` `>=0.3.358 <0.4.0`, and `@flow-state-dev/codex` needs `@openai/codex-sdk` exactly `0.180.0`. An app that installs either itself must update it, or the block refuses to start and says which version to install. Cursor's whole list now shows: a list over 64 KB was cut short and lost, which left only Composer 2.5. A Codex run that takes several turns reports the tokens of all of them, not of the last alone. A Codex run still refuses a request to leave its sandbox unless the host sets `thread.approvalPolicy`: Codex 0.180 stopped refusing by itself, so the block now asks for it. The first choice in each menu reads "Its own default (Opus 5.6)", so it no longer looks like a second copy of that model.

Docs: the two version numbers in `packages/codex/README.md`, `apps/docs/docs/catalog/harnesses/codex.md` and `apps/docs/docs/reference/harness-runs.md`.
