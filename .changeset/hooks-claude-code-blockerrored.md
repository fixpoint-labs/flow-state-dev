---
"@flow-state-dev/claude-code": minor
---

`claudeCodeAgent` takes `hooks` instead of `onErrored` (FIX-3133). Pass `hooks: { blockErrored: [block] }`: blocks, not a function, run in order when the run throws, and `blockCompleted` when it returns. `onErrored` is refused by name. The workspace capability's own reconcile runs first on that list and a caller's fills join it after; a reconcile that throws is reported on the request's logger and the caller's fills still run.

Docs: the Claude Code reference's `claudeCodeAgent` options and the workspace capability's failure path.
