---
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
---

A coding run whose first `git worktree add` failed, or was killed right after it, can now finish on a retry (FIX-3428). Before, the retry found the branch with no recorded base, so its finished work was refused every time. A failed `worktree add` now says why, and a run refused for changing `.flow-state/` names the branch, folder and pull request its work is on.

Docs: none, a bug fix with no new surface.
