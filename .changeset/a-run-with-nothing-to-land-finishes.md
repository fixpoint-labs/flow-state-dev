---
"@flow-state-dev/workspace": patch
"@flow-state-dev/harness-manager": patch
---

A coding task that commits nothing on a branch whose work already landed now finishes with its report (FIX-3578). Before, a follow-up to a task whose pull request had merged pushed the old branch again and asked for a second pull request, which GitHub refused ("No commits between main and …"), and the task waited as "Couldn't land". Trying again on a task already stuck that way now finishes it. Commits made after the pull request merged still go to a new one. `WorkspaceHost.land` can now answer `{ kind: "in-base", base, commit }`: it was asked for a pull request, the base on the remote already held the work, and nothing was pushed.
