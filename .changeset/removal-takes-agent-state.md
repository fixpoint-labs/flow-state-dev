---
"@flow-state-dev/workspace": minor
"@flow-state-dev/cursor": minor
"@flow-state-dev/claude-code": minor
"@flow-state-dev/fsdev": minor
---

Removing a worktree can now take the agent state Cursor and Claude Code kept for its path (FIX-2252).

- **`onRemoved` on `localWorkspaceHost` and `localRepoWorkspaceHost`.** A list of hooks `remove` calls with the removed directory, after git has removed it and while it still holds the place. `RemovedWorktree` gains `leftBehind: { path, reason }[]`: what a hook could not take, and any hook that threw. A hook never fails a removal that already happened. `removeMergedWorktrees` reports each removed worktree's `leftBehind`.
- **`cursorStateRemover({ env? })`** from `@flow-state-dev/cursor`: deletes the agent store Cursor's SDK names for that exact path (and for the short link a deep path reached Cursor through), the transcripts of that store's agents, and the link. A path that flattens to the same project folder (`/a/b` and `/a-b`) keeps its state. `env` is the environment the runs get; their `HOME` is where the store is. Default: this process's environment.
- **`claudeCodeStateRemover({ env? })`** from `@flow-state-dev/claude-code`: deletes Claude Code's project folder for the path (under `CLAUDE_CONFIG_DIR`, or `.claude` in `HOME`) only when every transcript in it ran in that path or below it. A folder that another path's transcripts share, or one with no transcript that says, is kept and named as left behind.
- **`fsdev worktrees --remove` and `--remove-merged`** register both removers, under the account's own home, and print each `left behind` path with its reason.
- Codex keeps its sessions by date rather than by path, so it has no remover. A worktree removed with plain `git worktree remove` keeps its state.

Docs: apps/docs/docs/reference/harness-runs.md (what removing a worktree takes for each harness, and how a host registers `onRemoved`), and the CLI reference for `fsdev worktrees` (`--remove` reports anything left behind).
