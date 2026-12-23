---
"@flow-state-dev/claude-code": minor
"@flow-state-dev/teammates": minor
---

A Claude Code run can opt in to the operator's own Claude Code settings (FIX-3346).

- **`userSettings` on `claudeCodeHarness`.** When true, a run also loads the operator's `~/.claude`: their `CLAUDE.md`, skills, agents, plugins, MCP servers and `settings.json`, as the `claude` CLI does, beside the folder's own settings. Hooks in those settings still don't run. Off by default, so a run behaves the same whoever operates the machine.
- **Teammates: `teammates.claudeUserSettings` / `TEAMMATES_CLAUDE_USER_SETTINGS`.** It turns `userSettings` on for Teammates' Claude Code coder. Only a trusted folder can set it. Settings → Coding offers it as a checkbox, *Load my own Claude Code settings*. Off by default.

Docs: docs/catalog/harnesses/claude-code.md, docs/catalog/starters/teammates.md, and packages/claude-code/README.md.
