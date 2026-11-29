---
"@flow-state-dev/codex": patch
"@flow-state-dev/core": patch
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
---

A Codex coding run can now commit, fetch and push in its own checkout.

- **`codexHarness()` runs under a permission profile of its own, with network on (a default change).** It no longer passes `sandboxMode: "workspace-write"`. Each run gets a Codex permission profile built for it: it reads everything, and writes its checkout, `/tmp` and `$TMPDIR`, and the git dirs its runner feeds. Network is on, so a run can reach the remote, as a Claude Code or Cursor run can; Codex offers network on or off only, so it is not limited to the git remote. Pass `thread: { networkAccessEnabled: false }` to turn it off. Pass `thread: { sandboxMode }` to use a Codex sandbox mode instead, with the git dirs added as writable directories. The `codexAgent` block on its own is unchanged.
- **A run may write the git dirs its branch needs, and no more.** A run's checkout is a git worktree, whose index, objects and refs live in the repository's git dir. The harness manager now feeds a run's harness those directories (`gitDirs` on `HarnessFeeds`): the worktree's own git dir, `objects`, the folder holding the run's branch (`refs/heads/teammates/` for `teammates/abc123`), and one remote's tracking refs, with their reflogs. Never the repository's `config`, `hooks`, `main`, or `refs` as a whole. Task runs and talk turns are fed them; a session flow's are fed when its workspace names them (the new optional `HarnessSessionWorkspace.gitDirs`).
- **What a run can't write even there:** the checkout's `.git` and `.codex`; its worktree git dir's `commondir`, `gitdir` and `config.worktree`; and the object store's `info` (alternates) and `pack`. A run's git keeps fetched objects loose and never repacks (`GIT_CONFIG_*` on the run's environment, after any the host sets).
- **Landing checks what it lands.** `landRun` re-hashes every object the run's branch reaches past its base and refuses `corrupt-object` when one doesn't match its name, for a run of any harness.
- **What still fails in a Codex run:** creating a branch outside the run's folder, `git stash`, deleting a branch, and recording an upstream with `push -u` (the push itself goes through). Another run's branch in the same folder is writable, and so are loose objects (landing catches a swapped one).
- New: `codexAgent({ writableDirectories, runConfig })`, per-run resolvers for directories added after `thread.additionalDirectories` and for raw `--config` overrides (handed to `resolveCodexClient` as its new second argument); `checkoutGitDirs({ repository, checkout, branch })` from `@flow-state-dev/workspace`, which finds those directories from the filesystem without reading the checkout's own `.git` file, and makes a ref folder packing removed; and the run record's `repository` field.

Docs: apps/docs/docs/catalog/harnesses/codex.md (a run's sandbox: its permission profile, network on, and the git dirs it may write)
