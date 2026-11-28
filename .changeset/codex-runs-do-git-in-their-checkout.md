---
"@flow-state-dev/codex": patch
"@flow-state-dev/core": patch
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
---

A Codex coding run can now commit, fetch and push in its own checkout.

- **`codexHarness()` runs with network on.** Its default thread options are now `{ sandboxMode: "workspace-write", networkAccessEnabled: true }`, so a run can reach the remote, as a Claude Code or Cursor run can. Codex's sandbox offers network on or off only, so it is not limited to the git remote. Pass `thread: { networkAccessEnabled: false }` to turn it off. The `codexAgent` block on its own is unchanged: network stays Codex's default (off).
- **A run may write the git dirs its branch needs, and no more.** A run's checkout is a git worktree, whose index, objects and refs live in the repository's git dir, outside the sandbox. The harness manager now feeds a run's harness those directories (`gitDirs` on `HarnessFeeds`): the worktree's own git dir, `objects`, the folder holding the run's branch (`refs/heads/teammates/` for `teammates/abc123`), and `origin`'s tracking refs, with their reflogs. Never the repository's `config`, `hooks`, `main`, or `refs` as a whole. `codexHarness()` hands them to Codex as additional writable directories. Task runs and talk turns are fed them; a session flow's are fed when its workspace names them (the new optional `HarnessSessionWorkspace.gitDirs`).
- **What still fails in a Codex run:** creating a branch outside the run's folder, `git stash`, deleting a branch, and recording an upstream with `push -u` (the push itself goes through). Each ref update also prints a harmless `packed-refs.lock` warning. Committing, fetching, pushing, rebasing and merging on the run's branch work. Another run's branch in the same folder is writable.
- New: `codexAgent({ writableDirectories })`, a per-run resolver whose directories are added after `thread.additionalDirectories`; `checkoutGitDirs({ repository, checkout, branch })` from `@flow-state-dev/workspace`, which finds those directories from the filesystem without reading the checkout's own `.git` file; and the run record's `repository` field.

Docs: apps/docs/docs/catalog/harnesses/codex.md (a run's sandbox: network on, and the git dirs it may write)
