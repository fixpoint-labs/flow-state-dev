---
"@flow-state-dev/harness-manager": patch
"@flow-state-dev/workspace": patch
---

A run's recorded pull requests can be read again from GitHub. The coding worker flow gains a `refreshPullRequests` action that reads every pull request a run session records as not yet merged or closed through the host's `gh`, and writes back its state, and its title when the record has none. A page calls it through `refreshSessionPullRequests(client, runSessionId)` from `@flow-state-dev/harness-manager/browser`, which returns the entries as `readSessionPullRequests` does. Before, the record was written only by the run and by its task's wait on the pull request, so a pull request merged or closed after its task ended kept reading `open`, and one recorded from a bare link had no title. The read never wakes a task. One GitHub can't answer for keeps its last state. Only a pull request on `github.com`, or on the host set as `GH_HOST`, is asked about; one on any other host, an IP address or `localhost` is left as recorded. The same rule now holds for a task's wait on its pull requests: one on any other host reads as unreadable, and the task holds, rather than handing that host the operator's `gh` credentials. A second `refreshPullRequests` sent while one runs on the same session is refused, and `refreshSessionPullRequests` treats that refusal as expected (FIX-2990).

`readPullRequest` in `@flow-state-dev/workspace` takes an optional `signal` that ends its `gh` call when aborted.
