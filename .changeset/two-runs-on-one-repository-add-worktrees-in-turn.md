---
"@flow-state-dev/workspace": patch
---

Two runs on one listed repository no longer fail now and then with `fatal: failed to read .git/worktrees/<id>/commondir`. Git does not keep two concurrent `git worktree add` calls on one repository apart, so a local workspace host now runs them one at a time per repository; the rest of each provision still runs at once. The queue lives in one process: two separate host processes on one repository can still collide (FIX-3099).
