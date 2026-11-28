---
"@flow-state-dev/codex": patch
"@flow-state-dev/core": patch
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
---

A Codex coding run can now commit, fetch and push in its own checkout.

- **`codexHarness()` runs with network on.** Its default thread options are now `{ sandboxMode: "workspace-write", networkAccessEnabled: true }`, so a run can reach the remote, as a Claude Code or Cursor run can. Pass `thread: { networkAccessEnabled: false }` to turn it off. The `codexAgent` block on its own is unchanged: network stays Codex's default (off).
- **A run may write its checkout's git dirs.** A run's checkout is a git worktree, whose index, objects and refs live in the repository's git dir, outside the sandbox. The harness manager now feeds a task run's harness those directories (`gitDirs` on `HarnessFeeds`): the worktree's own git dir and the repository's `objects`, `refs` and `logs`. Never its `config` or `hooks`. `codexHarness()` hands them to Codex as additional writable directories.
- **What still fails in a Codex run:** deleting a branch (it rewrites `packed-refs` at the repository's top level), and `push -u` records no upstream (it writes `config`). Pushing, fetching, committing, rebasing and merging work.
- New: `codexAgent({ writableDirectories })`, a per-run resolver whose directories are added after `thread.additionalDirectories`; and `checkoutGitDirs(repository, checkout)` from `@flow-state-dev/workspace`, which finds those directories from the filesystem without reading the checkout's own `.git` file.

Docs: apps/docs/docs/catalog/harnesses/codex.md (a run's sandbox: network on, and the git dirs it may write)
