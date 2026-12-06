---
"@flow-state-dev/harness-manager": minor
---

A coding run is found again only by its named branch (FIX-3099).

- **Runs recorded before runs were named are no longer found.** A run record whose branch is the long `conductor/<tenant>/<org>/<user>/<board>/<issue>--<phase>` shape, or the older shape without the organization, is no longer read: the run derives a new name, branch and checkout from its task, and the old tree is left where it is.
- **Removed from `@flow-state-dev/harness-manager/checkout`:** `worktreeNameFor` (use `runName`, which is the name every run's worktree entry carries), and the `orgless` and `nested` fields of `RunLocation`.
