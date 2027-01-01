---
"@flow-state-dev/codex": minor
"@flow-state-dev/cursor": minor
"@flow-state-dev/workspace": patch
"@flow-state-dev/workstation": minor
---

Codex and Cursor can be warned about malicious text they read themselves, as Claude Code is (FIX-3453). Pass the check from `utility.outsideTextCheck` as `outsideText` to `codexAgent`, `codexHarness`, `cursorAgent` or `cursorHarness`: what a command (`gh`, `curl`, `wget`) or an MCP tool brings from outside is checked, a flagged text reaches the agent with a warning beside it, and the conversation gets an `outside-text` line. Nothing checks their own web tools (Codex's web search, Cursor's web search and web fetch), and a run is told so at its start. A repository's hooks stay off, and hooks you trusted in Codex still run; a `PostToolUse` hook or `hooks.state` set in the Codex block's own `client` settings is replaced. An MCP answer that Cursor saves to a file for being long (over about 40 KB) always gets the warning, because Cursor gives the check nothing to read; so does one with an empty text. When the agent won't start the check, the run goes on and the conversation says nothing was checked. `cursorAgent` needs `env` and its sandbox off for this, and refuses it beside the `user` or `all` settings sources; write paths out in full there, since `~/` leads Cursor's own tools to another folder. Workstation turns it on for everyone. Docs: Outside text, the Codex and Cursor pages, the codex and cursor READMEs.
